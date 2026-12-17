# HOLOCUBE Media Binary Format Specification

Tài liệu mô tả cấu trúc nhị phân và quy trình mã hóa/giải mã chính xác theo `web/media-encoder.js`, `web/app.js`, và `src/MediaFormat.cpp` / `src/Playback.cpp` trên **ESP32-S3 N4R2 + ST7789V 240×240**.

---

## 1. Ảnh tĩnh (`image/png` và `image/jpeg`)

- **Định dạng xuất ảnh từ Holo Studio:**
  - **PNG:** Standard **PNG** (`89 50 4E 47 0D 0A 1A 0A`), hoặc **JPEG** (`4:4:4` khi bật tùy chọn nén/tối ưu).
- **Độ phân giải cố định:** **`240 × 240` pixel**, nền đen `#000000` (tối ưu cho lăng kính Pepper's Ghost 45°).
- **File mẫu kiểm thử thực tế:** `samples/holocube-sample-240x240.png` (`36,532 B`, hiển thị qua `LovyanGFX drawPng()` / `pngle`).

---

## 2. Video & GIF đã chuyển đổi (`.mjpeg`, MIME `video/x-motion-jpeg`)

### 2.1. Tổng quan container & tối ưu chất lượng (`a3b609f+`)
- Chuỗi các **frame JPEG baseline (`SOF0`) độc lập** nối liên tiếp nhau (Raw Motion-JPEG stream), độ phân giải mỗi frame **`240 × 240` pixel**.
- **Chroma Subsampling (`web/media-encoder.js`):** Mặc định bật **JPEG `4:4:4` (`MiniJpeg`, yếu tố lấy mẫu `0x11, 0x11, 0x11`)** để triệt tiêu nhòe viền và đốm xanh/đỏ `16×16` ở nền chuyển tối của chuẩn `4:2:0` trình duyệt (`canvas.toBlob` / `convertToBlob` vẫn được giữ làm phương án fallback khi tắt tùy chọn 4:4:4).
- **Thông số đầu ra:** Quality `0.30`–`0.95` (mặc định tối ưu N4R2 `0.75`–`0.85`), **FPS thuộc `10..40`** (`10, 15, 20, 25, 30, 35, 40`; preset Web OS: `eco=15`, `balanced=20`, `performance=25`, `smooth=35`, `turbo=40`), thời lượng tối đa `5.0 giây`.
- **Tiền xử lý trên trình duyệt (`web/app.js`):** Progressive Downsampling `240×240`, `Contain/Cover`, Zoom/Pan/Rotate/Mirror, **Pixel Exposure** / Contrast / Saturation / Black Crush, các LUT màu (`natural`, `vivid`, `holo`, `neon`, `cyan`; `main` working tree WIP bổ sung `hiCap` kìm đỉnh vùng trắng `236/255` & `234/255`), và nền đen `#000000` (GIF có alpha được ghép sẵn lên `#000000`).

### 2.2. Header Metadata trong Frame 0 (`COM` Marker `0xFF 0xFE`)
Ngay sau 2 byte `SOI` (`0xFF 0xD8`) của **Frame 0**, `injectComAfterSoi()` trong `web/media-encoder.js` chèn một JPEG Comment (`COM`) segment chuẩn Big-Endian:

```text
Offset 0..1 : 0xFF 0xD8                  (JPEG SOI của Frame 0)
Offset 2..3 : 0xFF 0xFE                  (JPEG COM Marker)
Offset 4..5 : [LenHi] [LenLo]            (uint16 Big-Endian = payloadLength + 2)
Offset 6..N : ASCII Payload              "HOLOCUBE|v=1|w=240|h=240|fps=20|frames=20|ms=1000"
Offset N+1..: Phần JPEG còn lại của Frame 0 ... [0xFF 0xD9]
```

Các trường ASCII phân tách bằng `|`:
- `v=1`: phiên bản format.
- `w=240`, `h=240`: chiều rộng & chiều cao pixel.
- `fps`: tốc độ khung hình nguồn (`10..40`). Nếu thiếu COM header, firmware dùng mặc định `20 FPS`.
- `frames`: tổng số frame JPEG có trong file.
- `ms`: tổng thời lượng đoạn cắt tính bằng mili-giây (`Math.round(spanSec * 1000)`).

### 2.3. Ranh giới từng frame & quy tắc parse chuẩn (`5c23b62` / `src/MediaFormat.cpp`)
```text
Frame 0   : [0xFF 0xD8] [0xFF 0xFE ...] [...JPEG Segments + ECS...] [0xFF 0xD9]
Frame 1   : [0xFF 0xD8] [0xFF ...]      [...JPEG Segments + ECS...] [0xFF 0xD9]
...
Frame K-1 : [0xFF 0xD8] [0xFF ...]      [...JPEG Segments + ECS...] [0xFF 0xD9]
```
- **Lưu ý quan trọng:** Không quét mù cặp byte `0xFF 0xD9` vì chuỗi dữ liệu dài (ví dụ EXIF/APP segment) có thể chứa byte trùng. Cả `MediaReader::jpeg()` (`src/MediaFormat.cpp`) lẫn `findJpegFrameEnd()` (`web/media-encoder.js`, commit `5c23b62`) đều **duyệt theo chiều dài segment JPEG** (`marker + uint16 length`) tới `SOS (0xFF 0xDA)`, sau đó đọc luồng entropy (bỏ qua byte-stuffing `0xFF 0x00` và RST `0xFF 0xD0..0xD7`) tới đúng `EOI (0xFF 0xD9)`.

### 2.4. File mẫu kiểm thử thực tế
- `samples/holocube-sample-240x240-20fps.mjpeg` (`70,793 B`, `20 frames`, header `HOLOCUBE|v=1|w=240|h=240|fps=20|frames=20|ms=1000`).

### 2.5. Thuật toán đọc & hiển thị hiện hành trên Firmware N4R2 (`src/Playback.cpp`)
1. **Inspect & Index (`O(1)`):** Khi mở clip MJPEG mới trên LittleFS `"media"`, `MediaFormat` đọc metadata trong 128 byte đầu (`fps ∈ [10, 40]`), sau đó `Playback::indexVideoFrames()` duyệt cấu trúc phân đoạn JPEG để dựng bảng `{offset, size}` trong `frames_` (tối đa mỗi frame `MaxJpegBytes = 128 KiB`, kiểm tra chặt `width == 240 && height == 240`, khớp `media.frames`).
2. **Core 0 Prefetch + PSRAM Ping-Pong:** Task `holo_prefetch` (Core 0, Prio 2) dùng `MediaReader::readAt()` (`7ff3a78+`) đọc trực tiếp từng span JPEG từ Flash vào một trong hai đệm PSRAM `jpeg_[0..1]` (`2 × 128 KiB`).
3. **Decode SIMD + Internal SRAM Ping-Pong DMA:** `JPEGDEC 1.8.5` (`ESP32S3_SIMD`) xuất `RGB565_BIG_ENDIAN` vào 2 dải DMA `240×16` trong Internal SRAM (`stripDma_[0..1]`), áp dụng bộ lọc bẫy xanh/đỏ vùng tối `(px & 0x9FFFU) == 0 || px == 0x0008U` → `#000000`, rồi đẩy qua `SPI2_HOST` (`40 MHz`) ra cửa sổ `240×240` tại **`offset_y = 0`** (`DefaultOffsetY = 0` trong `240×320` controller RAM của ST7789V).
4. **Wall-Clock Pacing & Fault Isolation:** Giữ nhịp bằng đồng hồ wall-clock (`esp_timer_get_time()`), bỏ qua frame trễ thay vì làm chậm video. Nếu giải mã lỗi `MaxConsecutiveDecodeFailures = 3` frame liên tiếp, `markVideoFailed()` dừng phát và tô đen màn hình.
