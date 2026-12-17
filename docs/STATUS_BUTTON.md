# Dải cảm ứng STATUS trên N4R2

Ngắt nguồn và tháo nút cơ hoặc ngõ ra TTP223 khỏi GPIO5. Dán ba điện cực đồng độc lập sát mặt trong vỏ nhựa, cách ly với nhau, GND và nguồn. Đặt điện trở gần bo, giữ dây ngắn và tránh đường SPI LCD, PWM đèn nền. N16R8 không cấu hình dải cảm ứng.

## Hiệu chuẩn và nghiệm thu

- Để tay xa điện cực trong 3 giây sau khi cấp nguồn hoặc nhấn EN. `TouchStrip` lấy trung vị 16 mẫu hợp lệ riêng cho từng chân, cách nhau tối thiểu 10 ms theo vòng lặp playback. Nếu chạm khi khởi động và nút kém nhạy, nhả tay rồi nhấn EN để đo lại.
- Ngưỡng thử trong `src/TouchStrip.cpp` là tăng 1,5% so với nền để bắt đầu chạm, giảm dưới 0,75% trong 40 ms để nhả. Khi rảnh, mỗi mẫu hợp lệ dưới ngưỡng nhả điều chỉnh mức nền theo 1/128 độ lệch, giới hạn độ lệch âm dùng để cập nhật ở −0,75%. Khi chạm, cả ba mức nền được giữ cố định. Khi tính vị trí, chỉ phần tín hiệu vượt 55% mức tăng mạnh nhất có trọng số để giảm ảnh hưởng của điện cực kế bên.
- Nghiệm thu trên bo thật với vỏ đã lắp (NOT TESTED). Kiểm tra lúc AP bật và Offline, khi phát MJPEG và khi LCD tắt thủ công. Xác nhận không tự mở khi để yên, giữ lâu không tự đóng, nhả tay khôi phục đúng hình và trạng thái LCD. Đo mức nền và mức chạm trên vỏ thực tế trước khi chốt ngưỡng.

## Đo tín hiệu qua vỏ

Trên N4R2, chọn `esp32-s3-n4r2-touch-diag` trong PlatformIO, xác nhận đúng bo và cổng USB, dùng **Upload and Monitor** ở 115200 baud. Bản này giữ ngưỡng và hành vi cử chỉ hiện tại, kể cả thay đổi độ sáng, Aquarium và AP. Log `TOUCH` chỉ có trong bản chẩn đoán.

1. Để tay xa điện cực 3 giây sau khi boot, sau đó ghi 3 giây tín hiệu nền.
2. Qua vỏ, đặt nhẹ và giữ yên 2 giây lần lượt ở trái, giữa, phải. Nhả hẳn 2 giây giữa các lần. Thử lại ở giữa để kiểm tra độ lặp lại.
3. Đối chiếu với một lần vuốt. Nếu tín hiệu nền dao động, lặp lại cùng bài đo lúc AP đã Offline và giữ nguyên nội dung trên màn hình.

Mỗi dòng ghi thời gian (ms), trạng thái và `G4/G5/G6` theo dạng `số đọc thô/độ lệch % so với nền`. Log mỗi 200 ms và khi đổi trạng thái, không ghi mọi mẫu. Khi giữ, dự kiến `IDLE → TRACK → STATUS → IDLE`. Nếu luôn `IDLE`, so mức tăng khi chạm với 1,5%. Nếu `TRACK` liên tục mất, kiểm tra các lần tín hiệu xuống dưới 0,75%. Nếu thấy `SLIDE` khi giữ, kiểm tra sự thay đổi tương đối giữa các điện cực.

Log vỏ 2 mm ngày 15/12/2026 có 273 mẫu đầy đủ. Bản cũ dùng ngưỡng 8% và 4% giữ trạng thái `IDLE` suốt ba lần chạm qua vỏ. Đỉnh tăng ghi nhận của GPIO4, GPIO5, GPIO6 lần lượt là 3,57%, 2,41%, 1,97%. Phát lại số đọc thô trên host với mức nền khởi tạo theo dòng đầu và ngưỡng mới nhận ba lần mở và đóng STATUS. Log thưa không thể hiện mọi mẫu giữa hai dòng. Cần thử lại trên bo thật trước khi nghiệm thu.

## Quy ước thao tác cho dải cảm ứng 3 điện cực

Nhánh `feature/status-touch-gpio5` nhận các thao tác chạm trên toàn dải. Giao diện STATUS giữ nguyên.

Nhìn từ phía người dùng, bố trí từ trái sang phải là GPIO4, GPIO5, GPIO6. Dải thử nghiệm dài 20 mm gồm ba miếng đồng 6 × 15 mm, cách nhau 1 mm, mỗi miếng nối qua một điện trở 510 Ω riêng. GPIO3 dùng cho quạt tùy chọn.

| Thao tác | Chức năng |
|---|---|
| Chạm một lần | Đổi hiệu ứng trong chế độ LED. Bỏ qua khi LED tắt. |
| Chạm ba lần | Vào chế độ LED hoặc tắt LED để trở về chỉnh sáng LCD. |
| Chạm hai lần | Bật hoặc tắt Aquarium. |
| Giữ yên 250 ms | Hiện STATUS trong suốt thời gian giữ. |
| Thả tay sau khi giữ | Ẩn STATUS. |
| Chạm một lần, nhả rồi nhấn giữ | Bật hoặc tắt Wi-Fi AP một lần. Khi bật thành công và HTTP sẵn sàng, LCD đang bật hiện **AP ON** trong 2 giây. |
| Vuốt về GPIO6 | Tăng từ độ sáng hiện tại, mỗi bước 1 điểm phần trăm. |
| Vuốt về GPIO4 | Giảm từ độ sáng hiện tại, mỗi bước 1 điểm phần trăm. |
| Chạm dải cảm ứng nhưng không vuốt | Không thay đổi độ sáng. |
| Thả tay sau khi vuốt | Giữ nguyên mức sáng vừa chỉnh. |

Firmware xác nhận tiếp xúc sau 30 ms. Chạm nhanh và nhả, bắt đầu lần kế tiếp trong vòng 250 ms sau khi nhả (`TapWindowMs` trong `TouchStrip.cpp`). Chạm đơn và kép chờ hết cửa sổ này để loại trừ chạm ba. Giữ lần hai 400 ms để đổi trạng thái AP.

### LED RGB trên N4R2

Nhánh `feature/led-touch-effects` giả định một LED WS2812 thứ tự GRB ở GPIO48 theo cấu hình board. Xác nhận chân trên bo thực trước khi dùng. Có thể đặt `HOLOCUBE_RGB_PIN` khi biên dịch nếu khác. Chỉ khởi tạo RMT lần đầu chạm ba. LED bắt đầu ở 40%, lần lượt có hiệu ứng xanh biển nhịp thở, đổi màu xanh ngọc sang tím và hổ phách nhịp thở. Mức 100% tương ứng tối đa 64/255 mỗi kênh.

Trong chế độ LED, vuốt về GPIO6 tăng 10 điểm phần trăm, về GPIO4 giảm 10 điểm, mỗi lần vuốt chỉ tính một bước. LCD giữ nguyên. Chạm ba lần để thoát kể cả khi đã giảm LED về 0%. Hiệu ứng và độ sáng LED chỉ lưu trong RAM. Chạm kép, giữ STATUS và chạm rồi giữ để đổi AP vẫn dùng được. Không có điều khiển LED trên web.

Nếu vị trí lệch dưới 8% dải so với điểm bắt đầu thì firmware nhận giữ STATUS sau 250 ms. Nếu lệch từ 8% đến dưới 15%, firmware chờ đến mốc 650 ms để phân biệt với vuốt chậm. Đây là thời gian nhận cử chỉ. Thời gian vẽ còn phụ thuộc vào DMA, prefetch và trạng thái LCD. Khi LCD đang ngủ, driver chờ thêm 130 ms sau lệnh đánh thức.

Trong 50 ms đầu, firmware cho phép điểm tiếp xúc ổn định. Sau đó, cần hai mẫu liên tiếp lệch cùng phía ít nhất 15% dải so với điểm bắt đầu để nhận vuốt. Chuyển động được ưu tiên khi vừa đến mốc mở STATUS. Khi đã nhận vuốt, firmware chờ mất tiếp xúc liên tục 150 ms mới kết thúc. Nếu chạm lại sau khoảng trống 40–150 ms, vị trí mới làm mốc tiếp tục vuốt.

Độ sáng thay đổi theo quãng vuốt, mỗi 5 đơn vị vị trí trên thang 0–100 tương ứng 1 điểm phần trăm. Mỗi mẫu điều chỉnh tối đa 2 điểm. Vuốt hết dải thay đổi 20 điểm, nên 5 lượt đầy đủ đi từ 0% đến 100%. Từ 42%, vuốt từ GPIO4 đến GPIO5 có thể tăng đến khoảng 52%. Nhấc tay ít nhất 150 ms giữa hai lượt. Vuốt nhanh và nhấc tay ngay có thể cho ít bước hơn. Cài đặt được ghi gộp sau khi kết thúc vuốt khoảng 1,5 giây.

Khi LCD đang bật, phần trăm độ sáng và thanh mức hiện ở giữa mép dưới trong lúc vuốt và ẩn khoảng 0,8 giây sau khi nhả. Ở mức 0–4%, đèn nền tạm ở 5% để đọc số, rồi trở về mức đã chọn. Vuốt khi LCD tắt thủ công không đánh thức màn hình. Kiểm tra hướng vuốt và chiều chữ qua lăng kính khi nghiệm thu.

## Hành vi hiện tại của STATUS

- Chạm giữ để đọc nhiệt độ thô một chữ số thập phân, trạng thái nhiệt, FPS gần nhất, SRAM/PSRAM/Media trống, IP của AP và uptime. Khi chưa có mẫu hợp lệ, STATUS hiển thị `NO SAMPLE`. Nếu chưa có số đo FPS, ô FPS hiển thị `--`.
- Task playback hiện có hoàn tất giao dịch LCD và lượt prefetch đã gửi rồi nhường LCD. Trong khi giữ, nó giữ nguyên đồng hồ playback và không gửi lượt prefetch mới. Khi nhả, nó khôi phục hướng, vẽ lại khung tại vị trí cũ và đồng bộ lại deadline. Lệnh playback hợp lệ từ Web trong thời gian giữ vẫn có hiệu lực khi nhả.
- Khi người dùng đã tắt LCD, driver bật panel tạm thời, chờ khoảng ổn định ST7789 bằng deadline và bật đèn nền sau khi vẽ. Điều khiển LCD thủ công vẫn giữ trạng thái OFF sau khi nhả. Độ sáng STATUS dùng giá trị hiện có, với 40% tạm thời nếu giá trị đó là 0%.
- Giao diện nền đen dùng font LovyanGFX sẵn có và lật dọc trong lúc STATUS sở hữu LCD. Rotation gốc trở lại khi nhả. Vòng nhiệt và phần màu dùng cùng tâm, bán kính và độ dày. Cả hai đầu được bo, màu và nền được phối cùng lúc để làm mịn mép trên ST7789. Bộ đệm một hàng gửi các đoạn pixel thay đổi qua LovyanGFX. Phần số dùng chữ số cùng độ rộng và dấu thập phân có vị trí cố định. Mẫu nhiệt vẫn cập nhật khoảng 1 Hz. Thermal Shutdown ưu tiên ngay cả trong lúc giữ nút.
- STATUS dùng mẫu nhiệt của monitor hiện có. Media Free dùng số dung lượng thật tại lần đo LittleFS gần nhất từ boot, HTTP status/storage hoặc kiểm tra upload. Trong một upload đang chạy, mức hiển thị có thể trễ đến lần đo tiếp theo. Cách này tránh quét Flash và tranh lock ổ đĩa từ task LCD.
- Ô `IP` hiển thị địa chỉ IPv4 của AP dùng cho lần khởi động kế tiếp, kể cả khi radio đã tắt. Khi thay đổi IP trong Web OS đã áp dụng và lưu thành công, STATUS cập nhật ở lượt đo sẵn có khoảng một giây sau đó. Tối đa 15 ký tự. Trong lúc nạp cấu hình lúc boot, ô hiện `--`.
