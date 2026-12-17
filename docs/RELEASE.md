# Phát hành HOLOCUBE N4R2

Bộ firmware và Web OS chung được đóng gói từ `main`.

## Đóng gói

Tích hợp thay đổi và chạy kiểm thử trên `main` trước. Từ worktree sạch của commit cần nạp, chạy:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/build-n4r2-release.ps1
```

Tool build app và Web LittleFS cùng môi trường `esp32-s3-n4r2` và ghi `manifest.json` với commit, kích thước và SHA-256. Thư mục mặc định là `.pio/releases/`. Mỗi lần build tạo một bộ riêng. `firmware.elf` dùng để giải mã backtrace và `partitions.bin` dùng để đối chiếu bảng phân vùng.

## Nạp trọn bộ khi được yêu cầu

1. Xác nhận COM, đúng ESP32-S3 N4R2 4 MiB Flash và 2 MiB PSRAM. Đối chiếu bảng phân vùng đang chạy với `partitions.bin` trong cùng bộ.
2. Sao lưu app và Web LittleFS đang có. Dùng `manifest.json` để kiểm tra nguồn commit, SHA-256 và kích thước của cả cặp trước khi ghi.
3. Dùng `esptool write_flash` trong cùng lượt cho `firmware.bin` tại `0x10000` và `littlefs.bin` tại `0x3C0000`. Các mục có `flashOffset: null` trong manifest chỉ dùng để đối chiếu hoặc chẩn đoán. Giữ Media, NVS, bootloader và bảng phân vùng trên bo.
4. Đọc đối chiếu cả hai ảnh sau ghi. Kiểm tra boot, LCD, AP và Web OS, rồi dùng GPIO5 mở STATUS và thử clip hoặc playlist qua một lần nhấn EN.

## Dữ liệu phát lại qua reset

Bản chung dùng khóa `active_pb` để nhớ media hoặc mục Playlist đã chọn. Nếu chưa có bản ghi `active_pb` hợp lệ, nó đọc khóa `lastMedia` từ bản STATUS cũ. Khi cả hai khóa tồn tại, `active_pb` hợp lệ được ưu tiên, kể cả lựa chọn hình mặc định. Firmware kiểm tra mục trong Media Library và file tương ứng trước khi phát. Lượt chuyển mục tự động trong playlist không ghi thêm NVS.
