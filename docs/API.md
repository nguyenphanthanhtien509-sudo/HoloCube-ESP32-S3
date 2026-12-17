# HOLOCUBE Web OS — REST API Contract

Hợp đồng REST cho Web OS Production trên ESP32-S3 N4R2. Web gọi các đường dẫn tương đối cùng origin với AP đang chạy. Simulator dùng cùng hình dạng dữ liệu qua `web/api-adapter.js` và `web/mock-api.js`, với `simulation: true` và số đo phần cứng để trống.

Firmware là nguồn của trạng thái LCD, phát media, IP đã áp dụng, thông số lưu trữ và ngưỡng nhiệt. Các bảng dưới đây mô tả phản hồi Production. `web/sim.html` dùng IndexedDB để lưu thư viện Simulator.

---

## 1. System, Capabilities & Storage

| Method | Endpoint | Timeout | Response Schema / Ghi chú |
|---|---|---|---|
| `GET` | `/api/info` | 8s | `{ "board": "ESP32-S3 N4R2", "flash": "4 MB", "psram": "2 MB", "capabilities": { "maxOutputSize": 240, "supportedFpsRange": { "min": 10, "max": 40, "presets": { "eco": 15, "balanced": 20, "performance": 25, "smooth": 35, "turbo": 40 } } }, "simulation": false }` |
| `GET` | `/api/status` | 8s | Trạng thái tổng hợp (chi tiết schema thực tế bên dưới) |
| `GET` | `/api/storage` | 8s | `{ "used": "1.5 MB", "usedBytes": 1622016, "itemCount": 3, "capacity": "2.2 MB", "capacityBytes": 2228224, "freeBytes": 606208, "maxUploadBytes": 507904, "safeUploadBudgetBytes": 507904, "simulation": false }` |

`GET /api/storage` trả `capacityBytes`, `usedBytes` và `freeBytes` tính theo phân vùng Media. `safeUploadBudgetBytes` và `maxUploadBytes` dùng cùng giới hạn `min(floor(freeBytes × 0.85), max(0, freeBytes − 96 KiB))`. Cả file media và thumbnail đều tính vào giới hạn này. `/api/status.flash` trả cùng dữ liệu dạng `mediaFsTotalBytes`, `mediaUsedBytes`, `mediaFreeBytes`, `maxUploadBytes`, `safeUploadBudgetBytes` và `itemCount`. Dashboard dùng snapshot này. Studio đọc `/api/storage` khi cần làm mới ngân sách trước thao tác lưu. Simulator báo số byte media và thumbnail đã lưu, với giới hạn thiết bị là `null`. Upload trực tiếp quá giới hạn trả HTTP 413 và dọn staging.

### Ví dụ GET /api/status

```json
{
  "board": "ESP32-S3 N4R2",
  "temperature": 62.3,
  "temperatureRaw": 62.8,
  "temperatureSensorValid": true,
  "thermalShutdownThreshold": 85,
  "thermalState": "NORMAL",
  "lastThermalShutdownReason": "NONE",
  "uptimeSeconds": 1240,
  "cpuUtilizationSupported": false,
  "simulation": false,
  "hardwareConnected": true,
  "sramTotalBytes": 327680,
  "sramFreeBytes": 208768,
  "sramUsedBytes": 118912,
  "sramMinFreeBytes": 207392,
  "psramAvailable": true,
  "psramTotalBytes": 2097152,
  "psramFreeBytes": 1818203,
  "psramUsedBytes": 278949,
  "mediaCapacity": "2.2 MB",
  "storageUsed": "1.5 MB",
  "flash": {
    "totalBytes": 4194304,
    "firmwareBytes": 1030496,
    "firmwarePartitionBytes": 1572864,
    "webPartitionBytes": 262144,
    "webFsTotalBytes": 253952,
    "webFsUsedBytes": 81920,
    "mediaPartitionBytes": 2293760,
    "mediaFsTotalBytes": 2228224,
    "mediaUsedBytes": 1622016,
    "mediaFreeBytes": 606208,
    "maxUploadBytes": 507904,
    "safeUploadBudgetBytes": 507904,
    "itemCount": 3
  },
  "displayOn": true,
  "playing": true,
  "brightness": 82,
  "targetFps": 40,
  "actualFps": null,
  "spiClockConfiguredHz": 40000000,
  "spiClockActualHz": 40000000,
  "droppedFrames": 0,
  "jpegDecoder": "JPEGDEC 1.8.5 (SIMD)",
  "dmaPipeline": "Ping-pong 240x16 (Internal SRAM)",
  "prefetchActive": true,
  "performanceMode": "turbo",
  "supportedFpsRange": {
    "min": 10,
    "max": 40,
    "presets": { "eco": 15, "balanced": 20, "performance": 25, "smooth": 35, "turbo": 40 }
  },
  "lcdTestPattern": null,
  "activeMediaId": null,
  "activeMediaKind": "default",
  "activeMediaFps": null,
  "activeMediaDuration": null,
  "activeMediaFrames": null,
  "activeMediaUpdatedAt": null,
  "media": "Default hologram",
  "customImageUrl": null,
  "activePlaylistId": null,
  "activePlaylistName": null,
  "activePlaylistIndex": 0,
  "activePlaylistTotal": 0,
  "activePlaylistLoop": true,
  "activePlaylistShuffle": false,
  "activePlaylistImageDurationSec": 5,
  "networkMode": "CONFIG",
  "networkState": "AP_WAITING_CLIENT",
  "networkTransitionReason": "AP_READY",
  "apClientCount": 0,
  "apTimeoutRemainingMs": 28500,
  "wifiRadioOn": true,
  "ap": "HOLOCUBE",
  "apIp": "192.168.4.1",
  "apConfiguredIp": "192.168.4.1",
  "apDefaultIp": "192.168.4.1",
  "apPendingRestart": false,
  "apMac": "02:12:34:56:78:9A"
}
```
`actualFps`, `spiClockActualHz`, `psram*` hoặc `temperature` trả `null` khi chưa có số đo tương ứng. `performanceMode` là `"custom"` nếu `targetFps` không trùng 5 mốc preset (`15/20/25/35/40`).

---

## 2. Display Control, Performance Mode & LCD Test

Mọi endpoint `POST` dưới đây kiểm tra cùng origin (`sameOrigin`), nhận JSON body và trả về object `/api/status` mới nhất:

| Method | Endpoint | Body | Mô tả |
|---|---|---|---|
| `POST` | `/api/display` | `{ "enabled": true \| false }` | Bật lại màn hình (gọi `wakePanel()` + ST7789 settle `130 ms`) hoặc tắt màn hình (`sleepPanel()`); không thay đổi vòng đời mạng. |
| `POST` | `/api/brightness` | `{ "brightness": 0..100 }` | Đèn nền LCD PWM `GPIO7` (frontend debounce `180 ms` trước khi gửi). |
| `POST` | `/api/fps` | `{ "fps": 10..40 }` | Đặt Target FPS tùy chỉnh trong `supportedFpsRange` (`10..40`). |
| `POST` | `/api/display/mode` | `{ "mode": "eco" \| "balanced" \| "performance" \| "smooth" \| "turbo" }` | Đặt FPS theo preset: `15` (`eco`), `20` (`balanced`), `25` (`performance`), `35` (`smooth`), `40` (`turbo`). |
| `POST` | `/api/display/test` | `{ "pattern": "red" \| "green" \| "blue" \| "white" \| "black" \| "pixel" \| "grid" \| "center" \| null }` | Vẽ mẫu LCD Test / Lưới căn chỉnh / Điểm tâm ra LCD (không lưu file); `null` để thoát. |
| `POST` | `/api/display/reset` | `{}` | Khôi phục mặc định (`displayOn: true`, `brightness: 82`, `balanced/20 FPS`, `lcdTestPattern: null`). |
| `POST` | `/api/display/aquarium` | `{ "enabled": true \| false }` | Bật/tắt **Live Aquarium** (hoạt cảnh sinh trực tiếp, không đọc media). Lựa chọn media/playlist bên dưới được giữ nguyên và phát lại khi tắt. `503 AQUARIUM_UNAVAILABLE` nếu thiếu buffer DMA. |
| `POST` | `/api/play` | `{}` | Tiếp tục phát và xóa cờ lỗi giải mã. |
| `POST` | `/api/pause` | `{}` | Tạm dừng phát frame mới. |

Khi Aquarium bật, `status` trả `activeMediaKind: "aquarium"`, `media: "Live Aquarium"`, các trường `activeMediaId`, `customImageUrl`, `activeMedia*`, `activePlaylistId` là `null`; `aquariumAvailable` cho biết firmware chạy được chế độ này. `play`/`pause`/`fps` áp dụng cho Aquarium. Chọn media, bắt đầu playlist, `next`/`prev` hoặc `/api/media/clear` sẽ thoát Aquarium; xóa media hay sửa playlist thì không. Chế độ được lưu NVS (một lần khi bật/tắt) nên tự khôi phục sau khi khởi động lại.

---

## 3. Media Library & Upload Multipart

| Method | Endpoint | Timeout | Request / Response |
|---|---|---|---|
| `GET` | `/api/media` | 8s | Mảng metadata: `[{ id, name, kind: "image"\|"video", mimeType, width, height, fps, durationSec, frameCount, sizeBytes, fileUrl, thumbnailUrl, createdAt, updatedAt }]` |
| `GET` | `/api/media/:id` | 8s | Metadata một mục media (kèm `fileUrl`, `thumbnailUrl`). |
| `GET` | `/api/media/:id/file` | 60s | Stream binary gốc (`image/png`, `image/jpeg`, `video/x-motion-jpeg`) để preview trên Dashboard/Media hoặc sửa ảnh. |
| `GET` | `/api/media/:id/thumb` | 8s | Stream ảnh thumbnail JPEG/PNG hiển thị trên thẻ Media Library / Playlist. |
| `POST` | `/api/media` | 60s | `multipart/form-data`: `file` (Blob PNG/JPEG/MJPEG `240×240`), `thumbnail` (tùy chọn ≤ `96 KiB`), `name`, `kind`, `mimeType`, `width`, `height`, `fps` (`10..40`), `durationSec`, `frameCount` → Media metadata JSON (`200`/`201`). Multipart có giới hạn nhận body 60 giây và trả `408 REQUEST_TIMEOUT` khi hết hạn. |
| `POST` | `/api/media/:id` | 60s | `multipart/form-data` cập nhật nội dung đã chỉnh sửa tại chỗ (trả Media metadata JSON). |
| `PATCH` | `/api/media/:id` | 8s | JSON `{ "name": "..." }` để đổi tên. |
| `DELETE` | `/api/media/:id` | 8s | Xóa file media trên LittleFS, gỡ tham chiếu trong playlist và trả status mới. |
| `POST` | `/api/media/:id/select` | 8s | `{}` → chọn phát đơn lẻ trên thiết bị (thoát playlist nếu đang chạy). |
| `POST` | `/api/media/clear` | 8s | `{}` → khôi phục hologram mặc định. |


`fileUrl`, `thumbnailUrl` và `customImageUrl` kèm `?v=<khóa nội dung>`. Khóa đổi mỗi lần nội dung được lưu lại. Firmware chỉ trả `Cache-Control: private, max-age=31536000, immutable` khi `v` khớp khóa hiện tại, nên trình duyệt dùng lại ảnh và video đã tải. URL thiếu `v` hoặc `v` cũ vẫn là `no-store`. Client phải dùng URL từ metadata và không tự đặt `cache: "no-store"` khi tải. File Web OS tĩnh trả `ETag` lấy từ phần đuôi gzip (`"<crc32>-<độ dài>"` của nội dung chưa nén); `If-None-Match` khớp thì nhận `304` không kèm body. `index.html` luôn là `Cache-Control: no-cache`. Khi đóng gói, `tools/package_web.py` ghi vào `index.html` URL dạng `app.js?v=<crc32>-<độ dài>` cho từng CSS/JS; firmware chỉ trả `public, max-age=31536000, immutable` khi `v` khớp đúng ETag hiện tại, còn lại là `no-cache`.

Web Production dùng chung `postMediaForm()` khi tạo media hoặc cập nhật nội dung nhị phân. Adapter kiểm tra tổng byte file và thumbnail bằng giới hạn firmware gần nhất. Mẫu có hiệu lực trong 5 giây. Khi cần mẫu mới, adapter đọc `GET /api/storage` một lần trước khi gửi upload. Nếu đã biết file vượt giới hạn, Web báo `STORAGE_FULL` và dừng trước khi gửi body. Khi chưa có giới hạn sử dụng được, firmware kiểm tra upload theo dung lượng LittleFS thực tế.

`POST` thành công vẫn trả metadata media. Adapter bỏ cache giới hạn sau khi gửi upload, rồi dùng lần đọc status hoặc storage kế tiếp. `DELETE /api/media/:id` trả status mới và adapter dùng `flash` trong phản hồi này. Phản hồi dung lượng bắt đầu trước giao dịch đã kết thúc không thay thế cache mới.

Khi server từ chối do đủ số mục hoặc gặp lỗi ở bước nhận multipart, server có thể đọc bỏ tối đa 3 MiB phần body chưa nhận trước khi trả lỗi và đóng kết nối. Mục đích là để Safari có cơ hội nhận mã lỗi. Drain bỏ qua lỗi thermal và lỗi `408`. Toàn bộ drain dài tối đa 15 giây. Mỗi lần đọc chờ socket tối đa 2 giây và không quá thời gian còn lại, client im lặng bị ngắt sau 2 giây. HTTP server xử lý tuần tự, nên request khác vẫn phải chờ trong lúc drain.

---

## 4. Playlist Manager (Tham chiếu `mediaId`, tối đa 12 playlist × 32 mục)

REST và Simulator nhận `imageDurationSec` là số nguyên 1–300 giây, mặc định 5 giây. Thanh trượt trong Web OS cho phép chọn 2–30 giây.

| Method | Endpoint | Request / Response |
|---|---|---|
| `GET` | `/api/playlists` | Mảng `{ id, name, imageDurationSec, loop, shuffle, items: [{ entryId, mediaId }], createdAt, updatedAt }` |
| `POST` | `/api/playlists` | `{ name, imageDurationSec }` → Playlist JSON vừa tạo |
| `PATCH` | `/api/playlists/:id` | `{ name?, imageDurationSec?, loop?, shuffle?, items? }` → Playlist JSON đã cập nhật |
| `DELETE` | `/api/playlists/:id` | Trả về status JSON |
| `POST` | `/api/playlists/:id/start` | `{ startIndex }` → Bắt đầu phát playlist, trả về status JSON |
| `POST` | `/api/playlists/stop` | `{}` → Dừng playlist |
| `POST` | `/api/playlists/next` | `{}` → Chuyển mục tiếp theo |
| `POST` | `/api/playlists/prev` | `{}` → Chuyển mục trước |

---

## 5. Offline + AP

Cấp nguồn hoặc nhấn EN mở CONFIG tại IP đã lưu. Mặc định là `192.168.4.1`. Sau 30 giây không client, AP và HTTP dừng để vào DISPLAY. Các đường dẫn REST của Web OS dùng cùng origin.

| Method | Endpoint | Hành vi |
|---|---|---|
| `GET` | `/api/network` | `ap.ip` là IP đang chạy. `ap.configuredIp` là IP đã xác nhận và dùng sau reset. `ap.pendingIp`, `ap.pendingSsid` và `ap.pendingRestart` chỉ mô tả thay đổi chờ xử lý. `ap.notice` báo kết quả. |
| `POST` | `/api/network/ap` | Nhận `{ssid?, password?, ip?}`. IP dạng `192.168.X.Y`, X từ 0–255 và Y từ 1–254. Bỏ trường mật khẩu để giữ nguyên. Gửi chuỗi rỗng để dùng AP mở qua API. |
| `POST` | `/api/network/ap/reset` | Nhận `{}` để đặt lại IP mặc định. Tên, mật khẩu và media giữ nguyên. |

Lệnh thay đổi trả `202 Accepted` với `ap.pendingRestart: true` và `ap.saved: false`. Firmware đợi request và giao dịch đang chạy kết thúc, xác nhận AP mới khởi động rồi mới ghi NVS. Nếu khởi động hoặc ghi NVS thất bại, firmware quay lại cấu hình trước. Lệnh không làm đổi cấu hình trả `200 OK` mà không restart AP hoặc ghi NVS. Kênh 6 được đặt cố định trong firmware. Subnet, gateway và dải DHCP do backend tính theo địa chỉ thực tế.

Cấu hình cũ dùng IP `10.x` hoặc `172.16–31.x` sẽ chạy với tiền tố `192.168.` và giữ hai cụm cuối, tên và mật khẩu. Firmware chuyển đổi lúc đọc để tiếp tục dùng được dữ liệu trước đó. Bản ghi AP cập nhật khi người dùng thực sự đổi cấu hình.

`GET /api/status` dùng `apIp` cho IP đang chạy và `apConfiguredIp` cho IP đã xác nhận, kể cả lúc Offline. Cả hai endpoint trả `networkMode`, `networkState`, `networkTransitionReason`, `apClientCount`, `apTimeoutRemainingMs` và `wifiRadioOn`. Request mới khi server đang kết thúc phiên có thể nhận `503 NETWORK_TRANSITION`.

### Telemetry bảo vệ nhiệt

`GET /api/status` vẫn dùng `temperature` (EMA 0,25 theo mẫu 1 Hz). Các trường thêm gồm `temperatureRaw` (°C), `temperatureSensorValid`, `thermalShutdownThreshold` (ngưỡng đang chạy, 85°C trên N4R2), `thermalState` và `lastThermalShutdownReason` (giá trị RTC gần nhất hoặc `NONE`). Hai trường nhiệt độ trả `null` khi mẫu lỗi hoặc quá hạn. Boot và monitor dùng chung ngưỡng và kích hoạt shutdown khi mẫu raw hợp lệ bằng hoặc vượt ngưỡng. Dashboard lấy ngưỡng trực tiếp từ trường này. Sau khi khóa `THERMAL_SHUTDOWN`, request mới có thể nhận 503 hoặc mất socket khi server tắt. API và Serial USB thông thường dừng khi vào Deep Sleep.

---

## 6. Định dạng lỗi HTTP & xử lý chuyển pha mạng

Mọi response lỗi `4xx/5xx` trả về JSON:
```json
{ "error": "Thông báo lỗi mô tả rõ nguyên nhân", "code": "STORAGE_FULL" }
```
Các mã lỗi chuẩn chính yếu:
- `400 INVALID_REQUEST` / `INVALID_FORMAT` / `INVALID_AP_IP`
- `403 INVALID_ORIGIN` (request ghi khác origin thiết bị)
- `404 NOT_FOUND`
- `405 METHOD_NOT_ALLOWED`
- `408 REQUEST_TIMEOUT` (hết thời gian socket hoặc quá `UploadReceiveMs = 60000 ms`)
- `409 AP_BUSY` / `AP_INACTIVE` / `LIMIT_REACHED`
- `413 STORAGE_FULL` (vượt dung lượng lưu) / `PAYLOAD_TOO_LARGE` (JSON quá lớn)
- `500 STORAGE_ERROR` / `PERSISTENCE_ERROR` / `INTERNAL_ERROR`
- `503 NETWORK_TRANSITION` (server đang dừng hoặc áp dụng cấu hình AP), `THERMAL_SHUTDOWN`, `STORAGE_UNAVAILABLE` hoặc `OUT_OF_MEMORY`

`web/api-adapter.js` phân biệt lỗi nghiệp vụ HTTP (`4xx/5xx` — giữ nguyên trạng thái kết nối hoặc thông báo rõ) với lỗi mất kết nối (`TIMEOUT`, `DISCONNECTED`), đồng thời hủy fetch preview cũ bằng `AbortController` mà không báo nhầm mất kết nối.
