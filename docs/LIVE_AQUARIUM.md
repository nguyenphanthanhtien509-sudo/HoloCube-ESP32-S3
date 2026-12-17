# Live Aquarium — hồ cá neon sinh bằng thuật toán (N4R2)

## Sử dụng

- Dashboard → **Bật Live Aquarium** / **Tắt Aquarium**, hoặc `POST /api/display/aquarium {"enabled": true}` ([API.md](API.md)).
- Chạy offline, không đọc file media. Media/playlist đang chọn được giữ lại và phát lại khi tắt.
- Pause/Play, FPS (mặc định 20, 10–40) và độ sáng dùng điều khiển sẵn có.
- Bật rồi khởi động lại thì Aquarium tự chạy lại (NVS `active_pb` mode 3, chỉ ghi khi bật/tắt).
- LCD không hiển thị chữ hay UI khi chạy Aquarium.

Cá heo viền hồng lộn một vòng từ giây 2 đến giây 8 mỗi chu kỳ 24 giây. Cá kiếm vụt ngang trong 1,5 giây, lần đầu ở giây 10. Bốn cá lớn và vừa lần lượt xuống mổ san hô ba nhịp, bắt đầu với cá xanh. Chúng chọn cụm san hô xa rùa vào giữa lượt ăn. Ba con cua bò ngang nền cát. Hồ còn có đàn 4 cá nhỏ, 2 sứa, 1 rùa, 14 bong bóng, 6 cụm rong, san hô, 110 hạt cát và mặt nước gợn.

## Kiến trúc

```text
Scene clock (Playback::tick) → Aquarium::update(t) → danh sách nét vẽ
  → với mỗi strip 240×16: Aquarium::render → DMA A ⇄ B → ST7789
```

| Khái niệm | Cách áp dụng |
|---|---|
| Procedural animation | Vị trí là hàm của thời gian, ví dụ `x = x0 + ax·sin(pha)`. Không cộng dồn nên không trôi sai số; cùng `t` cho đúng cùng khung hình. |
| Thời gian chạy lâu | `t` là số nguyên 64 bit. Pha tính từ `t % chu_kỳ` rồi mới đổi sang `float`, nên độ chính xác không giảm sau nhiều ngày. |
| Geometry một lần, vẽ nhiều strip | `update()` dựng nét một lần mỗi frame; `render()` bỏ qua nét không chạm strip (bounding box theo hàng). |
| Strip rendering | Màn 240×240 chia 15 strip 240×16 (7.680 B). Không cần framebuffer 115.200 B. |
| Ping-pong + đồng bộ DMA | CPU vẽ buffer B trong lúc DMA gửi buffer A. `waitDMA()` trước mỗi lần đẩy mới, nên buffer sắp vẽ đã gửi xong. Cuối frame chờ DMA rồi mới `endWrite()`. |
| Frame scheduling | Mốc `nextDrawUs_` cộng đúng một chu kỳ; trễ trọn chu kỳ thì tính là dropped frame và giữ nguyên pha. Vẽ lại toàn màn (bật, thoát STATUS, bật LCD) đặt lại pha. |
| Resource ownership | Mọi lần vẽ nằm dưới `Playback::mutex`. STATUS, tắt LCD, thermal chỉ chen vào giữa hai frame, khi không còn DMA đang chạy. Bật Aquarium thì đóng reader video và dừng prefetch; không giải mã JPEG song song. |
| Memory management | 11.360 B cho danh sách nét, cấp phát khi bật (SRAM nội, dự phòng PSRAM), giải phóng khi tắt. Dùng lại 2 buffer DMA sẵn có. |
| Hướng lăng kính | Lật tọa độ `y' = 239 − y` khi tạo nét, giống media đã xuất. Không đổi MADCTL, không copy lật framebuffer. |
| Nét neon | Đường dày có khử răng cưa theo trục phụ, một viền mờ cho thân chính, trộn lấy max từng kênh (thứ tự vẽ không ảnh hưởng). Giữ bộ lọc bẫy màu RGB565 của đường JPEG. |

Mã: [src/Aquarium.cpp](../src/Aquarium.cpp), `Playback::animate()` trong [src/Playback.cpp](../src/Playback.cpp).

## Tài nguyên

| Hạng mục | Giá trị | Cách có số |
|---|---|---|
| Firmware N4R2 | 1.077.600 B tổng | Đo `firmware.bin` bản có cá kiếm và cua trên nhánh `feature/status-touch-gpio5` |
| Bộ nhớ media | 0 | Không có asset |
| Bộ nhớ dành cho nét vẽ khi bật | 11.360 B | (240 nét tĩnh + 896 nét động) × 10 B. Chưa đo heap thực trên bo. |
| Buffer DMA thêm / framebuffer | 0 / không có | Theo mã |
| Số nét | 223 tĩnh, tối đa 879/896 động trong mẫu thử | Đo trên máy tính, 20.000 khung cách nhau 173 ms, 0 lần tràn |
| SPI ở 20 FPS | ~2,30 MB/s; truyền một frame ≥ 23,04 ms; trần ~43 FPS | Tính toán, SPI vẫn 40 MHz |

## Hạn chế

- `waitDMA()` chờ bận như đường video; mỗi frame giữ mutex ít nhất bằng thời gian truyền SPI, nên request REST có thể phải chờ gần một frame.
- Các con vật có thể chồng nét khi đi ngang nhau.
- Ghi Flash (tải media lên) có thể làm Aquarium khựng; chưa đo.
- Dashboard mô phỏng bằng Canvas. Vị trí, thời điểm chuyển động và sắc độ có thể khác LCD. FPS và hình ảnh qua lăng kính của bản này cần nghiệm thu trên bo thật.
- Nếu LittleFS media hỏng lúc khởi động, Aquarium vẫn chạy nhưng tắt nó sẽ không còn lựa chọn cũ.
- Để sau: Boids, glow nhiều lớp, playlist chứa Aquarium, theme, Clock/Starfield.
