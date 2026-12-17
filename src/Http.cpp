#include "Http.h"
#include "HttpCache.h"
#include "Thermal.h"
#include <lwip/sockets.h>
#include "WdtTrace.h"
#include <esp_heap_caps.h>
#include <esp_ota_ops.h>
#include <esp_partition.h>
#include <esp_system.h>
#include <esp_timer.h>
#include <algorithm>
#include <cmath>

namespace holo {
namespace {
const char* resetReasonName(esp_reset_reason_t reason) {
  switch (reason) {
    case ESP_RST_POWERON: return "POWERON";
    case ESP_RST_EXT: return "EXT";
    case ESP_RST_SW: return "SW";
    case ESP_RST_PANIC: return "PANIC";
    case ESP_RST_INT_WDT: return "INT_WDT";
    case ESP_RST_TASK_WDT: return "TASK_WDT";
    case ESP_RST_WDT: return "WDT";
    case ESP_RST_DEEPSLEEP: return "DEEPSLEEP";
    case ESP_RST_BROWNOUT: return "BROWNOUT";
    case ESP_RST_SDIO: return "SDIO";
    default: return "UNKNOWN";
  }
}

const Error Missing{404, "NOT_FOUND", "Resource not found."};
const Error Invalid{400, "INVALID_REQUEST", "Invalid request fields."};
const Error FormatError{400, "INVALID_FORMAT", "Expected a supported 240x240 PNG, baseline JPEG or MJPEG."};
const Error Method{405, "METHOD_NOT_ALLOWED", "Method not allowed."};
const Error Disk{500, "STORAGE_ERROR", "Could not commit to storage."};
const Error Offline{503, "STORAGE_UNAVAILABLE", "Media LittleFS is unavailable."};
const Error Limit{409, "LIMIT_REACHED", "Library limit reached."};
const Error ThermalError{503, "THERMAL_SHUTDOWN", "Device is shutting down for thermal protection."};
constexpr size_t MaxJsonBody = 8192;
// Upper bound for reading and discarding a rejected upload body (media partition is ~2.2 MiB).
constexpr size_t MaxDrainBytes = 3 * 1024 * 1024;

const char* httpStatus(int code) {
  switch (code) {
    case 201: return "201 Created";
    case 202: return "202 Accepted";
    case 400: return "400 Bad Request";
    case 403: return "403 Forbidden";
    case 404: return "404 Not Found";
    case 405: return "405 Method Not Allowed";
    case 408: return "408 Request Timeout";
    case 409: return "409 Conflict";
    case 411: return "411 Length Required";
    case 413: return "413 Payload Too Large";
    case 414: return "414 URI Too Long";
    case 415: return "415 Unsupported Media Type";
    case 422: return "422 Unprocessable Content";
    case 431: return "431 Request Header Fields Too Large";
    case 500: return "500 Internal Server Error";
    case 501: return "501 Not Implemented";
    case 503: return "503 Service Unavailable";
    case 505: return "505 HTTP Version Not Supported";
    default: return "200 OK";
  }
}

esp_err_t send(httpd_req_t* request, cJSON* value, int status = 200) {
  Json object(value);
  char* text = cJSON_PrintUnformatted(object.get());
  httpd_resp_set_type(request, "application/json; charset=utf-8");
  httpd_resp_set_hdr(request, "Cache-Control", "no-store");
  if (!text) {
    httpd_resp_set_status(request, httpStatus(500));
    return httpd_resp_sendstr(request, "{\"error\":\"Response unavailable.\",\"code\":\"INTERNAL_ERROR\"}");
  }
  httpd_resp_set_status(request, httpStatus(status));
  const auto result = httpd_resp_sendstr(request, text);
  cJSON_free(text);
  return result;
}

esp_err_t sendError(httpd_req_t* request, Error error, bool close = false) {
  auto* object = cJSON_CreateObject();
  put(object, "error", error.message);
  put(object, "code", error.code);
  if (close) httpd_resp_set_hdr(request, "Connection", "close");
  const auto result = send(request, object, error.status);
  return close ? ESP_FAIL : result;
}

esp_err_t stream(httpd_req_t* request, fs::File& file, const char* mime, const char* cache, bool gzip = false,
                 const char* versionedCache = nullptr) {
  httpd_resp_set_type(request, mime);
  httpd_resp_set_hdr(request, "X-Content-Type-Options", "nosniff");
  // The header strings must outlive the send calls below.
  char etag[24], known[24];
  const bool tagged = gzip && gzipEtag(file, etag, sizeof(etag));
  httpd_resp_set_hdr(request, "Cache-Control",
                     tagged && versionedCache && uriMatchesEtag(request->uri, etag) ? versionedCache : cache);
  if (gzip) {
    if (tagged) {
      httpd_resp_set_hdr(request, "ETag", etag);
      if (httpd_req_get_hdr_value_str(request, "If-None-Match", known, sizeof(known)) == ESP_OK &&
          !strcmp(known, etag)) {
        httpd_resp_set_status(request, "304 Not Modified");
        return httpd_resp_send(request, nullptr, 0);
      }
    }
    httpd_resp_set_hdr(request, "Content-Encoding", "gzip");
  }
  char buffer[2048];
  size_t remaining = file.size();
  bool ok = true;
#ifdef HOLOCUBE_MEDIA_TIMING
  const size_t length = remaining;
  const int64_t started = esp_timer_get_time();
  int64_t readUs = 0, sendUs = 0, maxSendUs = 0;
#endif
  while (ok && remaining) {
#ifdef HOLOCUBE_MEDIA_TIMING
    const int64_t readAt = esp_timer_get_time();
#endif
    const size_t count = file.read(reinterpret_cast<uint8_t*>(buffer), std::min(remaining, sizeof(buffer)));
#ifdef HOLOCUBE_MEDIA_TIMING
    const int64_t sendAt = esp_timer_get_time();
    readUs += sendAt - readAt;
#endif
    ok = count && httpd_resp_send_chunk(request, buffer, count) == ESP_OK;
#ifdef HOLOCUBE_MEDIA_TIMING
    const int64_t took = esp_timer_get_time() - sendAt;
    sendUs += took;
    maxSendUs = std::max(maxSendUs, took);
#endif
    if (ok) {
      remaining -= count;
      delay(1);
    }
  }
  const auto result = ok ? httpd_resp_send_chunk(request, nullptr, 0) : ESP_FAIL;
#ifdef HOLOCUBE_MEDIA_TIMING
  Serial.printf("MEDIA_TIMING stream uri=%s bytes=%u/%u read_us=%lld send_us=%lld max_send_us=%lld total_us=%lld sent=%d\n",
                request->uri, unsigned(length - remaining), unsigned(length), readUs, sendUs, maxSendUs,
                esp_timer_get_time() - started, result == ESP_OK);
#endif
  return result;
}

Error readJson(httpd_req_t* request, Json& body) {
  if (thermalShutdownRequested()) return ThermalError;
  if (!request->content_len) {
    body.reset(cJSON_CreateObject());
    return {};
  }
  if (request->content_len > MaxJsonBody) return {413, "PAYLOAD_TOO_LARGE", "JSON request is too large."};
  char type[96];
  if (httpd_req_get_hdr_value_str(request, "Content-Type", type, sizeof(type)) != ESP_OK ||
      (strcmp(type, "application/json") && strncmp(type, "application/json;", 17))) {
    return {415, "INVALID_FORMAT", "Expected application/json."};
  }
  const size_t size = request->content_len;
  std::unique_ptr<char[]> data(new (std::nothrow) char[size + 1]);
  if (!data) return {503, "OUT_OF_MEMORY", "Request cannot be allocated."};
  for (size_t received = 0; received < size;) {
    if (thermalShutdownRequested()) return ThermalError;
    const int n = httpd_req_recv(request, data.get() + received, size - received);
    if (n <= 0) return {408, "REQUEST_TIMEOUT", "Incomplete request body."};
    received += n;
  }
  if (memchr(data.get(), 0, size)) return Invalid;
  data[size] = 0;
  body = parse(data.get());
  return cJSON_IsObject(body.get()) ? Error{} : Invalid;
}

bool sameOrigin(httpd_req_t* request) {
  if (!httpd_req_get_hdr_value_len(request, "Origin")) return true;
  char origin[160], host[128];
  return httpd_req_get_hdr_value_str(request, "Origin", origin, sizeof(origin)) == ESP_OK &&
         httpd_req_get_hdr_value_str(request, "Host", host, sizeof(host)) == ESP_OK &&
         String(origin).equalsIgnoreCase("http://" + String(host));
}

bool resource(const String& suffix, String& id, String& action) {
  if (suffix.length() <= 1 || suffix[0] != '/') return false;
  const int slash = suffix.indexOf('/', 1);
  id = slash >= 0 ? suffix.substring(1, slash) : suffix.substring(1);
  action = slash >= 0 ? suffix.substring(slash) : String();
  if (id.length() != 16) return false;
  for (unsigned i = 0; i < id.length(); ++i) {
    if (!((id[i] >= '0' && id[i] <= '9') || (id[i] >= 'a' && id[i] <= 'f'))) return false;
  }
  return true;
}

String decodePath(const String& encoded) {
  String result;
  auto digit = [](char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
  };
  for (unsigned i = 0; i < encoded.length(); ++i) {
    char c = encoded[i];
    if (c == '%') {
      if (i + 2 >= encoded.length()) return "";
      const int hi = digit(encoded[++i]), lo = digit(encoded[++i]);
      if (hi < 0 || lo < 0 || (!hi && !lo)) return "";
      c = (hi << 4) | lo;
    }
    result += c;
  }
  return result;
}

const char* boardName() {
  return ESP.getFlashChipSize() >= 16 * 1024 * 1024 ? "ESP32-S3 N16R8" : "ESP32-S3 N4R2";
}
}

void Http::mountWeb() {
  webReady_ = web_.begin(false, "/web", 4, "web");
  if (webReady_) {
    webFsTotal_ = web_.totalBytes();
    webFsUsed_ = web_.usedBytes();
  } else {
    Serial.println("Web partition missing. Build and flash the web LittleFS image.");
  }
}

bool Http::start() {
  if (ready_) return true;
  if (server_ && !stop()) return false;
  httpd_config_t config = HTTPD_DEFAULT_CONFIG();
  config.stack_size = 16384;
  config.max_uri_handlers = 6;
  // Browsers open up to 6 parallel connections per host while loading the page. With fewer slots,
  // LRU purge closes a connection that is still waiting for a script and the Web OS starts half loaded.
  // lwIP has 16 sockets and httpd keeps 3 for itself.
  config.max_open_sockets = 8;
  config.max_resp_headers = 6;
  config.lru_purge_enable = true;
  config.recv_wait_timeout = 5;
  config.send_wait_timeout = 5;
  config.uri_match_fn = httpd_uri_match_wildcard;
  if (httpd_start(&server_, &config) != ESP_OK) return false;
  const httpd_method_t methods[] = {HTTP_GET, HTTP_POST, HTTP_PATCH, HTTP_DELETE, HTTP_OPTIONS, HTTP_HEAD};
  for (const auto method : methods) {
    httpd_uri_t handler{};
    handler.uri = "/*";
    handler.method = method;
    handler.handler = dispatch;
    handler.user_ctx = this;
    if (httpd_register_uri_handler(server_, &handler) != ESP_OK) {
      stop();
      return false;
    }
  }
  for (int code = 0; code < HTTPD_ERR_CODE_MAX; ++code) {
    httpd_register_err_handler(server_, static_cast<httpd_err_code_t>(code), protocolError);
  }
  ready_ = true;
  return true;
}

bool Http::stop() {
  accept(false);
  if (!server_) return true;
  if (httpd_stop(server_) != ESP_OK) return false;
  server_ = nullptr;
  ready_ = false;
  return true;
}

void Http::abortActiveSocket() {
  std::unique_lock<std::mutex> lock(socketMutex_, std::try_to_lock);
  if (lock.owns_lock() && activeSocket_ >= 0) {
    shutdown(activeSocket_, SHUT_RDWR);
    activeSocket_ = -1;
  }
}

esp_err_t Http::protocolError(httpd_req_t* request, httpd_err_code_t code) {
  switch (code) {
    case HTTPD_404_NOT_FOUND: return sendError(request, Missing, true);
    case HTTPD_405_METHOD_NOT_ALLOWED: return sendError(request, Method, true);
    case HTTPD_408_REQ_TIMEOUT: return sendError(request, {408, "REQUEST_TIMEOUT", "Request timed out."}, true);
    case HTTPD_411_LENGTH_REQUIRED: return sendError(request, {411, "LENGTH_REQUIRED", "Content-Length required."}, true);
    case HTTPD_414_URI_TOO_LONG: return sendError(request, {414, "URI_TOO_LONG", "Request URI is too long."}, true);
    case HTTPD_431_REQ_HDR_FIELDS_TOO_LARGE: return sendError(request, {431, "HEADERS_TOO_LARGE", "Request headers are too large."}, true);
    case HTTPD_500_INTERNAL_SERVER_ERROR: return sendError(request, {500, "INTERNAL_ERROR", "HTTP server error."}, true);
    case HTTPD_501_METHOD_NOT_IMPLEMENTED: return sendError(request, {501, "METHOD_NOT_ALLOWED", "Method not implemented."}, true);
    case HTTPD_505_VERSION_NOT_SUPPORTED: return sendError(request, {505, "HTTP_VERSION", "HTTP version not supported."}, true);
    default: return sendError(request, Invalid, true);
  }
}

esp_err_t Http::dispatch(httpd_req_t* request) {
  trace(TraceTask::Http, TracePhase::HttpDispatch);
  auto& http = *static_cast<Http*>(request->user_ctx);
  // Count before checking admission. Any admitted request stays counted through commit and response.
  const bool admitted = http.admission_.enter();
  if (admitted) {
    std::lock_guard<std::mutex> lock(http.socketMutex_);
    http.activeSocket_ = httpd_req_to_sockfd(request);
  }
  const auto result = thermalShutdownRequested() ? sendError(request, ThermalError, true) :
      admitted ? http.route(request) :
      sendError(request, {503, "NETWORK_TRANSITION", "Network mode is changing."}, true);
  if (admitted) {
    std::lock_guard<std::mutex> lock(http.socketMutex_);
    http.activeSocket_ = -1;
  }
  http.admission_.leave();
  trace(TraceTask::Http, TracePhase::HttpIdle);
  return result;
}

esp_err_t Http::route(httpd_req_t* request) {
  String path(request->uri);
  const int query = path.indexOf('?');
  if (query >= 0) path.remove(query);
  if (!path.startsWith("/api/")) return staticFile(request, path);
  const int method = request->method;
  if (method != HTTP_GET && method != HTTP_POST && method != HTTP_PATCH && method != HTTP_DELETE) {
    return sendError(request, Method, request->content_len != 0);
  }
  if (method != HTTP_GET && !sameOrigin(request)) {
    return sendError(request, {403, "INVALID_ORIGIN", "Open the Web OS on the device origin."}, true);
  }
  if (method == HTTP_GET && request->content_len) return sendError(request, Invalid, true);
  if (path == "/api/info") return method == HTTP_GET ? info(request) : sendError(request, Method, true);
  if (path == "/api/status") return method == HTTP_GET ? status(request) : sendError(request, Method, true);
  if (path == "/api/storage") return method == HTTP_GET ? storage(request) : sendError(request, Method, true);
  if (path == "/api/media" || path.startsWith("/api/media/")) return media(request, path.substring(10));
  if (path == "/api/playlists" || path.startsWith("/api/playlists/")) return playlists(request, path.substring(14));
  if (path == "/api/network" || path.startsWith("/api/network/")) return network(request, path.substring(12));
  if (path == "/api/play" || path == "/api/pause" || path == "/api/brightness" || path == "/api/fps" ||
      path == "/api/display" || path.startsWith("/api/display/")) {
    if (method != HTTP_POST) return sendError(request, Method, request->content_len != 0);
    Json body;
    if (const auto error = readJson(request, body)) return sendError(request, error, true);
    return display(request, path.substring(4), body.get());
  }
  return sendError(request, Missing, request->content_len != 0);
}

esp_err_t Http::staticFile(httpd_req_t* request, const String& path) {
  if (request->method != HTTP_GET) return sendError(request, Method, request->content_len != 0);
  struct Asset { const char* url; const char* file; const char* mime; };
  static const Asset assets[] = {
    {"/", "/index.html.gz", "text/html; charset=utf-8"},
    {"/index.html", "/index.html.gz", "text/html; charset=utf-8"},
    {"/styles.css", "/styles.css.gz", "text/css; charset=utf-8"},
    {"/api-adapter.js", "/api-adapter.js.gz", "application/javascript; charset=utf-8"},
    {"/gif-decoder.js", "/gif-decoder.js.gz", "application/javascript; charset=utf-8"},
    {"/media-encoder.js", "/media-encoder.js.gz", "application/javascript; charset=utf-8"},
    {"/smart-export.js", "/smart-export.js.gz", "application/javascript; charset=utf-8"},
    {"/app.js", "/app.js.gz", "application/javascript; charset=utf-8"},
  };
  for (const auto& asset : assets) {
    if (path != asset.url) continue;
    auto file = webReady_ ? web_.open(asset.file) : fs::File{};
    if (!file) return sendError(request, {503, "WEB_UNAVAILABLE", "Flash the Web OS LittleFS image."});
    // index.html is always revalidated; it names the other assets by content, so those URLs never go stale.
    const bool page = !strcmp(asset.file, "/index.html.gz");
    return stream(request, file, asset.mime, "no-cache", true, page ? nullptr : "public, max-age=31536000, immutable");
  }
  return sendError(request, Missing);
}

esp_err_t Http::info(httpd_req_t* request) {
  auto* root = cJSON_CreateObject();
  put(root, "board", boardName());
  put(root, "flash", formatBytes(ESP.getFlashChipSize()));
  put(root, "psram", formatBytes(ESP.getPsramSize()));
  auto* capabilities = cJSON_AddObjectToObject(root, "capabilities");
  cJSON_AddNumberToObject(capabilities, "maxOutputSize", FrameSize);
  cJSON_AddItemToObject(capabilities, "supportedFpsRange", fpsRange());
  cJSON_AddBoolToObject(root, "simulation", false);
  return send(request, root);
}

esp_err_t Http::storage(httpd_req_t* request) {
  const auto usage = library_.storageUsage();
  size_t mediaCount;
  {
    std::lock_guard<std::mutex> lock(playback_.mutex);
    mediaCount = library_.mediaCount();
  }
  auto* root = cJSON_CreateObject();
  put(root, "used", formatBytes(usage.used));
  cJSON_AddNumberToObject(root, "usedBytes", usage.used);
  cJSON_AddNumberToObject(root, "itemCount", mediaCount);
  put(root, "capacity", formatBytes(usage.capacity));
  cJSON_AddNumberToObject(root, "capacityBytes", usage.capacity);
  cJSON_AddNumberToObject(root, "freeBytes", usage.free);
  cJSON_AddNumberToObject(root, "maxUploadBytes", usage.uploadLimit);
  cJSON_AddNumberToObject(root, "safeUploadBudgetBytes", usage.uploadLimit);
  cJSON_AddBoolToObject(root, "simulation", false);
  return send(request, root);
}

esp_err_t Http::status(httpd_req_t* request) {
#ifdef HOLOCUBE_MEDIA_TIMING
  const auto started = esp_timer_get_time();
#endif
  auto* root = cJSON_CreateObject();
  put(root, "board", boardName());
  const auto sample = thermalSample();
  if (sample.valid) {
    cJSON_AddNumberToObject(root, "temperature", std::round(sample.filtered * 10.0f) / 10.0f);
    cJSON_AddNumberToObject(root, "temperatureRaw", sample.raw);
  } else {
    cJSON_AddNullToObject(root, "temperature");
    cJSON_AddNullToObject(root, "temperatureRaw");
  }
  cJSON_AddNumberToObject(root, "thermalShutdownThreshold", HOLOCUBE_THERMAL_SHUTDOWN_C);
  put(root, "thermalState", thermalShutdownRequested() ? "THERMAL_SHUTDOWN" : "NORMAL");
  cJSON_AddBoolToObject(root, "temperatureSensorValid", sample.valid);
  put(root, "lastThermalShutdownReason", thermalReasonName(thermalLastShutdown()));
  cJSON_AddNumberToObject(root, "uptimeSeconds", esp_timer_get_time() / 1000000);
  const esp_reset_reason_t resetReason = esp_reset_reason();
  cJSON_AddNumberToObject(root, "resetReasonCode", static_cast<int>(resetReason));
  put(root, "resetReason", resetReasonName(resetReason));
  cJSON_AddNullToObject(root, "cpuUtilization");
  cJSON_AddBoolToObject(root, "cpuUtilizationSupported", false);
  cJSON_AddBoolToObject(root, "simulation", false);
  cJSON_AddBoolToObject(root, "hardwareConnected", true);

  // Runtime internal SRAM only (strictly excludes PSRAM).
  const size_t sramTotal = heap_caps_get_total_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
  const size_t sramFree = heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
  const size_t sramUsed = sramTotal > sramFree ? sramTotal - sramFree : 0;
  const size_t sramMinFree = heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
  cJSON_AddNumberToObject(root, "sramTotalBytes", sramTotal);
  cJSON_AddNumberToObject(root, "sramFreeBytes", sramFree);
  cJSON_AddNumberToObject(root, "sramUsedBytes", sramUsed);
  cJSON_AddNumberToObject(root, "sramMinFreeBytes", sramMinFree);

  // Runtime external PSRAM only (strictly excludes internal SRAM).
  const size_t psramTotal = psramFound() ? heap_caps_get_total_size(MALLOC_CAP_SPIRAM) : 0;
  const bool psramOk = psramFound() && psramTotal > 0;
  cJSON_AddBoolToObject(root, "psramAvailable", psramOk);
  if (psramOk) {
    const size_t psramFree = heap_caps_get_free_size(MALLOC_CAP_SPIRAM);
    const size_t psramUsed = psramTotal > psramFree ? psramTotal - psramFree : 0;
    cJSON_AddNumberToObject(root, "psramTotalBytes", psramTotal);
    cJSON_AddNumberToObject(root, "psramFreeBytes", psramFree);
    cJSON_AddNumberToObject(root, "psramUsedBytes", psramUsed);
  } else {
    cJSON_AddNullToObject(root, "psramTotalBytes");
    cJSON_AddNullToObject(root, "psramFreeBytes");
    cJSON_AddNullToObject(root, "psramUsedBytes");
  }

  // Runtime Flash & partition/filesystem telemetry (never hardcoded per board).
  const size_t flashTotal = ESP.getFlashChipSize();
  // getSketchSize() reads and SHA-256 verifies the whole app image. It cannot change while running.
  static const size_t fwSize = ESP.getSketchSize();
  const auto* appPart = esp_ota_get_running_partition();
  const size_t fwPartSize = appPart ? appPart->size : 0;
  const auto* webPart = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_DATA_SPIFFS, "web");
  const size_t webPartSize = webPart ? webPart->size : 0;
  const auto* mediaPart = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_DATA_SPIFFS, "media");
  const size_t mediaPartSize = mediaPart ? mediaPart->size : 0;

#ifdef HOLOCUBE_MEDIA_TIMING
  const auto storageStarted = esp_timer_get_time();
#endif
  const auto mediaUsage = library_.storageUsage();
#ifdef HOLOCUBE_MEDIA_TIMING
  const auto storageEnded = esp_timer_get_time();
  int64_t playbackLockUs;
#endif
  size_t mediaCount;
  {
    std::lock_guard<std::mutex> lock(playback_.mutex);
#ifdef HOLOCUBE_MEDIA_TIMING
    playbackLockUs = esp_timer_get_time() - storageEnded;
#endif
    mediaCount = library_.mediaCount();
    playback_.addStatus(root);
  }
  put(root, "mediaCapacity", formatBytes(mediaUsage.capacity));
  put(root, "storageUsed", formatBytes(mediaUsage.used));
  auto* flash = cJSON_AddObjectToObject(root, "flash");
  cJSON_AddNumberToObject(flash, "totalBytes", flashTotal);
  cJSON_AddNumberToObject(flash, "firmwareBytes", fwSize);
  cJSON_AddNumberToObject(flash, "firmwarePartitionBytes", fwPartSize);
  cJSON_AddNumberToObject(flash, "webPartitionBytes", webPartSize);
  cJSON_AddNumberToObject(flash, "webFsTotalBytes", webFsTotal_);
  cJSON_AddNumberToObject(flash, "webFsUsedBytes", webFsUsed_);
  cJSON_AddNumberToObject(flash, "mediaPartitionBytes", mediaPartSize);
  cJSON_AddNumberToObject(flash, "mediaFsTotalBytes", mediaUsage.capacity);
  cJSON_AddNumberToObject(flash, "mediaUsedBytes", mediaUsage.used);
  cJSON_AddNumberToObject(flash, "mediaFreeBytes", mediaUsage.free);
  cJSON_AddNumberToObject(flash, "maxUploadBytes", mediaUsage.uploadLimit);
  cJSON_AddNumberToObject(flash, "safeUploadBudgetBytes", mediaUsage.uploadLimit);
  cJSON_AddNumberToObject(flash, "itemCount", mediaCount);
  {
    std::lock_guard<std::mutex> lock(networkMutex_);
    network_.addStatus(root);
  }
  const auto result = send(request, root);
#ifdef HOLOCUBE_MEDIA_TIMING
  Serial.printf("MEDIA_TIMING status storage_us=%lld playback_wait_us=%lld total_us=%lld sent=%d\n",
                storageEnded - storageStarted, playbackLockUs, esp_timer_get_time() - started, result == ESP_OK);
#endif
  return result;
}

esp_err_t Http::display(httpd_req_t* request, const String& path, const cJSON* body) {
  using Callback = std::function<Error()>;
  Callback command;
  if (path == "/play" || path == "/pause") command = [&] { playback_.play(path == "/play"); return Error{}; };
  else if (path == "/display/reset") command = [&] { playback_.reset(); return Error{}; };
  else if (path == "/display") command = [&] {
    const auto* value = field(body, "enabled");
    if (!cJSON_IsBool(value)) return Invalid;
    playback_.setDisplay(cJSON_IsTrue(value));
    return Error{};
  };
  else if (path == "/brightness" || path == "/fps") command = [&] {
    const bool brightness = path == "/brightness";
    const auto* value = field(body, brightness ? "brightness" : "fps");
    if (!integer(value, brightness ? 0 : MinMediaFps, brightness ? 100 : MaxMediaFps)) return Invalid;
    if (brightness) playback_.setBrightness(value->valueint);
    else playback_.setFps(value->valueint);
    return Error{};
  };
  else if (path == "/display/mode") command = [&] {
    const int fps = fpsForPreset(stringValue(field(body, "mode")));
    if (!fps) return Invalid;
    playback_.setFps(fps);
    return Error{};
  };
  else if (path == "/display/aquarium") command = [&] {
    const auto* value = field(body, "enabled");
    if (!cJSON_IsBool(value)) return Invalid;
    if (!playback_.setAquarium(cJSON_IsTrue(value))) {
      return Error{503, "AQUARIUM_UNAVAILABLE", "Not enough display memory for Live Aquarium."};
    }
    return Error{};
  };
  else if (path == "/display/test") command = [&] {
    const auto* value = field(body, "pattern");
    const String pattern = stringValue(value);
    if (!cJSON_IsNull(value) && pattern != "red" && pattern != "green" && pattern != "blue" &&
        pattern != "white" && pattern != "black" && pattern != "pixel" && pattern != "grid" &&
        pattern != "center") return Invalid;
    playback_.setPattern(pattern);
    return Error{};
  };
  else return sendError(request, Missing);

  Error result;
  {
    std::lock_guard<std::mutex> lock(playback_.mutex);
    if (thermalShutdownRequested()) return ESP_FAIL;
    result = command();
    if (!result) playback_.activity();
  }
  return result ? sendError(request, result) : status(request);
}

esp_err_t Http::media(httpd_req_t* request, const String& path) {
  const int method = request->method;
  if (path == "/clear" && method == HTTP_POST) {
    Json body;
    if (const auto error = readJson(request, body)) return sendError(request, error, true);
    {
      std::lock_guard<std::mutex> lock(playback_.mutex);
      if (thermalShutdownRequested()) return ESP_FAIL;
      playback_.clear();
      playback_.activity();
    }
    return status(request);
  }
  if (!library_.ready) return sendError(request, Offline, request->content_len != 0);
  if (!path.length()) {
    if (method == HTTP_POST) return upload(request, "");
    if (method == HTTP_GET) return send(request, library_.mediaList());
    return sendError(request, Method, request->content_len != 0);
  }
  String id, action;
  if (!resource(path, id, action)) return sendError(request, Missing, request->content_len != 0);
  const Media* item = library_.media(id);
  if (!item) return sendError(request, Missing, request->content_len != 0);
  if (method == HTTP_GET) {
    if (!action.length()) return send(request, Library::json(*item));
    const bool thumbnail = action == "/thumb";
    if ((!thumbnail && action != "/file") || (thumbnail && !item->thumbMime.length())) return sendError(request, Missing);
    auto file = library_.fs.open(thumbnail ? item->thumbPath() : item->path());
    const char* cache = uriHasVersion(request->uri, item->key.c_str()) ? "private, max-age=31536000, immutable" : "no-store";
    return file ? stream(request, file, thumbnail ? item->thumbMime.c_str() : item->mime.c_str(), cache) : sendError(request, Missing);
  }
  if (method == HTTP_POST && !action.length()) return upload(request, id);
  Json body;
  if (const auto error = readJson(request, body)) return sendError(request, error, true);
  if (method == HTTP_PATCH && !action.length()) {
    const String name = stringValue(field(body.get(), "name"));
    if (!validLabel(name)) return sendError(request, Invalid);
    bool renamed;
    {
      std::lock_guard<std::mutex> lock(playback_.mutex);
      if (thermalShutdownRequested()) return ESP_FAIL;
      renamed = library_.rename(id, name);
      if (renamed) playback_.activity();
    }
    return renamed ? send(request, Library::json(*library_.media(id))) : sendError(request, Disk);
  }
  if (method == HTTP_DELETE && !action.length()) {
#ifdef HOLOCUBE_MEDIA_TIMING
    const auto started = esp_timer_get_time();
    int64_t locked, removeStarted, removeEnded;
#endif
    bool removed;
    {
      std::lock_guard<std::mutex> lock(playback_.mutex);
#ifdef HOLOCUBE_MEDIA_TIMING
      locked = esp_timer_get_time();
#endif
      if (thermalShutdownRequested()) return ESP_FAIL;
      playback_.prepareFileChange(id);
      if (thermalShutdownRequested()) return ESP_FAIL;
#ifdef HOLOCUBE_MEDIA_TIMING
      removeStarted = esp_timer_get_time();
#endif
      removed = library_.remove(id);
#ifdef HOLOCUBE_MEDIA_TIMING
      removeEnded = esp_timer_get_time();
#endif
      if (removed) {
        playback_.catalogChanged();
        playback_.activity();
      }
    }
    const auto result = removed ? status(request) : sendError(request, Disk);
#ifdef HOLOCUBE_MEDIA_TIMING
    Serial.printf("MEDIA_TIMING delete playback_wait_us=%lld prepare_us=%lld remove_us=%lld total_us=%lld ok=%d sent=%d\n",
                  locked - started, removeStarted - locked, removeEnded - removeStarted,
                  esp_timer_get_time() - started, removed, result == ESP_OK);
#endif
    return result;
  }
  if (method == HTTP_POST && action == "/select") {
    {
      std::lock_guard<std::mutex> lock(playback_.mutex);
      if (thermalShutdownRequested()) return ESP_FAIL;
      playback_.select(id);
      playback_.activity();
    }
    return status(request);
  }
  return sendError(request, action.length() ? Missing : Method);
}

esp_err_t Http::upload(httpd_req_t* request, const String& existing) {
  if (thermalShutdownRequested()) return sendError(request, ThermalError, true);
  if (!existing.length() && library_.mediaCount() >= MaxMedia) {
    Multipart(request, library_).drain(MaxDrainBytes);
    return sendError(request, Limit, true);
  }
#ifdef HOLOCUBE_MEDIA_TIMING
  const auto started = esp_timer_get_time();
#endif
  library_.discardUpload();
  trace(TraceTask::Http, TracePhase::UploadReceive);
  Multipart form(request, library_);
#ifdef HOLOCUBE_MEDIA_TIMING
  const auto receiveStarted = esp_timer_get_time();
#endif
  if (const auto error = form.receive()) {
#ifdef HOLOCUBE_MEDIA_TIMING
    Serial.printf("MEDIA_TIMING receive_error status=%d receive_us=%lld socket_us=%lld write_us=%lld\n",
                  error.status, esp_timer_get_time() - receiveStarted, form.socketReadUs, form.fileWriteUs);
#endif
    library_.discardUpload();
    // Thermal stop and receive timeout must not keep reading; other rejections drain first.
    if (error.status != ThermalError.status && error.status != 408) form.drain(MaxDrainBytes);
    return sendError(request, error, true);
  }
#ifdef HOLOCUBE_MEDIA_TIMING
  const auto receiveEnded = esp_timer_get_time();
#endif
  if (thermalShutdownRequested()) {
    library_.discardUpload();
    return sendError(request, ThermalError, true);
  }
  Media media;
  media.name = form.value("name");
  const String kind = form.value("kind");
  const String mime = form.value("mimeType");
  const auto* previous = library_.media(existing);
  if (!media.name.length() && previous) media.name = previous->name;
  const bool video = kind == "video" || mime == MjpegMime;
  if (!media.name.length()) media.name = video ? "Video.mjpeg" : "Image";
  const String width = form.value("width"), height = form.value("height");
  trace(TraceTask::Http, TracePhase::UploadInspect);
#ifdef HOLOCUBE_MEDIA_TIMING
  const auto inspectStarted = esp_timer_get_time();
#endif
  Format format, thumbnail;
  const bool valid = validLabel(media.name) &&
                     (!kind.length() || kind == (video ? "video" : "image")) &&
                     (!width.length() || width == "240") && (!height.length() || height == "240") &&
                     inspectMedia(library_.fs, StagedMedia, video, false, format) &&
                     (!mime.length() || mime == format.mime) &&
                     (!form.thumbBytes || inspectMedia(library_.fs, StagedThumb, false, true, thumbnail));
#ifdef HOLOCUBE_MEDIA_TIMING
  const auto inspectEnded = esp_timer_get_time();
#endif
  if (!valid) {
    library_.discardUpload();
    return sendError(request, FormatError);
  }
  media.mime = format.mime;
  media.width = format.width;
  media.height = format.height;
  media.fps = format.fps;
  media.frames = format.frames;
  media.durationMs = format.durationMs;
  media.bytes = form.mediaBytes;
  if (form.thumbBytes) media.thumbMime = thumbnail.mime;
  trace(TraceTask::Http, TracePhase::UploadCommit);
#ifdef HOLOCUBE_MEDIA_TIMING
  const auto commitStarted = esp_timer_get_time();
  int64_t locked;
#endif
  bool installed;
  {
    std::lock_guard<std::mutex> lock(playback_.mutex);
#ifdef HOLOCUBE_MEDIA_TIMING
    locked = esp_timer_get_time();
#endif
    if (!thermalShutdownRequested()) playback_.prepareFileChange(existing);
    installed = !thermalShutdownRequested() && library_.install(media, existing);
    if (installed) {
      playback_.mediaReplaced(existing);
      playback_.activity();
    }
  }
#ifdef HOLOCUBE_MEDIA_TIMING
  const auto commitEnded = esp_timer_get_time();
#endif
  library_.discardUpload();
  const auto result = installed ? send(request, Library::json(media), existing.length() ? 200 : 201) :
      sendError(request, thermalShutdownRequested() ? ThermalError : Disk);
#ifdef HOLOCUBE_MEDIA_TIMING
  Serial.printf("MEDIA_TIMING upload bytes=%u receive_us=%lld socket_us=%lld write_us=%lld inspect_us=%lld "
                "playback_wait_us=%lld commit_us=%lld total_us=%lld ok=%d sent=%d\n",
                unsigned(form.mediaBytes + form.thumbBytes), receiveEnded - receiveStarted,
                form.socketReadUs, form.fileWriteUs, inspectEnded - inspectStarted, locked - commitStarted,
                commitEnded - locked, esp_timer_get_time() - started, installed, result == ESP_OK);
#endif
  return result;
}

esp_err_t Http::playlists(httpd_req_t* request, const String& path) {
  if (!library_.ready) return sendError(request, Offline, request->content_len != 0);
  const int method = request->method;
  if (!path.length() && method == HTTP_GET) return send(request, library_.playlistList());
  if (method == HTTP_GET) return sendError(request, Missing);
  Json body;
  if (const auto error = readJson(request, body)) return sendError(request, error, true);
  if (method == HTTP_POST && (path == "/stop" || path == "/next" || path == "/prev")) {
    {
      std::lock_guard<std::mutex> lock(playback_.mutex);
      if (thermalShutdownRequested()) return ESP_FAIL;
      if (path == "/stop") playback_.stop();
      else playback_.next(path == "/prev", true);
      playback_.activity();
    }
    return status(request);
  }
  const bool create = !path.length() && method == HTTP_POST;
  String id, action;
  if (!create && !resource(path, id, action)) return sendError(request, Missing);
  auto* existing = library_.playlist(id);
  if (!create && !existing) return sendError(request, Missing);
  if (method == HTTP_POST && action == "/start") {
    const auto* index = field(body.get(), "startIndex");
    if ((index && !integer(index, 0, MaxPlaylistItems - 1)) || existing->items.empty()) {
      return sendError(request, {422, "INVALID_PLAYLIST", "Playlist has no playable item at that index."});
    }
    bool started;
    {
      std::lock_guard<std::mutex> lock(playback_.mutex);
      if (thermalShutdownRequested()) return ESP_FAIL;
      started = playback_.start(*existing, index ? index->valueint : 0);
      if (started) playback_.activity();
    }
    return started ? status(request) : sendError(request, Invalid);
  }
  if (method == HTTP_DELETE && !action.length()) {
    bool removed;
    {
      std::lock_guard<std::mutex> lock(playback_.mutex);
      if (thermalShutdownRequested()) return ESP_FAIL;
      removed = library_.removePlaylist(id);
      if (removed) {
        playback_.catalogChanged();
        playback_.activity();
      }
    }
    return removed ? status(request) : sendError(request, Disk);
  }
  if (!create && (method != HTTP_PATCH || action.length())) return sendError(request, Method);
  if (create && library_.playlistCount() >= MaxPlaylists) return sendError(request, Limit);
  Playlist draft = existing ? *existing : Playlist{};
  if (const auto* name = field(body.get(), "name")) draft.name = stringValue(name);
  if (!validLabel(draft.name)) return sendError(request, Invalid);
  if (const auto* duration = field(body.get(), "imageDurationSec")) {
    if (!integer(duration, MinPlaylistImageSeconds, MaxPlaylistImageSeconds)) return sendError(request, Invalid);
    draft.imageSeconds = duration->valueint;
  }
  if (const auto* loop = field(body.get(), "loop")) {
    if (!cJSON_IsBool(loop)) return sendError(request, Invalid);
    draft.loop = cJSON_IsTrue(loop);
  }
  if (const auto* shuffle = field(body.get(), "shuffle")) {
    if (!cJSON_IsBool(shuffle)) return sendError(request, Invalid);
    draft.shuffle = cJSON_IsTrue(shuffle);
  }
  if (const auto* items = field(body.get(), "items")) {
    if (!cJSON_IsArray(items) || cJSON_GetArraySize(items) > MaxPlaylistItems) return sendError(request, Invalid);
    draft.items.clear();
    const cJSON* item;
    cJSON_ArrayForEach(item, items) {
      Entry entry{stringValue(field(item, "entryId")), stringValue(field(item, "mediaId"))};
      if (!entry.id.length()) entry.id = Library::id();
      if (!validLabel(entry.id, 64) || !library_.media(entry.mediaId) ||
          std::any_of(draft.items.begin(), draft.items.end(), [&](const Entry& e) { return e.id == entry.id; })) {
        return sendError(request, Invalid);
      }
      draft.items.push_back(std::move(entry));
    }
  }
  bool saved;
  {
    std::lock_guard<std::mutex> lock(playback_.mutex);
    if (thermalShutdownRequested()) return ESP_FAIL;
    saved = library_.putPlaylist(draft);
    if (saved) {
      playback_.catalogChanged();
      playback_.activity();
    }
  }
  return saved ? send(request, Library::json(draft), create ? 201 : 200) : sendError(request, Disk);
}

esp_err_t Http::network(httpd_req_t* request, const String& path) {
  if (request->method == HTTP_GET && !path.length()) {
    Json result;
    {
      std::lock_guard<std::mutex> lock(networkMutex_);
      result.reset(network_.json());
    }
    return send(request, result.release());
  }
  if (request->method != HTTP_POST || !path.length()) {
    return sendError(request, Method, request->content_len != 0);
  }
  Json body;
  if (const auto error = readJson(request, body)) return sendError(request, error, true);
  Error result;
  Json response;
  {
    std::lock_guard<std::mutex> lock(networkMutex_);
    if (thermalShutdownRequested()) return ESP_FAIL;
    result = network_.command(path, body.get());
    if (!result) response.reset(network_.json());
  }
  if (result) return sendError(request, result);
  {
    std::lock_guard<std::mutex> lock(playback_.mutex);
    playback_.activity();
  }
  const bool pending = cJSON_IsTrue(field(field(response.get(), "ap"), "pendingRestart"));
  return send(request, response.release(), pending ? 202 : 200);
}
}
