#include "Thermal.h"
#ifndef HOLOCUBE_N16R8
#include "FanPolicy.h"
#include <driver/ledc.h>
#endif
#include <Arduino.h>
#include <driver/gpio.h>
#include <driver/rtc_io.h>
#include <driver/temp_sensor.h>
#include <esp_attr.h>
#include <esp_efuse_rtc_calib.h>
#include <regi2c_ctrl.h>
#include <esp_rom_sys.h>
#include <esp_sleep.h>
#include <soc/sens_struct.h>

extern portMUX_TYPE rtc_spinlock;

namespace holo {
namespace {
constexpr gpio_num_t Backlight = static_cast<gpio_num_t>(HOLOCUBE_LCD_BL);
constexpr uint32_t LockWaitMs = 20;
constexpr uint32_t DacSettleUs = 300;
constexpr uint32_t ConversionUs = 1000;
constexpr uint32_t RecordMagic = 0x5448524d;
constexpr unsigned DisplayStopped = 1, NetworkStopped = 2;
static_assert(Backlight == GPIO_NUM_7, "Check backlight polarity and RTC hold for a new pin");

RTC_NOINIT_ATTR uint32_t retainedReason;
RTC_NOINIT_ATTR uint32_t retainedCheck;
ThermalPolicy policy;
portMUX_TYPE sampleLock = portMUX_INITIALIZER_UNLOCKED;
std::atomic<unsigned> stopped{0};
void (*requestNetworkStop)() = nullptr;
float deltaC = 0;
bool sensorConfigured = false;
#ifndef HOLOCUBE_N16R8
// GPIO7 backlight owns channel 0 / timer 0. Keep the same XTAL clock source.
constexpr auto FanPin = static_cast<gpio_num_t>(FanPolicy::Pin);
constexpr auto FanMode = LEDC_LOW_SPEED_MODE;
constexpr auto FanChannel = LEDC_CHANNEL_2;
static_assert(FanPin != GPIO_NUM_4 && FanPin != GPIO_NUM_5 && FanPin != GPIO_NUM_6 &&
              FanPin != Backlight && FanPin != HOLOCUBE_LCD_DC &&
              FanPin != HOLOCUBE_LCD_RST && FanPin != HOLOCUBE_LCD_CS &&
              FanPin != HOLOCUBE_LCD_MOSI && FanPin != HOLOCUBE_LCD_SCLK, "Fan pin conflict");
FanPolicy fan;
bool fanPwm = false;
int fanPercent = -1;

void driveFan(unsigned percent) {
  if (fanPercent == int(percent)) return;
  if (fanPwm) {
    const uint32_t duty = (percent * (1u << LEDC_TIMER_12_BIT) + 50) / 100;
    if (ledc_set_duty(FanMode, FanChannel, duty) == ESP_OK &&
        ledc_update_duty(FanMode, FanChannel) == ESP_OK) {
      fanPercent = percent;
      return;
    }
    fanPwm = false;
  }
  // Fall back to full power for any cooling request if LEDC is unavailable.
  gpio_reset_pin(FanPin);
  gpio_set_level(FanPin, percent != 0);
  gpio_set_direction(FanPin, GPIO_MODE_OUTPUT);
  fanPercent = percent;
}

void beginFan() {
  ledc_timer_config_t timer{};
  timer.speed_mode = FanMode;
  timer.timer_num = LEDC_TIMER_1;
  timer.duty_resolution = LEDC_TIMER_12_BIT;
  timer.freq_hz = FanPolicy::PwmHz;
  timer.clk_cfg = LEDC_USE_XTAL_CLK;
  ledc_channel_config_t channel{};
  channel.gpio_num = FanPin;
  channel.speed_mode = FanMode;
  channel.channel = FanChannel;
  channel.timer_sel = timer.timer_num;
  fanPwm = ledc_timer_config(&timer) == ESP_OK && ledc_channel_config(&channel) == ESP_OK;
  if (!fanPwm) esp_rom_printf("FAN PWM unavailable, using on/off control\n");
  driveFan(fan.update(thermalSample()));
}
#endif
#ifdef HOLOCUBE_THERMAL_SHUTDOWN_DIAG
std::atomic<bool> diagnosticTrip{false};
#endif

// RTC GPIO drives an active-high PWM input low even if a render task is stalled.
bool holdBacklightOff() {
  return rtc_gpio_set_level(Backlight, 0) == ESP_OK &&
         rtc_gpio_init(Backlight) == ESP_OK &&
         rtc_gpio_set_direction(Backlight, RTC_GPIO_MODE_OUTPUT_ONLY) == ESP_OK &&
         rtc_gpio_hold_en(Backlight) == ESP_OK;
}

bool releaseBacklight() {
  // Prepare the digital latch before moving the held pad back to the GPIO matrix.
  return gpio_set_level(Backlight, 0) == ESP_OK &&
         gpio_set_direction(Backlight, GPIO_MODE_OUTPUT) == ESP_OK &&
         rtc_gpio_hold_dis(Backlight) == ESP_OK &&
         rtc_gpio_deinit(Backlight) == ESP_OK;
}

ThermalReason convert(temp_sensor_dac_offset_t range, float& raw) {
  if (!sensorConfigured) {
    // Configure before Wi-Fi starts, leaving the SDK PHY's default DAC index intact.
    constexpr temp_sensor_config_t config{TSENS_DAC_L2, 6};
    temp_sensor_config_t actual{};
    if (temp_sensor_set_config(config) != ESP_OK || temp_sensor_get_config(&actual) != ESP_OK ||
        actual.dac_offset != config.dac_offset || actual.clk_div != config.clk_div)
      return ThermalReason::SensorInit;
    sensorConfigured = true;
  }

  // The IDF PHY also controls RTC TSENS under rtc_spinlock. Keep the sample and
  // its DAC setting together. Restore the PHY's DAC before releasing its lock.
  const uint32_t lockStarted = millis();
  while (!portTRY_ENTER_CRITICAL(&rtc_spinlock, 0)) {
    if (millis() - lockStarted >= LockWaitMs) return ThermalReason::SensorRead;
    vTaskDelay(1);
  }
  if (temp_sensor_start() != ESP_OK) {
    temp_sensor_stop();
    portEXIT_CRITICAL(&rtc_spinlock);
    return ThermalReason::SensorInit;
  }
  const auto previousDac = REGI2C_READ_MASK(I2C_SAR_ADC, I2C_SARADC_TSENS_DAC);
  const auto& desired = dac_offset[range];
  const bool changed = previousDac != desired.set_val;
  if (changed) REGI2C_WRITE_MASK(I2C_SAR_ADC, I2C_SARADC_TSENS_DAC, desired.set_val);
  // ESP-IDF 4.4.7 uses a 300-us settling interval after changing the DAC.
  esp_rom_delay_us(DacSettleUs);
  SENS.sar_tctrl.tsens_dump_out = 1;
  const uint32_t began = micros();
  while (!SENS.sar_tctrl.tsens_ready && micros() - began < ConversionUs) {}
  const bool ready = SENS.sar_tctrl.tsens_ready;
  SENS.sar_tctrl.tsens_dump_out = 0;
  const unsigned adc = SENS.sar_tctrl.tsens_out;
  if (changed) {
    REGI2C_WRITE_MASK(I2C_SAR_ADC, I2C_SARADC_TSENS_DAC, previousDac);
    esp_rom_delay_us(DacSettleUs);
  }
  const bool stopped = temp_sensor_stop() == ESP_OK;
  portEXIT_CRITICAL(&rtc_spinlock);
  if (!ready || !stopped) return ThermalReason::SensorRead;

  raw = TSENS_ADC_FACTOR * adc - TSENS_DAC_FACTOR * desired.offset - TSENS_SYS_OFFSET - deltaC;
  return ThermalReason::None;
}

void readSample(bool checkAge) {
  float raw = NAN;
  auto error = convert(TSENS_DAC_L1, raw);
  // Confirm a reading below the preferred range on the same sensor's colder range.
  if (error == ThermalReason::None && raw < 20.0f) {
    error = convert(TSENS_DAC_L2, raw);
    if (error == ThermalReason::None && raw > 22.0f) error = ThermalReason::SensorInvalid;
  }
  const uint32_t now = millis();
  portENTER_CRITICAL(&sampleLock);
  if (checkAge) policy.checkAge(now);
  policy.sample(now, raw, error);
  portEXIT_CRITICAL(&sampleLock);
}

[[noreturn]] void shutdown(ThermalReason reason, bool boot) {
  thermalLatch().store(reason);
  const uint32_t requestedAt = millis();
  const bool held = holdBacklightOff();
#ifndef HOLOCUBE_N16R8
  if (!boot) driveFan(100);
#endif
  portENTER_CRITICAL(&sampleLock);
  retainedReason = static_cast<uint32_t>(reason);
  retainedCheck = RecordMagic ^ retainedReason;
  portEXIT_CRITICAL(&sampleLock);

  if (!boot) {
    if (requestNetworkStop) requestNetworkStop();
    while (!ThermalPolicy::readyForSleep(millis(), requestedAt,
                                        stopped.load() & DisplayStopped, stopped.load() & NetworkStopped)) {
      vTaskDelay(pdMS_TO_TICKS(20));
    }
  }

  // ROM UART logging cannot get stuck behind the USB CDC/application logging lock.
  const auto sample = thermalSample();
  esp_rom_printf("THERMAL_SHUTDOWN reason=%s phase=%s raw_tenths=%d valid=%d gpio7_hold=%d stopped=%u elapsed_ms=%u\n",
                 thermalReasonName(reason), boot ? "boot" : "runtime",
                 sample.valid ? int(sample.raw * 10.0f) : INT16_MIN, sample.valid, held,
                 stopped.load(), unsigned(millis() - requestedAt));
#ifdef HOLOCUBE_THERMAL_SHUTDOWN_DIAG
  // The bench may only have native USB; leave one bounded breadcrumb before USB powers down.
  char report[128];
  const int size = snprintf(report, sizeof(report),
      "THERMAL_USB reason=%s phase=%s gpio7_hold=%d stopped=%u elapsed_ms=%u\n",
      thermalReasonName(reason), boot ? "boot" : "runtime", held, stopped.load(),
      unsigned(millis() - requestedAt));
  Serial.setTxTimeoutMs(15);
  if (size > 0 && size < int(sizeof(report)) && Serial.availableForWrite() >= size) {
    Serial.write(reinterpret_cast<const uint8_t*>(report), size);
    vTaskDelay(pdMS_TO_TICKS(25));
  }
#endif
#ifndef HOLOCUBE_N16R8
  // External gate pulldown keeps the fan off once the digital domain sleeps.
  if (fanPwm) ledc_stop(FanMode, FanChannel, 0);
  else if (fanPercent >= 0) gpio_set_level(FanPin, 0);
#endif
  esp_sleep_disable_wakeup_source(ESP_SLEEP_WAKEUP_ALL);
  esp_sleep_pd_config(ESP_PD_DOMAIN_RTC_SLOW_MEM, ESP_PD_OPTION_ON);
  esp_deep_sleep_start();
}

void monitor(void*) {
  TickType_t next = xTaskGetTickCount();
  for (;;) {
    vTaskDelayUntil(&next, pdMS_TO_TICKS(HOLOCUBE_THERMAL_SAMPLE_MS));
    readSample(true);
    if (policy.reason() != ThermalReason::None) shutdown(policy.reason(), false);
#ifndef HOLOCUBE_N16R8
    driveFan(fan.update(thermalSample()));
#endif
#ifdef HOLOCUBE_THERMAL_SHUTDOWN_DIAG
    if (diagnosticTrip.exchange(false) && thermalSample().valid) shutdown(ThermalReason::Diagnostic, false);
#endif
  }
}
}

void thermalBegin(void (*networkStop)()) {
  requestNetworkStop = networkStop;
  if (!holdBacklightOff()) shutdown(ThermalReason::MonitorUnavailable, true);
  if (const int version = esp_efuse_rtc_calib_get_ver()) {
    if (version == 1) deltaC = esp_efuse_rtc_calib_get_cal_temp(version) / 10.0f;
  }
  for (unsigned i = 0; i < ThermalPolicy::MaxFailures; ++i) {
    readSample(false);
    if (policy.reason() != ThermalReason::None) shutdown(policy.reason(), true);
    if (thermalSample().valid) break;
    vTaskDelay(pdMS_TO_TICKS(20));
  }
  if (!thermalSample().valid) shutdown(ThermalReason::MonitorUnavailable, true);
#ifndef HOLOCUBE_N16R8
  beginFan();
#endif
  if (!releaseBacklight() ||
      xTaskCreatePinnedToCore(monitor, "holo-thermal", 3072, nullptr, 3, nullptr, 1) != pdPASS)
    shutdown(ThermalReason::MonitorUnavailable, true);
}

ThermalSample thermalSample() {
  portENTER_CRITICAL(&sampleLock);
  const uint32_t now = millis();
  const ThermalSample sample{policy.raw(), policy.filtered(), policy.valid(now)};
  portEXIT_CRITICAL(&sampleLock);
  return sample;
}

const char* thermalReasonName(ThermalReason reason) {
  switch (reason) {
    case ThermalReason::Overtemperature: return "OVERTEMPERATURE";
    case ThermalReason::SensorInit: return "SENSOR_INIT";
    case ThermalReason::SensorRead: return "SENSOR_READ";
    case ThermalReason::SensorInvalid: return "SENSOR_INVALID";
    case ThermalReason::SensorStale: return "SENSOR_STALE";
    case ThermalReason::MonitorUnavailable: return "MONITOR_UNAVAILABLE";
    case ThermalReason::Diagnostic: return "DIAGNOSTIC";
    case ThermalReason::None: return "NONE";
  }
  return "NONE";
}

ThermalReason thermalLastShutdown() {
  portENTER_CRITICAL(&sampleLock);
  const uint32_t reason = retainedReason, check = retainedCheck;
  portEXIT_CRITICAL(&sampleLock);
  return (RecordMagic ^ reason) == check && reason <= static_cast<uint32_t>(ThermalReason::Diagnostic)
      ? static_cast<ThermalReason>(reason) : ThermalReason::None;
}

void thermalDisplayStopped() { stopped.fetch_or(DisplayStopped); }
void thermalNetworkStopped() { stopped.fetch_or(NetworkStopped); }

#ifdef HOLOCUBE_THERMAL_SHUTDOWN_DIAG
void thermalDiagnosticTrip() { diagnosticTrip.store(true); }
#endif
}
