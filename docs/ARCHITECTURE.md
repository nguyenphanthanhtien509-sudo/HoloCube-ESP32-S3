# Kiến trúc HOLOCUBE (ESP32-S3 N4R2)

Thiết bị hologram Pepper's Ghost 240 × 240. Trình duyệt làm mọi việc nặng (giải mã, resize, chỉnh màu, nén JPEG). ESP32 chỉ phục vụ Web OS, nhận và lưu media, rồi giải mã và hiển thị.

## Phần cứng

| Hạng mục | Giá trị |
|---|---|
| SoC | ESP32-S3 N4R2: 4 MiB QIO Flash, 2 MiB QSPI PSRAM |
| LCD | ST7789V 1.54" IPS, RAM controller 240×320, vùng hiển thị 240×240, `DefaultOffsetY = 0`, `invert = true`, RGB565 big-endian |
| SPI | `SPI2_HOST` mode 0, ghi 40 MHz, đọc 4 MHz, DMA |
| Chân LCD | BL GPIO7 (PWM 12 kHz), DC GPIO8, RST GPIO9, CS GPIO10, MOSI GPIO11, SCLK GPIO12, MISO không dùng |
| Dải cảm ứng N4R2 | GPIO4, GPIO5, GPIO6 từ trái sang phải, mỗi điện cực qua 510 Ω ([STATUS_BUTTON.md](STATUS_BUTTON.md)) |
| Quạt tùy chọn N4R2 | GPIO3 xuất PWM 100 Hz qua AO3400A, LEDC kênh 2, timer 1 ([FAN.md](FAN.md)) |
| Dự phòng | GPIO1, 2, 13. Không dùng chung GPIO3 của quạt và GPIO4–6 của dải cảm ứng với microSD. |

Biến thể N16R8 (16 MiB Flash, 8 MiB OPI PSRAM) chỉ duy trì build tương thích (`esp32-s3-n16r8`).

## Phân vùng Flash (`partitions/n4r2.csv`)

| Phân vùng | Offset | Kích thước | Nội dung |
|---|---|---|---|
| `nvs` | `0x9000` | 20 KiB | Cài đặt hiển thị (`holo-display`), cấu hình AP (`holo-network`), lựa chọn đang phát (`active_pb`) |
| `app` | `0x10000` | 1,5 MiB | Firmware |
| `media` | `0x190000` | 2,19 MiB | LittleFS: `/catalog.json`, `/media/*.bin`, `/media/*.thumb` |
| `web` | `0x3C0000` | 256 KiB | LittleFS: các asset Web OS nén gzip |

Nạp app hoặc web không đụng tới `nvs` và `media`. Không đổi bảng phân vùng khi đã có dữ liệu.

## Task và luồng dữ liệu

```text
Core 1  loopTask        Playback::tick() giữ Playback::mutex: lịch phát, giải mã, đẩy DMA lên LCD
Core 1  holo-thermal    lấy mẫu nhiệt 1 lần/giây (prio 3)
Core 0  holo_prefetch   đọc frame JPEG kế tiếp từ LittleFS vào PSRAM (prio 2)
Core 0  holo-net        vòng đời AP và HTTP (prio 1)
        httpd           Web OS tĩnh + REST /api/* + upload multipart (stack 16 KiB, tối đa 8 socket)
```

Web gọi REST, `Http` khóa `Playback::mutex` để đổi trạng thái rồi đánh thức `loopTask`. Phản hồi JSON được gửi sau khi nhả khóa.

## Module (`src/`)

| Module | Trách nhiệm |
|---|---|
| `main.cpp` | Khởi tạo theo thứ tự: nhiệt, media, playback, web, mạng |
| `Playback` | Lịch phát ảnh, video, playlist; pacing theo đồng hồ thực 10–40 FPS; bật/tắt LCD; độ sáng; lưu cài đặt NVS có trễ |
| `Screen` (trong `Playback`) | LovyanGFX `Panel_ST7789`, DMA, đèn nền |
| `MediaFormat` | Kiểm tra file `.mjpeg`/`.png` và đọc metadata `HOLOCUBE` |
| `Library` | Catalog media (tối đa 64) và playlist (tối đa 12 × 32 mục), ghi catalog an toàn qua file tạm |
| `Multipart` | Nhận upload theo luồng, giới hạn theo dung lượng trống thật |
| `Http`, `HttpAdmission`, `HttpCache` | REST, file tĩnh có ETag, chặn request mới khi đổi chế độ mạng |
| `Network`, `NetworkMode` | CONFIG AP và DISPLAY offline ([NETWORK.md](NETWORK.md)) |
| `Thermal`, `ThermalPolicy`, `FanPolicy` | Bảo vệ quá nhiệt và điều khiển quạt N4R2 theo mẫu nhiệt sẵn có |
| `TouchStrip`, `StatusDisplay` | Nhận cử chỉ điều chỉnh độ sáng, Aquarium, AP và hiện STATUS khi giữ |
| `Aquarium` | Hồ cá neon sinh bằng thuật toán ([LIVE_AQUARIUM.md](LIVE_AQUARIUM.md)) |
| `LcdDiagnostic` | Lệnh Serial `lcd ...` để chẩn đoán |
| `WdtTrace` | Dấu vết phase cho build chẩn đoán watchdog |

## Đường phát video

```text
LittleFS media ──holo_prefetch──▶ jpeg_[0|1] (2 × 128 KiB PSRAM)
      ──JPEGDEC SIMD──▶ stripDma_[0|1] (2 × 240×16 RGB565, SRAM nội có DMA)
      ──pushImageDMA──▶ ST7789
```

- Khi mở clip, firmware lập chỉ mục `{offset, size}` cho mọi frame một lần, nên tra frame là O(1).
- Hai dải DMA chạy ping-pong: CPU giải mã dải này trong lúc DMA gửi dải kia. Luôn `waitDMA()` trước khi ghi lại vào một dải.
- Frame trễ bị bỏ theo thời gian thực; video lỗi 3 frame liên tiếp thì dừng và tô đen.
- Bộ lọc RGB565 `(v & 0x9FFF) == 0 || v == 0x0008` loại các giá trị gây sọc xanh/đỏ tối trên panel.
- Nếu thiếu bộ nhớ cho JPEGDEC hoặc dải DMA, firmware dùng `drawJpg()` của LovyanGFX.

Live Aquarium dùng lại đúng hai dải DMA này, vẽ bằng nét thay vì giải mã JPEG.

## Mạng

Cấp nguồn hoặc nhấn EN mở AP CONFIG (`192.168.4.1` hoặc IP đã lưu). Sau 30 giây không có client và không còn request đang chạy, firmware dừng HTTP, tắt radio và sang DISPLAY offline. Playback không phụ thuộc mạng. Chi tiết ở [NETWORK.md](NETWORK.md).

## Bảo vệ quá nhiệt

Hai trạng thái `NORMAL` và `THERMAL_SHUTDOWN`, ngưỡng N4R2 85 °C (`src/ThermalPolicy.h`), lấy mẫu mỗi giây và kiểm tra trước khi bật LCD và mạng. Khi kích hoạt: chặn request mới, dừng playback, giữ GPIO7 LOW bằng RTC hold, chờ tối đa 3,5 s rồi vào Deep Sleep không hẹn giờ thức. Chỉ EN hoặc cấp lại nguồn mới khởi động lại. Không có giảm FPS từng nấc; Task Watchdog luôn bật.

## Bộ nhớ

- SRAM nội: hai dải DMA (15.360 B) và đối tượng JPEGDEC phải nằm ở vùng nội có DMA. Live Aquarium cấp thêm khoảng 9,6 KB khi bật.
- PSRAM: hai bộ đệm JPEG 128 KiB và cây cJSON (qua hook cấp phát).
- Vòng phát không cấp phát động; các bộ đệm được dùng lại giữa các clip.

## Web OS (`web/`)

- Production: `index.html`, `styles.css`, `api-adapter.js`, `gif-decoder.js`, `media-encoder.js`, `smart-export.js`, `app.js`, được `tools/package_web.py` nén gzip vào phân vùng `web`.
- Simulator (`sim.html`, `mock-api.js`, `media-store.js`) chỉ dùng khi phát triển, không đóng gói vào bo. `index.html` không bao giờ chuyển sang Mock API.
- Holo Studio xử lý GIF/video, resize 240×240, LUT màu và nén JPEG 4:4:4 (`MiniJpeg`) ngay trên trình duyệt.

## Môi trường build (`platformio.ini`)

| Env | Dùng cho |
|---|---|
| `esp32-s3-n4r2` | Bản chính |
| `esp32-s3-n16r8` | Build tương thích |
| `esp32-s3-n4r2-perf` | In thời gian từng frame (`PERF ...`) |
| `esp32-s3-n4r2-media-timing` | In thời gian upload, catalog, HTTP |
| `esp32-s3-n4r2-thermal` | Bench nhiệt qua Serial |
| `esp32-s3-n4r2-wdt-trace` | Dấu vết watchdog qua UART0 |
| `esp32-s3-n4r2-shutdown-test` | Giả lập kích hoạt bảo vệ nhiệt trên bo nguội |
| `...-lcdbench`, `...-playbackbench`, `...-jpegdec` | Benchmark độc lập |

## Tài liệu liên quan

- [API.md](API.md): hợp đồng REST
- [MEDIA_FORMAT.md](MEDIA_FORMAT.md): định dạng `.mjpeg` và `.png`
- [RELEASE.md](RELEASE.md): đóng gói và nạp
- [USER_GUIDE.md](USER_GUIDE.md): hướng dẫn sử dụng
- [../tests/README.md](../tests/README.md): kiểm thử trên máy tính
