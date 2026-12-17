# HOLOCUBE — Quy tắc phát triển & Kiến trúc N4R2

## Phạm vi và nguồn đối chiếu

- Antigravity phụ trách frontend (`web/`). Agent firmware phụ trách ESP32-S3, PlatformIO, driver LCD, mạng, lưu trữ và phát media (`src/`). Giữ giao diện Dashboard hợp nhất Display Settings, không thêm Hardware Profile Switcher và giữ nguyên Media/Playlist hiện tại.
- Đọc chỉ dẫn mới nhất của người dùng và các tài liệu chuẩn trên `main` trước khi sửa: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/API.md](docs/API.md), [docs/MEDIA_FORMAT.md](docs/MEDIA_FORMAT.md), `platformio.ini`, `src/*` và `web/*`. Xem thêm [docs/NETWORK.md](docs/NETWORK.md).
- Dùng [docs/API.md](docs/API.md) là nguồn chuẩn cho hợp đồng REST và [docs/MEDIA_FORMAT.md](docs/MEDIA_FORMAT.md) cho định dạng `.mjpeg`/`.png`. Báo rõ nếu có khác biệt giữa `main`, `main` WIP và nhánh Codex; không tự ý hợp nhất nhánh hay sửa ngoài phạm vi được giao.

## Phần cứng (Chuẩn tài nguyên ESP32-S3 N4R2)

- Duy trì một codebase Arduino/PlatformIO, hai môi trường `esp32-s3-n4r2` (`4 MiB QIO Flash`, `2 MiB QSPI PSRAM`, `partitions/n4r2.csv`) và `esp32-s3-n16r8` (`16 MiB Flash`, `8 MiB OPI PSRAM`). Mọi phân tích kiến trúc và ngân sách bộ nhớ lấy **ESP32-S3 N4R2** làm chuẩn.
- LCD ST7789V 1.54 inch IPS: controller RAM `240×320`, vùng hiển thị `240×240`, `DefaultOffsetY = 0`, `invert = true`, `rgb_order = false`, `RGB565_BIG_ENDIAN`. Pinout đã chốt: **`BL = GPIO7`** (PWM `12 kHz`), **`DC = GPIO8`**, **`RST = GPIO9`**, **`CS = GPIO10`**, **`MOSI = GPIO11`**, **`SCLK = GPIO12`**, `MISO = -1`.
- Pin đã chốt: BL GPIO7, DC GPIO8, RST GPIO9, CS GPIO10, MOSI GPIO11, SCLK GPIO12. GPIO5 là nút STATUS thường mở xuống GND trên N4R2. GPIO4 dự phòng. Giữ GPIO1, 2, 3 và 6 cho kế hoạch microSD, rà lại sơ đồ chân microSD để tránh GPIO5. [Đấu nối và nghiệm thu STATUS](docs/STATUS_BUTTON.md)
- Bus & Pipeline Playback hiện hành: `SPI2_HOST` Mode 0, **`40 MHz` write / `4 MHz` read**, **`JPEGDEC 1.8.5` (`ESP32S3_SIMD`)** + **2× dải DMA `240×16` trong Internal SRAM** (`15,360 B`) + **Frame Index `O(1)`** + **Core 0 Prefetch (`holo_prefetch`, `2×128 KiB PSRAM`)** + wall-clock pacing **`10..40 FPS`** (`eco=15`, `balanced=20`, `performance=25`, `smooth=35`, `turbo=40`). Giữ `4 MHz` như mốc fallback an toàn khi chẩn đoán tín hiệu vật lý.

## Quy tắc chạy thiết bị & vòng đời hệ thống

- Trình duyệt xử lý crop, chỉnh sửa, nén ảnh/GIF/video và preview. ESP32 phục vụ Web OS tĩnh, nhận theo luồng, xác thực, lưu, giải mã và hiển thị. Production dùng REST cùng origin. Mock API và IndexedDB chỉ dùng trong trình mô phỏng.
- Production mở CONFIG AP khi cấp nguồn hoặc nhấn EN, mặc định `192.168.4.1` hoặc IP AP đã lưu. AP duy trì khi có client. Sau 30 giây không client và khi HTTP đã drain, thiết bị dừng server, tắt radio và chuyển DISPLAY Offline. EN mở lại AP. Playback độc lập với mạng. Cấu hình STA cũ có thể còn trong NVS để phục hồi về sau. [Mô hình mạng](docs/NETWORK.md)
- Trên N4R2, giữ hai trạng thái NORMAL và THERMAL_SHUTDOWN. Ngưỡng N4R2 85°C raw do người dùng chọn, lấy mẫu một lần/giây và kiểm tra trước khi bật LCD/mạng. Cấu hình tại [src/ThermalPolicy.h](src/ThermalPolicy.h). Khi đã kích hoạt, giữ GPIO7 LOW bằng RTC hold, chặn công việc mới và vào Deep Sleep với cửa sổ drain hữu hạn. Không thêm throttling, tự thức dậy, bỏ qua bảo vệ qua API hoặc lệnh giả lập vào production. Giữ watchdog. Thử lượt vật lý bằng build diagnostic khi bo ở nhiệt độ an toàn.
- ESP32 là nguồn trạng thái thật cho bật/tắt LCD thủ công, phát media và playlist. Phân biệt lỗi REST hợp lệ có mã HTTP với mất kết nối.
- NVS lưu cấu hình nhỏ. Media, thumbnail và catalog lưu trong phân vùng dành cho media. Giới hạn upload đọc từ phân vùng được mount, trừ chỗ đã dùng và phần dự phòng. Dùng file tạm và giữ bản đang dùng tới khi hoàn tất kiểm tra và commit. Sao lưu trước khi đổi bảng phân vùng đang có dữ liệu; không ghi mật khẩu vào log hoặc trả mật khẩu trong API.
- Giữ ảnh nguồn đã xuất 240 × 240 và MJPEG thô gồm các frame JPEG độc lập. Đọc metadata COM `HOLOCUBE|v=1|w=240|h=240|fps=...|frames=...|ms=...` trong 128 byte đầu. Mặc định 20 FPS nếu không có metadata HOLOCUBE theo đặc tả. Giải mã theo từng frame, bỏ frame trễ theo thời gian phát. Trả `actualFps: null` khi chưa có số đo.

## Nghiệm thu & trung thực kỹ thuật

- Tách rõ 3 trạng thái: *(1) Đã viết trong mã nguồn (chỉ rõ nhánh/commit)*, *(2) Đã build/host-test*, *(3) Đã đo & nghiệm thu trên bo N4R2 thật*. Không trộn số liệu `bench_jpegdec` (Wi-Fi OFF) với `actualFps` production (Wi-Fi AP ON); ghi rõ `NOT TESTED` / `UNIMPLEMENTED` cho mọi phần chưa làm.
- Với điều tra `TASK_WDT` (`reset=6`), dùng build opt-in `esp32-s3-n4r2-wdt-trace` + USB–UART 3.3 V đọc `GPIO43 (TX0)` với đúng file `.elf` trước khi sửa đoán.
- Ưu tiên ổn định 24/7, nhiệt và heap thấp nhất, khả năng phục hồi sau lỗi Wi-Fi, thiếu dung lượng và mất điện. Tận dụng module có sẵn, dùng lại bộ đệm và hạn chế ghi Flash. Tách Web OS và media khi đóng gói để cập nhật web giữ được dữ liệu thư viện.
- Khi có thay đổi firmware, build hai môi trường và báo riêng kết quả build, mô phỏng/đối chiếu API, nạp, kiểm thử panel và kiểm thử hành vi trên từng bo thật. Xác nhận bo và cổng serial trước khi nạp. Một build thành công không xác nhận hoạt động phần cứng.
- Khi được yêu cầu nạp firmware và LittleFS N4R2, dùng bộ phát hành chung từ một commit sạch trên `main`. Build bằng `tools/build-n4r2-release.ps1`, đối chiếu cả hai ảnh với manifest và nạp cùng lượt sau khi sao lưu. [Quy trình phát hành](docs/RELEASE.md)
- Sau mỗi giai đoạn, ghi kết quả, những gì chưa đo, lỗi còn mở và tiêu chí chuyển bước. Chỉ tiếp tục thay đổi sau khi giai đoạn hiện tại ổn định và phạm vi tiếp theo được giao.
