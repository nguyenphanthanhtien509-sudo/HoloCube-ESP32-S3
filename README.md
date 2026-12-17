# HoloCube ESP32-S3

A desktop Pepper’s Ghost display built around the ESP32-S3 and a 240 × 240 ST7789 panel. Prepare media in the browser, play it offline or run a real-time procedural aquarium. This repository includes firmware, a local web interface and printable enclosure files.

Thiết bị trình chiếu hologram Pepper's Ghost 240 × 240 trên **ESP32-S3 N4R2** (4 MiB Flash, 2 MiB PSRAM, LCD ST7789V 1.54" IPS), kèm giao diện web ngoại tuyến **HOLOCUBE Web OS** để tạo và quản lý media.

[Firmware](src/) · [Vỏ in 3D](hardware/enclosure/) · [Cảm ứng và LED](docs/STATUS_BUTTON.md) · [Quạt tản nhiệt](docs/FAN.md) · [Kiến trúc](docs/ARCHITECTURE.md)

![Thiết kế vỏ HoloCube cho màn hình 1,54 inch](hardware/enclosure/preview.png)

## Tính năng

- Phát ảnh và video MJPEG 240 × 240, 10–40 FPS, playlist.
- Holo Studio trên trình duyệt: chuyển ảnh, GIF, video sang định dạng của thiết bị.
- Live Aquarium: hồ cá neon sinh bằng thuật toán, không cần file media.
- Wi-Fi AP để cấu hình, tự chuyển sang offline khi không dùng.
- Dải cảm ứng N4R2 để chỉnh sáng, xem STATUS, bật hồ cá và Wi-Fi AP.
- LED RGB thử nghiệm trên N4R2 với ba hiệu ứng. Kiểm tra chân LED trên bo trước khi dùng. Cấu hình mặc định dùng GPIO48.
- Bảo vệ quá nhiệt và điều khiển quạt theo nhiệt độ trên N4R2.

## Kết nối N4R2

| Thiết bị | GPIO | Ghi chú |
|---|---|---|
| LCD ST7789 | SCLK 12, MOSI 11, CS 10, RST 9, DC 8, BL 7 | SPI 40 MHz |
| Ba điện cực đồng | 4, 5, 6 | Mỗi điện cực nối qua điện trở 510 Ω |
| Quạt tùy chọn | 3 | Qua MOSFET AO3400A, xem [sơ đồ đấu nối](docs/FAN.md) |
| LED WS2812 thử nghiệm | 48 | Một LED GRB, có thể đổi bằng `HOLOCUBE_RGB_PIN` |

## Cấu trúc thư mục

```text
src/          firmware (PlatformIO, Arduino + LovyanGFX + JPEGDEC)
web/          Web OS (index.html production, sim.html simulator)
partitions/   bảng phân vùng N4R2 và N16R8
tests/        kiểm thử chạy trên máy tính
tools/        đóng gói web, build bản phát hành, công cụ benchmark
docs/         tài liệu
hardware/     thiết kế OpenSCAD, STL, 3MF và ảnh xem trước
```

> **Wi-Fi** — Change the default AP password during first setup. The factory password is included in the firmware source.

## Build và nạp

Chạy từ thư mục gốc bằng PlatformIO để biên dịch firmware và đóng gói Web OS cho N4R2.

```sh
pio run -e esp32-s3-n4r2
pio run -e esp32-s3-n4r2 -t buildfs
```

Với N16R8, dùng môi trường `esp32-s3-n16r8`. Chọn đúng bo và cổng serial trước khi nạp từ PlatformIO.

1. **Build** và **Upload**: firmware.
2. **Build Filesystem Image** và **Upload Filesystem Image**: Web OS.

Không dùng **Erase Flash**: lệnh này xóa cả media và cấu hình. Đóng gói bản phát hành: [docs/RELEASE.md](docs/RELEASE.md).

## Kiểm thử

Firmware có hai cấu hình build N4R2 và N16R8. [Bộ kiểm thử trên máy](tests/README.md) mô phỏng thao tác chạm, phát media, mạng và bảo vệ nhiệt. Riêng điều khiển LED trên N4R2 đã qua kiểm thử logic cử chỉ. Cần xác nhận chân, màu, độ ổn định và ảnh hưởng tới FPS trên bo thực.

## Tài liệu

- [Hướng dẫn sử dụng](docs/USER_GUIDE.md)
- [Kiến trúc hệ thống](docs/ARCHITECTURE.md)
- [REST API](docs/API.md)
- [Định dạng media](docs/MEDIA_FORMAT.md)
- [Mạng Offline + AP](docs/NETWORK.md)
- [Nút STATUS](docs/STATUS_BUTTON.md)
- [Live Aquarium](docs/LIVE_AQUARIUM.md)
- [Phát hành và nạp](docs/RELEASE.md)
- [Kiểm thử](tests/README.md)
