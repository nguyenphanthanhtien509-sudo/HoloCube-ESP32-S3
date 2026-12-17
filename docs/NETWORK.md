# Mạng Offline + AP trên N4R2

Cấp nguồn hoặc nhấn EN đưa bo vào CONFIG. Nếu AP không có client trong 30 giây, firmware dừng HTTP rồi tắt radio và chuyển sang DISPLAY Offline. LCD và playback tiếp tục theo cài đặt hiện tại.

```mermaid
stateDiagram-v2
    [*] --> AP_STARTING: Cấp nguồn hoặc EN
    AP_STARTING --> AP_WAITING_CLIENT: AP và HTTP sẵn sàng
    AP_WAITING_CLIENT --> AP_ACTIVE: Có client
    AP_ACTIVE --> AP_WAITING_CLIENT: Client cuối rời
    AP_WAITING_CLIENT --> AP_SHUTDOWN: 30 giây không client
    AP_SHUTDOWN --> AP_ACTIVE: Client vào lại
    AP_SHUTDOWN --> AP_WAITING_CLIENT: Vừa có client rời
    AP_SHUTDOWN --> OFFLINE: HTTP đã dừng và radio tắt
    AP_ACTIVE --> AP_SHUTDOWN: Chạm rồi giữ lần hai
    AP_WAITING_CLIENT --> AP_SHUTDOWN: Chạm rồi giữ lần hai
    OFFLINE --> AP_STARTING: Chạm rồi giữ lần hai
    OFFLINE --> [*]: EN hoặc cấp nguồn lại
```

## Vòng đời AP và HTTP

- Trên N4R2, chạm một lần rồi nhấn giữ lần hai để bật hoặc tắt AP. Khi tắt thủ công, kể cả khi có client, firmware ngừng nhận HTTP mới và đợi yêu cầu đang xử lý hoàn tất trước khi dừng server và radio. Khi bật lại từ Offline, task mạng dùng cấu hình đã lưu và bắt đầu lại cửa sổ chờ client 30 giây. Cử chỉ không thay đổi cấu hình boot hay yêu cầu khởi động lại.

- `holo-net` trên Core 0 điều phối Wi-Fi và HTTP. Callback Wi-Fi báo thay đổi client và đánh thức task. Khi hết mốc 30 giây, task đóng nhận HTTP mới và chờ ít nhất 100 ms để xác nhận. AP tiếp tục hoạt động nếu có client trở lại.
- Web LittleFS mount một lần. HTTP đếm request đến hết xử lý, gồm upload và commit. Multipart giới hạn thời gian nhận body 60 giây. Firmware dừng HTTP bên ngoài mutex mạng và handler.
- DISPLAY dùng `WIFI_OFF`. Khi HTTP, radio và cửa sổ khôi phục khi boot đã kết thúc, task mạng chờ sự kiện. EN hoặc cấp nguồn lại mở AP. Playback chạy độc lập với mạng.
- Production dùng CONFIG và DISPLAY. Các bản ghi STA cũ trong NVS được giữ để tương thích dữ liệu đã lưu.

## Cấu hình và khôi phục truy cập

- IP mặc định `192.168.4.1`. Web gửi tên Wi-Fi, mật khẩu và IP theo [hợp đồng Offline + AP](API.md#5-offline--ap). Firmware dùng cùng địa chỉ đã xác nhận cho lần boot kế tiếp và màn hình STATUS. DHCP chạy trên cùng subnet và tránh IP của AP.
- Khi áp dụng cấu hình, AP khởi động lại sau khi request đang chạy đã kết thúc. Firmware lưu NVS sau khi AP mới hoạt động. Nếu khởi động hoặc lưu thất bại, firmware dùng lại cấu hình cũ.
- Nút **Khôi phục IP mặc định** chỉ đổi IP. Nhấn EN hai lần trong cửa sổ 4 giây lúc boot để khôi phục cấu hình AP khi mất quyền truy cập. Media và Playlist vẫn giữ nguyên.

## Kiểm thử

1. Theo dõi `NETMODE` và `lcd metrics` ngay từ boot. Kiểm tra AP mở đúng IP, còn hoạt động khi có client, và bắt đầu lại 30 giây sau khi client cuối rời.
2. Xác nhận `wifi_mode=0` khi Offline, HTTP ngừng phục vụ và LCD vẫn phát. Nhấn EN để kiểm tra AP mở lại và media vẫn được khôi phục.
3. Kiểm tra IP tùy chỉnh, DHCP, rollback và upload đang diễn ra. Host test có thể mô phỏng client, AP drain, NVS và Thermal Shutdown. RF, tải thực, kích thước heap và khả năng giữ FPS cần đo trên bo.
