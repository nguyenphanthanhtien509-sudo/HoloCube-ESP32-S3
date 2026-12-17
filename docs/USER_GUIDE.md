# Hướng dẫn sử dụng HOLOCUBE Web OS (Phiên bản ESP32-S3 N4R2)

Tài liệu hướng dẫn sử dụng chi tiết dành cho người dùng cuối của thiết bị **HOLOCUBE** (phiên bản phần cứng **ESP32-S3 N4R2** kết hợp màn hình IPS **240 × 240** và lăng kính hologram **Pepper's Ghost**). Hướng dẫn được viết rõ ràng, không yêu cầu kiến thức lập trình hay điện tử.

---

## Mục lục

- [1. Giới thiệu sản phẩm](#1-giới-thiệu-sản-phẩm)
- [2. Hướng dẫn cấp nguồn & bố trí tản nhiệt](#2-hướng-dẫn-cấp-nguồn--bố-trí-tản-nhiệt)
- [3. Hướng dẫn khởi động tự động](#3-hướng-dẫn-khởi-động-tự-động)
  - [Điều khiển bằng dải cảm ứng](#điều-khiển-bằng-dải-cảm-ứng)
- [4. Đổi tên Wi-Fi, mật khẩu và IP](#4-đổi-tên-wi-fi-mật-khẩu-và-ip)
- [5. Hướng dẫn sử dụng giao diện Web OS](#5-hướng-dẫn-sử-dụng-giao-diện-web-os)
- [6. Hướng dẫn Holo Studio từng bước](#6-hướng-dẫn-holo-studio-từng-bước)
- [7. Cách tạo hologram đẹp & cấu hình đề xuất](#7-cách-tạo-hologram-đẹp--cấu-hình-đề-xuất)
- [8. Quản lý Media (Thư viện nội dung)](#8-quản-lý-media-thư-viện-nội-dung)
- [9. Quản lý Playlist (Danh sách phát)](#9-quản-lý-playlist-danh-sách-phát)
- [10. Điều chỉnh màn hình & trưng bày liên tục](#10-điều-chỉnh-màn-hình--trưng-bày-liên-tục)
- [11. Bảo vệ quá nhiệt](#11-bảo-vệ-quá-nhiệt)
- [12. Hướng dẫn đọc Dashboard](#12-hướng-dẫn-đọc-dashboard)
- [13. Khắc phục sự cố thường gặp](#13-khắc-phục-sự-cố-thường-gặp)
- [14. Những điều không nên làm](#14-những-điều-không-nên-làm)
- [15. Hướng dẫn sử dụng nhanh (Quick Start)](#15-hướng-dẫn-sử-dụng-nhanh-quick-start)
- [16. Câu hỏi thường gặp — FAQ](#16-câu-hỏi-thường-gặp--faq)

---

## 1. Giới thiệu sản phẩm

### HOLOCUBE là gì?
**HOLOCUBE** là thiết bị trình chiếu hologram mini dạng khối lập phương, sử dụng màn hình vuông độ phân giải **240 × 240 pixel** tích hợp bộ điều khiển **HOLOCUBE Web OS** chạy trực tiếp trên bo mạch ESP32-S3 N4R2. Bạn chỉ cần mở trình duyệt trên điện thoại hoặc máy tính (không cần cài app hay kết nối Internet) để cắt ghép ảnh/video, tải nội dung lên thiết bị và điều khiển trình chiếu.

### Công nghệ hologram Pepper's Ghost
HOLOCUBE sử dụng tấm kính/nhựa phản chiếu đặt nghiêng **45°** phía trên màn hình IPS. Hình ảnh phát sáng trên màn hình được phản xạ vào lăng kính, khiến phần **nền đen tuyệt đối (`#000000`) trở nên trong suốt**, chỉ giữ lại vật thể nổi lơ lửng trong không gian bên trong khối.

### Các chức năng chính
- Chuyển đổi ảnh tĩnh, ảnh động GIF và video (MP4, WebM, MOV) thành định dạng `240 × 240` tối ưu cho hologram ngay trên trình duyệt (**Holo Studio**).
- Lưu trữ nội dung ngay trong bộ nhớ trong của thiết bị (**Media Library** — phân vùng Media ~2,2 MB usable).
- Tự động luân chuyển nhiều nội dung qua danh sách phát (**Playlist**).
- Điều chỉnh độ sáng màn hình, bật hoặc tắt màn hình, kiểm tra màu/căn tâm lăng kính (**LCD Test**).
- Dùng [dải cảm ứng trên vỏ](#điều-khiển-bằng-dải-cảm-ứng) để xem STATUS, chỉnh độ sáng, bật/tắt hồ cá và Wi-Fi ngay cả khi không có điện thoại.
- Hoạt động **hoàn toàn độc lập** sau khi cài đặt: điện thoại/máy tính có thể ngắt kết nối hoặc tắt đi mà HOLOCUBE vẫn tiếp tục phát mượt mà.

### Định dạng hình ảnh và video được hỗ trợ
- **Đầu vào tại Holo Studio (trên trình duyệt):**
  - Ảnh tĩnh: PNG, JPEG/JPG, WebP và các định dạng ảnh phổ biến trình duyệt đọc được.
  - Ảnh động: **GIF** (`GIF87a` / `GIF89a`, hỗ trợ giữ nền trong suốt chuyển sang nền đen).
  - Video: **MP4, WebM, MOV** (cắt đoạn tối đa **5 giây**).
- **Đầu ra lưu trên thiết bị HOLOCUBE:**
  - Ảnh tĩnh **PNG** hoặc **JPEG** kích thước `240 × 240`.
  - Video / GIF đã chuyển đổi sang **MJPEG (`video/x-motion-jpeg`)** `240 × 240`, tốc độ từ **10 đến 40 FPS** (tối đa 5,0 giây/clip).

---

## 2. Hướng dẫn cấp nguồn & bố trí tản nhiệt

### Yêu cầu nguồn điện & cách cấp nguồn
- **Qua cổng USB-C (khuyên dùng):** Dùng cáp USB-C truyền dữ liệu/nguồn tốt nối vào củ sạc USB tiêu chuẩn **5V** (khuyên dùng **5V – 1A đến 2A**, ổn định, không sụt áp) hoặc cổng USB máy tính.
- **Qua chân nguồn 5V ngoài (nếu phiên bản hộp/bo hỗ trợ đầu nối rời):** Chỉ cấp nguồn DC ổn áp đúng **5V** vào chân **5V (`VBUS`)** và cực âm vào **GND**. Nếu cấp nguồn 5V ngoài, **tuyệt đối không cắm đồng thời cáp USB-C** trừ khi bạn chắc chắn mạch nguồn của bo đã có diode chống dòng ngược.

### Vị trí và công dụng nút EN / RESET
- Trên bo mạch **ESP32-S3 SuperMini** bên trong (hoặc lỗ bấm nhỏ trên vỏ nếu có thiết kế lỗ truy cập) có nút nhấn **EN** (còn gọi là **RESET**).
- Nhấn **EN** một lần rồi thả để khởi động lại thiết bị và mở Wi-Fi theo tên đã lưu. Nếu chỉ cần mở lại Wi-Fi khi máy đang Offline, hãy **chạm nhanh một lần rồi chạm giữ lần hai** trên dải cảm ứng để nội dung tiếp tục phát.
- *Lưu ý:* Nhấn nút **EN** không làm mất media, playlist hay cài đặt Wi-Fi đã lưu, **nhưng** tuyệt đối không bấm khi đang upload file.

### Bố trí thiết bị và bảo đảm thoát nhiệt
- Khi bật Wi-Fi, chip ESP32-S3 ấm lên nhanh hơn (thường `58–68°C`, có thể cao hơn nếu phòng nóng và kín gió); khi thiết bị tự chuyển sang chế độ **DISPLAY (Offline)** tắt Wi-Fi, nhiệt độ giảm xuống mát hơn đáng kể (quanh `40–50°C`).
- Đặt HOLOCUBE trên mặt bàn thoáng, không bịt kín các khe thông gió quanh phần đế chứa bo mạch, tránh ánh nắng chiếu trực tiếp hoặc đặt cạnh nguồn tỏa nhiệt mạnh (bộ sạc công suất cao, router, tivi).

---

## 3. Hướng dẫn khởi động tự động

Khi cấp nguồn hoặc nhấn **EN**, hãy để tay cách xa dải cảm ứng trong **3 giây đầu** để máy tự hiệu chuẩn. HOLOCUBE mở mạng Wi-Fi riêng (AP) và phát nội dung đã lưu. Wi-Fi duy trì khi còn thiết bị kết nối. Sau 30 giây không có thiết bị kết nối, máy chờ các yêu cầu đang xử lý hoàn tất, tắt Wi-Fi và tiếp tục phát ở chế độ **DISPLAY (Offline)**.

### Điều khiển bằng dải cảm ứng

Trên bản N4R2 có dải cảm ứng, đặt nhẹ đầu ngón tay lên vùng giữa mặt trước, bên dưới lăng kính. Bạn có thể thao tác qua lớp nhựa mà không cần ấn mạnh.

| Muốn làm gì? | Thao tác |
|---|---|
| Xem **STATUS** | Chạm và giữ yên khoảng **0,25 giây**. Giữ tay để đọc, nhả tay để trở lại nội dung đang phát. |
| Bật hoặc tắt **hồ cá (Live Aquarium)** | Chạm nhanh hai lần, nhấc hẳn tay giữa hai lần. Tắt hồ cá để trở lại nội dung đã chọn. |
| Bật hoặc tắt **Wi-Fi** | Chạm nhanh một lần, nhấc tay rồi chạm lại ngay. **Giữ lần thứ hai khoảng 0,4 giây** rồi nhả. |
| **Tăng độ sáng** | Vuốt sang phải ngay khi chạm. |
| **Giảm độ sáng** | Vuốt sang trái ngay khi chạm. |

**Chạm một lần rồi nhả** sẽ không đổi cài đặt. Với thao tác hai lần, nhả lần đầu trước 0,25 giây và chạm lại trong vòng 0,35 giây. Nếu giữ lâu ngay từ lần đầu, máy sẽ mở STATUS.

**Đọc STATUS.** Màn hình hiển thị nhiệt độ chip, trạng thái nhiệt, FPS gần nhất, bộ nhớ trống, IP Wi-Fi đã lưu và thời gian hoạt động. Ô IP vẫn hiện khi Wi-Fi đã tắt. Nếu LCD đang tắt thủ công, máy chỉ bật màn hình tạm thời trong lúc bạn giữ tay. Nhả tay, màn hình tắt lại.

**Chỉnh sáng từng bước.** Vuốt hết dải thay đổi tối đa 20 điểm phần trăm. Từ 0%, vuốt đủ 5 lượt sang phải để đạt 100%. Vuốt nửa dải từ 50% lên khoảng 60%. Để chỉnh từng 1%, di chuyển chậm sau khi máy nhận vuốt. Nhấc tay khoảng 0,2 giây giữa hai lượt. Khi LCD bật, số phần trăm hiện ở mép dưới và tự ẩn khoảng 0,8 giây sau khi nhả. Ở mức 0–4%, đèn nền tạm sáng 5% để bạn đọc số. Vuốt không đánh thức LCD đã tắt thủ công.

**Mở lại Web OS khi đang Offline.** Chạm nhanh rồi giữ lần hai để mở Wi-Fi. Kết nối điện thoại với mạng của máy trong 30 giây, sau đó mở địa chỉ IP trên STATUS bằng `http://`. Nếu Wi-Fi đang bật, cùng thao tác này sẽ tắt mạng và ngắt kết nối Web OS. Hãy đợi tải lên hoặc lưu cài đặt xong trước khi tắt Wi-Fi.

## 4. Đổi tên Wi-Fi, mật khẩu và IP

1. Kết nối Wi-Fi của thiết bị rồi mở địa chỉ đã lưu qua `http://`. Mặc định là `http://192.168.4.1`. Để xem IP đã lưu, giữ yên trên [dải cảm ứng](#điều-khiển-bằng-dải-cảm-ứng) và đọc ô **IP** trong STATUS.
2. Mở **Network**. Chỉnh tên Wi-Fi, mật khẩu nếu cần và hai cụm số sau `192.168.`. Cụm thứ ba từ 0–255, cụm cuối từ 1–254. Có thể để trống khi đang sửa, nhưng cần nhập đủ trước khi lưu.
3. Bấm **Lưu thay đổi**. Đọc địa chỉ chờ áp dụng, kết nối lại Wi-Fi rồi mở IP mới. Nếu áp dụng thất bại, kết nối lại Wi-Fi cũ và dùng IP cũ.
4. **Khôi phục IP mặc định** đưa IP về `192.168.4.1` và giữ tên, mật khẩu. Nếu quên IP và không vào được Web OS, xem IP qua STATUS hoặc dùng khôi phục AP bằng hai lần nhấn EN trong 4 giây.

## 5. Hướng dẫn sử dụng giao diện Web OS

Web OS gồm **5 trang làm việc** ở thanh menu bên trái (hoặc bấm nút `≡` góc trên trái trên điện thoại):

```text
[01] Tổng quan   — Xem trước hologram, hiệu năng FPS, nhiệt độ, độ sáng và bật/tắt màn hình
[02] Media       — Quản lý kho ảnh PNG / video MJPEG đã lưu trên HOLOCUBE
[03] Holo Studio — Cắt, chỉnh màu, nén và upload ảnh/GIF/video thành hologram 240×240
[04] Playlist    — Tạo và điều khiển danh sách tự động chuyển bài
[05] Network     — Cài đặt tên, mật khẩu và IP của Wi-Fi HOLOCUBE
```

- **Thanh trạng thái góc dưới bên trái (Sidebar Footer):** Hiển thị chế độ mạng hiện tại (`CONFIG · Web AP` hoặc `DISPLAY`), địa chỉ kết nối, số thiết bị đang vào AP và giây đếm ngược còn lại (nếu AP đang trống).
- **Biểu tượng góc trên bên phải:**
  - `REST API` (chấm xanh): Đang kết nối trực tiếp với bo ESP32-S3 thật.
  - Nếu mất kết nối với bo mạch, thanh thông báo **Mất kết nối thiết bị ESP32** hiện lên với nút **Thử kết nối lại** *(chỉ bấm khi bạn đã nối lại đúng Wi-Fi của thiết bị)*.

### Các mục chính trên [01] Tổng quan (Dashboard) & Display Settings
1. **Control Holo (Đầu trang):** Nút **Thư viện Media** (nhảy nhanh sang kho media) và **Preview hologram ↗** (phóng to xem trước).
   - Chọn **Bật hồ cá** hoặc **Tắt hồ cá** để chuyển chế độ Live Aquarium. Bạn cũng có thể chạm nhanh hai lần trên vỏ.
2. **Hologram preview:** Khung xem trước `240 × 240` nội dung đang phát, nhãn trạng thái **`Playing` / `Paused`**, nút **Mặc định** (trả về ảnh hoạt họa gốc) và nút **↗** (toàn màn hình). Video trên `256 KB` chưa có trong trình duyệt chỉ hiện ảnh đại diện, bấm **▶ Xem chuyển động** để tải về xem; tải xong thì lần sau tự chạy. Cách này tránh làm HOLOCUBE bận tải video lớn khiến các nút khác phải chờ.
3. **Device status:** Hiển thị `Uptime` (thời gian bật liên tục), `Reset Reason` và `Chip Temperature`.
4. **Performance & Tốc độ phát:** Biểu đồ FPS trực tiếp, thông số `Source FPS`, `Target FPS`, `Actual FPS`, `Dropped Frames`, `SPI Clock (chỉ đọc)`, cùng **5 nút chế độ tốc độ** và **thanh trượt `Target FPS (theo firmware)`** từ `10` đến `40 FPS`:
   - `Eco (15)` · `Balanced (20)` · `Perf (25)` · `Smooth (35)` · `Turbo (40)`
5. **Điều khiển màn hình (Display Control):**
   - Thanh trượt **Độ sáng đèn nền LCD** (`0%–100%`, mặc định `82%`).
   - Nút **Bật lại màn hình (Web AP)**: Tự hiện ra khi màn hình đang tắt ngủ để đánh thức chỉ với 1 chạm.
6. **At a glance (System Information):** Địa chỉ AP, **Active Playlist**, **SRAM & PSRAM** (bộ nhớ chạy), **Flash Storage** (dung lượng bộ nhớ lưu trữ media & giới hạn upload tối đa).
7. **Advanced Settings (LCD Test · Reset) *(thu gọn ở cuối trang)*:**
   - Mở ra để bật 8 mẫu kiểm tra màn hình không lưu vào máy: `Đỏ`, `Xanh lá`, `Xanh dương`, `Trắng`, `Đen`, `Điểm ảnh`, `Lưới căn chỉnh`, `Điểm tâm`, nút **Thoát kiểm tra**, **Bật màn hình qua Web AP** và **Khôi phục cài đặt màn hình** (đưa về `82%`, `Balanced 20 FPS`, LCD bật).

---

## 6. Hướng dẫn Holo Studio từng bước

Mở mục **Holo Studio (`03`)** từ thanh menu để biến mọi ảnh/GIF/video thành nội dung hologram chuẩn `240 × 240`.

### Quy trình 11 bước thực hiện
1. **Chọn ảnh, GIF hoặc video:** Bấm **Chọn ảnh / GIF / Video ↑** (hoặc kéo thả file vào khung trống). Bạn cũng có thể bấm **Tạo ảnh mẫu** để thử nghiệm nhanh.
2. **Crop và căn chỉnh khung hình:** Trong mục **Chế độ khung (240×240)** chọn:
   - **Vừa khung (Contain):** Thu gọn toàn bộ vật thể vào trong ô vuông `240×240`, phần dư tự điền đen `#000000`.
   - **Lấp đầy (Cover):** Phóng kín toàn màn hình, phù hợp cảnh toàn không viền.
   - Kéo trực tiếp 1 ngón trên khung canvas để dịch chuyển (Pan); dùng nút **↺ Xoay -90°**, **↻ Xoay +90°**, **⇄ Lật ngang**, **⇅ Lật dọc** cho khớp hướng phản xạ lăng kính.
3. **Điều chỉnh kích thước vật thể:** Kéo thanh trượt **Thu phóng (Zoom)** từ `50%` đến `300%` (hoặc chụm/mở 2 ngón trên điện thoại).
4. **Chọn vùng hiển thị phù hợp & cắt đoạn (với GIF/video):**
   - Bật **Lưới căn tâm** và **Safe Zone** để giữ vật thể nằm gọn trong vòng an toàn, không chạm viền màn hình.
   - Với GIF/video: dùng **thanh Timeline** phía dưới canvas kéo 2 tay nắm đầu/cuối (hoặc dịch cả vùng chọn) để chọn đoạn đẹp nhất (tối đa **5.0 giây**). Các nút hỗ trợ gồm **▶ Phát**, **Đoạn cắt**, **Lặp đoạn**, **Đặt lại cắt**.
5. **Chỉnh FPS (với GIF/video):** Chọn **FPS đầu ra** (`10`, `15`, `20`, `25`, `30`, `35`, `40`) trong khung **Mã hóa MJPEG**.
6. **Chỉnh chất lượng JPEG:** Kéo thanh **Chất lượng JPEG** (`30%–95%`, mặc định `75%`; với ảnh tĩnh có thanh **JPEG Q** riêng mặc định `85%`). Giữ tích ô **Khử bệt màu 4:4:4 (chống đốm xanh/đỏ vùng tối)** được bật sẵn.
7. **Điều chỉnh màu sắc:** Chọn **Bộ lọc nhanh** (`Gốc`, `Tự nhiên`, `Sống động`, `Hologram`, `Neon Violet`, `Cyan`) và tinh chỉnh bằng các thanh trượt: **Độ sáng điểm ảnh (Pixel Exposure)**, **Tương phản (Contrast)**, **Bão hòa màu (Saturation)**, **Khử nền tối (Black Crush)**.
8. **Điều chỉnh độ nét:** Tăng nhẹ thanh **Độ nét (Sharpness)** từ `0%` lên khoảng `10%–25%` nếu ảnh nguồn hơi mềm.
9. **Kiểm tra Preview:**
   - Bật **RGB565 Preview** trên đầu canvas để ước lượng độ chuyển màu trên màn hình LCD 16-bit.
   - Bấm **Mã hóa MJPEG** (đối với video/GIF) hoặc **So sánh Before / After** (đối với ảnh tĩnh) để mở khung kiểm tra **Before · RAW / After · MJPEG**, kéo thanh trượt giữa ảnh ở độ phóng đại **`1×` / `2×` / `4×`**.
10. **Export hoặc Upload:**
    - Với ảnh tĩnh: bấm **Tải PNG** để lưu về máy, hoặc **Lưu vào Media** để tải thẳng lên HOLOCUBE, hoặc **Áp dụng Preview** xem thử trên Dashboard.
    - Với video/GIF đã mã hóa: bấm **Lưu vào Media** để upload lên HOLOCUBE (hoặc **Tải .mjpeg** lưu dự phòng về máy).
11. **Phát media trên thiết bị:** Sau khi lưu xong, vào **Media (`02`)** bấm **Phát** (hoặc **Phát trên Dashboard**) để trình chiếu ngay lên màn hình HOLOCUBE.

### Giải thích các công cụ thực tế trong Holo Studio

| Tên trên giao diện | Công dụng thực tế |
|---|---|
| **Chế độ khung (`Vừa khung` / `Lấp đầy`) & Pan** | Crop ảnh/video vào đúng tỷ lệ vuông `240 × 240`, giữ toàn vật thể (`Contain`) hay tràn khung (`Cover`). |
| **Thu phóng (`Zoom`: `50%–300%`)** | Phóng to/thu nhỏ vật thể trong khung trước khi mã hóa. |
| **Lưới căn tâm (`Grid`)** | Hiện đường trục dọc/ngang giúp đặt vật thể đúng chính giữa lăng kính (không in vào ảnh xuất). |
| **Safe Zone** | Hiện khung an toàn bên trong để tránh chữ hoặc viền sáng bị cắt mất khi nhìn nghiêng qua lăng kính. |
| **Xoay ±90° & Lật ngang/dọc** | Lật gương hình ảnh khi lăng kính đặt úp/ngửa để hình phản chiếu đọc đúng chiều. |
| **Bộ lọc nhanh (Color Profile)** | 6 preset màu: `Gốc`, `Tự nhiên`, `Sống động` *(hai preset này tự động tích hợp sẵn đường cong tông màu **Gamma/Highlight** và **Vibrance** cân bằng da & giảm lóa)*, `Hologram`, `Neon Violet`, `Cyan`. *(Không có thanh trượt Gamma hoặc Vibrance rời trên giao diện).* |
| **Độ nét (`Sharpness`: `0%–100%`)** | Làm rõ cạnh vật thể sau khi thu nhỏ về `240×240`; để quá cao trên chữ nhỏ sẽ tạo viền trắng (`halo`). |
| **Độ sáng điểm ảnh (`Pixel Exposure`: `-100..+100`)** | Tăng/giảm độ sáng tổng thể từng điểm ảnh trước khi nén. |
| **Tương phản (`Contrast`: `-100..+100`)** | Tăng độ tách bạch sáng – tối của vật thể. |
| **Bão hòa màu (`Saturation`: `0%–200%`)** | Tăng/giảm độ đậm màu toàn khung hình. |
| **Khử nền tối (`Black Crush`: `0..80`)** | Ép các vùng xám rất tối sát viền vật thể về hẳn đen `#000000` giúp lăng kính trong suốt hơn. |
| **RGB565 Preview** | Xem mô phỏng màn hình LCD 16-bit (không làm thay đổi file gốc khi xuất). |
| **So sánh Before / After (`1× / 2× / 4×`)** | So trực tiếp ảnh trước nén và ảnh giải mã thực tế từ file vừa tạo, hỗ trợ tua từng khung (`◀` / `▶`). |
| **FPS đầu ra (`10..40`) & Chất lượng JPEG (`30%–95%`)** | Chọn số khung hình/giây và độ mịn nén JPEG (giữ ô **4:4:4** giúp màu không bệt). |
| **Quick Presets (Gợi ý tối ưu)** | `Tiết kiệm bộ nhớ`, `Cân bằng`, `Ưu tiên độ nét`, `Ưu tiên chuyển động`, `Tùy chỉnh`. |
| **Storage Estimation (`Dự kiến MJPEG` & banner `Bộ nhớ ESP32`)** | Ước lượng trước dung lượng clip và đối chiếu xem có vừa giới hạn upload trống hiện tại của HOLOCUBE hay không. |

---

## 7. Cách tạo hologram đẹp & cấu hình đề xuất

### Nguyên tắc chọn nội dung đẹp trên lăng kính Pepper's Ghost
- **Nền đen tuyệt đối (`#000000`):** Nền càng đen, viền chữ nhật màn hình càng biến mất hoàn toàn khi nhìn vào lăng kính; nền xám/trắng toàn khung sẽ tạo lớp sương sáng phủ mất chiều sâu.
- **Vật thể sáng & tương phản cao:** Vật thể sáng nổi bật trên nền tối (nhân vật anime/3D, hành tinh, đồng hồ neon, logo phát sáng) phản chiếu sắc nét gấp nhiều lần ảnh phong cảnh sáng chói toàn màn hình.
- **Bố cục vừa khung `240 × 240`:** Bật **Safe Zone**, không đặt vật thể quá bé (mất chi tiết) hoặc chạm sát mép `240×240` (dễ bị cắt góc).
- **Chọn FPS hợp lý với nội dung:** Video/GIF chuyển động vừa phải nên xuất `20–25 FPS` để ảnh sắc nét và gọn dung lượng; chỉ đẩy lên `35–40 FPS` cho cảnh chuyển động nhanh, ít chi tiết phức tạp. **Không phải nội dung nào cũng luôn đạt cứng `40 FPS` thực tế trên LCD**: những frame JPEG có quá nhiều chi tiết màu phức tạp (kích thước byte/frame lớn) cần nhiều thời gian đọc Flash và giải mã hơn nên `Actual FPS` thực tế có thể thấp hơn `35–40 FPS`.

### 5 cấu hình đề xuất thực tế trên ESP32-S3 N4R2

| Kịch bản sử dụng | Nguồn khuyên dùng | Preset / Bộ lọc & Tinh chỉnh | FPS & Quality | Mức độ phù hợp N4R2 |
|---|---|---|---|---|
| **1. Ảnh tĩnh chất lượng cao** *(logo, chân dung, nhân vật)* | Ảnh nền đen rõ nét | `Tự nhiên` hoặc `Gốc`, `Sharpness 10–15%`, `Black Crush 5–10` | Xuất **PNG** (hoặc JPEG `Q85–90%`, bật `4:4:4`) | Xuất sắc, chiếm rất ít chỗ (~30–120 KB), cực nét, không nhòe. |
| **2. GIF đơn giản** *(icon xoay, hiệu ứng lặp)* | GIF nền trong suốt / nền đen | `Tự nhiên`, `Vừa khung`, `Black Crush 10` | **20 FPS**, **Quality 75%**, bật `4:4:4`, cắt `1.5–3s` | Nhẹ (~60–250 KB), chạy mượt 20 FPS đều đặn. |
| **3. Video chuyển động mượt** *(khối 3D quay nhanh, sóng năng lượng)* | Clip tốc độ 30–60 FPS nguồn | `Tự nhiên`, `Sharpness 0–10%` | **35 FPS**, **Quality 65–72%**, cắt `2–3s`, bật `4:4:4` | Mượt mắt, vừa bộ nhớ; giữ độ dài 2–3s để dung lượng không phình to. |
| **4. Hologram màu sắc sống động** *(cyberpunk, neon, sinh vật biển)* | Clip/ảnh tối giàu màu | `Sống động` (hoặc `Neon Violet` / `Cyan`), `Saturation 105–120%` | **20–25 FPS**, **Quality 78–85%**, bật `4:4:4` | Màu rực, khử được đốm xanh/đỏ ở vùng chuyển tối. |
| **5. Media dung lượng thấp** *(lưu nhiều clip trong bộ nhớ 2,2 MB)* | Clip ngắn lặp 1–2s | Quick Preset **Tiết kiệm bộ nhớ**, `Black Crush 12` | **15 FPS**, **Quality 60–65%**, cắt `1.5–2.5s` | Tốn ~100–250 KB/clip, lưu được nhiều nội dung vào thư viện hơn. |

---

## 8. Quản lý Media (Thư viện nội dung)

Trong mục **Media (`02`)**, bạn quản lý tất cả ảnh/clip đã lưu vĩnh viễn trên bộ nhớ Flash của HOLOCUBE:

- **Upload media:** Thực hiện từ **Holo Studio (`03`)** → bấm **Lưu vào Media** *(khung tiến trình chạy cho đến khi hiện thông báo lưu thành công; không bấm nút `EN` hoặc rút điện trong lúc này)*.
- **Xem preview & kiểm tra thông số:** Nhấn vào thẻ nội dung trong danh sách → khung bên phải (**Xem trước 240 × 240**) hiển thị ảnh/clip cùng kích thước, dung lượng file, FPS và thời lượng (bấm **▶ Phát thử** / **❚❚ Tạm dừng** với clip động; clip trên `256 KB` chỉ được tải về khi bấm **▶ Phát thử** lần đầu).
- **Phát & chuyển media:** Bấm nút **Phát** ngay trên thẻ hoặc nút **Phát trên Dashboard** để phát đơn lẻ lên LCD HOLOCUBE (sẽ tự thoát chế độ Playlist nếu đang chạy). Bấm **Mở trong Holo Studio** để chỉnh sửa lại ảnh tĩnh đã lưu.
- **Phát lại sau khi khởi động:** Khi nhấn **EN** hoặc cấp nguồn lại, HOLOCUBE hiển thị ảnh hoặc phát lại từ đầu clip đã chọn gần nhất nếu file vẫn còn trong Media. Nếu chưa từng chọn hoặc mục đã mất, thiết bị hiển thị hình mặc định. Chọn **Phát** một lần sau khi cập nhật firmware để thiết bị ghi nhớ mục hiện tại.
- **Đổi tên & Xóa media:** Dùng nút **Đổi tên** hoặc **Xóa** (có bước **Xác nhận xóa** để tránh bấm nhầm; khi xóa, nội dung đang nằm trong Playlist cũng tự động được gỡ sạch tham chiếu).
- **Kiểm tra dung lượng & xử lý khi đầy bộ nhớ:**
  - Xem mục **Flash Storage** ở Dashboard (`Media đã dùng / trống` và `Upload an toàn tối đa`), hoặc thanh tóm tắt ở đầu trang Media.
  - Tổng dung lượng phân vùng Media trên N4R2 là khoảng **2,2 MB** (tối đa **64** mục). Khi bộ nhớ đầy (`STORAGE_FULL`), hãy **Xóa** bớt các clip ít dùng, hoặc quay lại Holo Studio chọn **Tiết kiệm bộ nhớ** (rút ngắn đoạn cắt còn `2–3 giây`, hạ FPS `15–20` hoặc giảm Quality xuống `60–70%`).
- **Tại sao dung lượng file nguồn khác file sau mã hóa?** Một ảnh `4K` nặng `5 MB` thu về `240×240` chỉ còn ~`40–100 KB`. Ngược lại, một video `MP4` nén H.264 hiện đại `200 KB` khi giải nén thành chuỗi từng frame JPEG độc lập (`MJPEG`) ở `35–40 FPS` + chất lượng cao có thể nặng tới `500 KB–1,5 MB` vì mỗi frame JPEG đứng độc lập để chip ESP32-S3 giải mã siêu nhanh. Luôn nhìn vào ô **Sau mã hóa** và banner **Bộ nhớ ESP32** trước khi bấm **Lưu vào Media**.

---

## 9. Quản lý Playlist (Danh sách phát)

Mở mục **Playlist (`04`)** để HOLOCUBE tự động phát nối tiếp nhiều ảnh và clip:

1. **Tạo playlist:** Nhập tên vào ô **Tên playlist mới...** → bấm **Tạo Playlist** (lưu tối đa **12 playlist**, mỗi playlist tối đa **32 mục**).
2. **Thêm media vào playlist:** Chọn playlist ở cột trái **Danh sách Playlist** → trong hộp **Nội dung sẵn có**, bấm nút thêm ở từng media muốn đưa vào. *(Playlist chỉ lưu liên kết tham chiếu, **không tốn thêm bộ nhớ** nhân đôi file).*
3. **Sắp xếp thứ tự:** Kéo thả hoặc dùng nút lên/xuống (`↑` / `↓`) trong khung **Trình điều khiển & Thứ tự phát**; dùng nút xóa để bỏ bớt mục khỏi hàng đợi.
4. **Chỉnh thời lượng & chế độ phát:**
   - **Thời gian hiển thị ảnh tĩnh:** Kéo thanh trượt từ **`2s` đến `30s`** (mặc định `5s`) — áp dụng cho ảnh PNG/JPEG tĩnh; video MJPEG sẽ chạy theo đúng độ dài tự nhiên của clip.
   - **🔁 Lặp (`Loop`):** Phát xong mục cuối quay lại từ đầu.
   - **🔀 Ngẫu nhiên (`Shuffle`):** Trộn thứ tự phát giữa các mục trong danh sách.
5. **Kích hoạt & điều khiển chuyển bài:** Bấm **▶ Phát** để kích hoạt Playlist lên màn hình HOLOCUBE, dùng **⏮ Trước**, **Sau ⏭** hoặc **❚❚ Tạm dừng** ngay trong giao diện.
6. **Thay đổi khi đang phát:** Nếu bạn chọn phát một media đơn lẻ ở mục Media (`02`) hoặc Dashboard, thiết bị sẽ thoát chế độ Playlist để ưu tiên nội dung mới.
7. **Lưu cấu hình phát khi chuyển chế độ / tắt nguồn:**
   - Khi chuyển từ **CONFIG → DISPLAY**, Playlist hoặc media đang chạy tiếp tục phát.
   - Sau khi nhấn **EN** hoặc cấp nguồn lại, máy tiếp tục Playlist từ mục đã chọn gần nhất khi bấm **Phát**, **Trước** hoặc **Sau**. Clip bắt đầu từ khung đầu. Các lượt chuyển mục tự động không ghi vào Flash.

---

## 10. Điều chỉnh màn hình & trưng bày liên tục

- **Brightness (`Độ sáng đèn nền LCD` `0%–100%`):** Thanh trượt ở mục **Điều khiển màn hình** chỉnh trực tiếp công suất đèn nền màn hình (mặc định `82%`). Kéo xuống `0%` đèn nền tắt hẳn; đặt quanh **`45%–65%`** trong phòng tối/ánh sáng dịu giúp đen sâu hơn, giảm lóa phản xạ nền IPS và mát máy hơn so với `90%–100%`. Độ sáng mới tự động được ghi nhớ sau 1,5 giây.
- **LCD ON / OFF** bật hoặc tắt LCD thủ công. Khi LCD tắt, đèn nền cũng tắt. Bạn vẫn có thể giữ dải cảm ứng để xem STATUS tạm thời. Wi-Fi hoạt động độc lập với LCD.
- **Target FPS (`Eco 15` · `Balanced 20` · `Perf 25` · `Smooth 35` · `Turbo 40`):** Dùng để giới hạn tốc độ vẽ lên LCD mà không làm chậm tốc độ chuyển động thực tế của video (hệ thống tự bỏ qua frame trung gian theo thời gian thực).
- **Chế độ màu & chất lượng hiển thị:** Việc tinh chỉnh tông màu, tương phản, bão hòa và khử nền tối thực hiện trên từng media tại **Holo Studio** (khuyên giữ **`4:4:4`** và thử preset **`Tự nhiên`** hoặc **`Sống động`**). *(Lưu ý: tính năng hiệu chỉnh phần cứng thanh ghi màu ST7789V đang được thử nghiệm riêng trong mã làm việc nội bộ `main` WIP, chưa hợp nhất vào bản firmware `8fc6708`).*
- **Giới hạn tự nhiên của LCD `240 × 240` IPS + Lăng kính:**
  - Đường truyền màn hình chạy ở xung cao `40 MHz`, nhưng màn hình không có chân đồng bộ khung quét dọc (`TE`), nên ở một số cảnh chuyển động rất nhanh có thể thoáng thấy vệt xé ngang nhẹ (`tearing`).
  - Nền tấm nền IPS vẫn phát một lượng ánh sáng nền nhỏ ở màu đen nếu để độ sáng đèn nền quá cao trong phòng tối om.
- **Thiết lập khuyến nghị khi trưng bày liên tục nhiều giờ:**
  - Sau khi cài xong nội dung, rút/ngắt điện thoại để máy tự sang **`DISPLAY` (Offline)** giúp giảm đáng kể nhiệt độ bo mạch.
  - Đặt độ sáng khoảng **`50%–70%`**, `FPS` ở mức **`Balanced (20)`** hoặc **`Perf (25)`** với clip thông thường.

---

## 11. Bảo vệ quá nhiệt

**85°C là ngưỡng vận hành do người dùng chọn cho N4R2.** Ngưỡng này áp dụng cho nhiệt độ thô bên trong chip và chưa được xác nhận là giới hạn an toàn của toàn bộ thiết bị. `Chip Temperature` trên Dashboard là nhiệt đã lọc. Hàng `Thermal Shutdown` hiển thị ngưỡng thực nhận từ firmware.

1. Khi mẫu nhiệt hợp lệ dưới 85°C, firmware hoạt động bình thường với đầy đủ hiệu năng.
2. Khi mẫu nhiệt hợp lệ đạt từ 85°C, thiết bị dừng playback, tắt LCD, đèn nền, HTTP và Wi-Fi, rồi vào **Deep Sleep**. Firmware dành một khoảng chờ hữu hạn cho các tác vụ đang dừng. Khi lỗi cảm biến lặp hoặc dữ liệu quá hạn, cơ chế bảo vệ cũng có thể đưa bo vào Deep Sleep.
3. Thiết bị không tự thức lại. Đợi bo nguội, sau đó nhấn **EN** hoặc cấp nguồn lại. Firmware lấy mẫu nhiệt ngay lúc boot trước khi bật LCD và Wi-Fi.

Deep Sleep vẫn để nguồn cấp bên ngoài nối với bo. Nếu bo nóng bất thường, rút nguồn và để thiết bị nguội. Tình trạng GPIO7 và dòng Deep Sleep của bản 85°C cần nghiệm thu vật lý bằng Shutdown Diagnostic trên bo nguội.

---

## 12. Hướng dẫn đọc Dashboard

Mọi thông số trên trang **Tổng quan (`01`)** đều giải thích ngắn gọn như sau:

| Thông số trên Dashboard | Ý nghĩa dễ hiểu | Mức bình thường |
|---|---|---|
| **Source FPS** | Tốc độ khung hình gốc được lưu bên trong file MJPEG (ví dụ clip xuất `20 FPS`). Ảnh tĩnh sẽ hiện `N/A`. | `10–40 FPS` |
| **Target FPS** | Tốc độ tối đa bạn đang cho phép HOLOCUBE phát (chỉnh bằng nút `Eco`..`Turbo` hoặc thanh trượt). | `15–40 FPS` |
| **Actual FPS** | Tốc độ khung hình thực tế màn hình đang vẽ được mỗi giây ngay lúc đó (hiện `—` khi ảnh tĩnh hoặc đang tạm dừng). | Gần bằng `min(Source, Target)` |
| **Dropped Frames** | Số khung hình bị bỏ qua/lỗi từ lúc phát clip hiện tại (do không giải mã kịp nhịp hoặc frame trễ nhịp đồng hồ). | `0` hoặc tăng rất chậm ở clip 40 FPS nặng |
| **Chip Temperature** | Nhiệt độ nội của chip ESP32-S3 (làm mượt nhẹ để dễ theo dõi). | `40–55°C` (Offline) · `55–72°C` (Wi-Fi bật) |
| **SRAM** | Bộ nhớ tốc độ cao bên trong chip dùng cho hệ điều hành và dải vẽ màn hình (`Free / Total` và `Min Free`). | Còn trống `> 150 KB` |
| **PSRAM** | Bộ nhớ RAM mở rộng `2 MB` dùng đệm khung hình JPEG khi phát video. | Còn trống `~1,8 MB / 2,0 MB` |
| **Storage (Flash Storage)** | Dung lượng phân vùng Media (`đã dùng / 2,2 MB`) và mức **`Upload an toàn tối đa`** cho file kế tiếp. | Luôn giữ trống lớn hơn kích thước clip định tải |
| **Uptime** | Tổng thời gian thiết bị đã chạy liên tục từ lần bật nguồn hoặc bấm `EN` gần nhất. | Tăng đều từng giây |
| **Network Mode** | Hiển thị ở thanh bên trái dưới: `CONFIG · Web AP` hoặc `DISPLAY` (bên cạnh bộ đếm giây `30s` nếu AP trống). | Đúng chế độ mong muốn |
| **Địa chỉ AP** | Đọc IP hiện hành trên Web OS hoặc giữ dải cảm ứng để xem IP đã lưu trong STATUS. | Mặc định `192.168.4.1` |
| **Reset Reason** | Lý do lần khởi động gần nhất: `POWERON (1)` (cắm điện), `EXT (2)` (nhấn nút `EN`), `SW (3)` (phần mềm khởi động lại), `TASK_WDT (6)` (hệ thống tự reset do quá tải treo). | `POWERON (1)` hoặc `EXT (2)` |
| **Thermal Shutdown** | Ngưỡng nhiệt thô để tự ngắt, đọc từ firmware. | 85°C trên N4R2 của bản cập nhật này |

---

## 13. Khắc phục sự cố thường gặp

> **Nguyên tắc hàng đầu:** Các bước dưới đây đều **bảo toàn toàn bộ ảnh/video và Playlist** đang có trong máy. Tuyệt đối không format bộ nhớ Flash trừ khi được kỹ thuật viên hướng dẫn sao lưu trước.

| Hiện tượng | Nguyên nhân có thể | Cách xử lý an toàn |
|---|---|---|
| **Không tìm thấy Wi-Fi `HOLOCUBE`** | Máy đã chuyển sang Offline hoặc mạng đã đổi tên. | Tìm tên mạng đã lưu. Nếu đang Offline, chạm nhanh rồi giữ lần hai trên dải cảm ứng để mở Wi-Fi. Kết nối trong 30 giây. |
| **Không truy cập được `192.168.4.1`** | IP đã đổi, điện thoại chuyển sang dữ liệu di động hoặc trình duyệt dùng HTTPS. | Giữ dải cảm ứng để đọc IP. Kết nối đúng Wi-Fi của máy, chọn giữ kết nối nếu điện thoại báo không có Internet và mở IP bằng `http://`. |
| **Giữ tay nhưng STATUS chưa hiện** | Tay dịch chuyển khiến máy chờ phân biệt với thao tác vuốt, hoặc tay đặt trên dải lúc khởi động. | Nhả tay, đợi nửa giây rồi giữ yên ở giữa dải khoảng 1 giây. Nếu vẫn không nhận, chờ máy lưu xong, nhấn EN một lần và để tay cách xa dải trong 3 giây. |
| **Vuốt lại mở STATUS** | Giữ yên quá lâu trước khi bắt đầu di chuyển. | Nhấc tay cho STATUS đóng, sau đó vuốt ngay khi chạm lại. |
| **Muốn bật Wi-Fi nhưng hồ cá lại hiện** | Bạn đã nhả lần chạm thứ hai quá sớm. | Chạm kép để tắt hồ cá. Đợi nửa giây rồi chạm nhanh, nhả và giữ lần hai khoảng nửa giây. |
| **Upload thất bại** | Rớt kết nối giữa chừng (> 60s), file vượt **Upload an toàn tối đa**, chọn tên quá dài hoặc AP sắp chuyển pha đúng lúc mạng treo. | Kiểm tra banner **Bộ nhớ ESP32** ở Holo Studio; đảm bảo file nhỏ hơn giới hạn tối đa, đứng gần thiết bị và bấm **Lưu vào Media** lại. |
| **Bộ nhớ đầy (`STORAGE_FULL`)** | Phân vùng Media (~2,2 MB) hoặc giới hạn 64 mục đã đầy. | Vào **Media (`02`)** → **Xóa** các file không dùng; khi mã hóa video chọn clip ngắn hơn (`2–3s`) hoặc preset **Tiết kiệm bộ nhớ**. |
| **Media không phát** | Màn hình đã tắt thủ công, đang `Paused`, hoặc file MJPEG lỗi bị dừng an toàn (sau 3 frame lỗi liên tiếp). | Kiểm tra nút **Bật lại màn hình (Web AP)**; bấm lại **Phát**; nếu vẫn đen màn hãy mã hóa lại file bằng Holo Studio rồi upload bản mới. |
| **GIF hoặc video bị giật** | Đặt `Target FPS` thấp hơn `Source FPS`, hoặc cảnh quá nhiều chi tiết vượt tốc độ giải mã thực tế `35–40 FPS`. | Trên Dashboard đặt `Target FPS` khớp `Source FPS` (`Balanced 20` hoặc `Smooth 35`); với clip quá chi tiết hãy xuất ở `20–25 FPS` để nhịp ổn định. |
| **Hình ảnh thiếu nét** | Ảnh/video nguồn quá mờ, đặt vật thể quá nhỏ rồi phóng to bằng `Zoom`, hoặc `Sharpness` = `0%`. | Dùng nguồn nét rõ nền đen, chỉnh `Vừa khung` với `Safe Zone`, tăng **Độ nét (Sharpness)** lên `10–25%` và nâng **Chất lượng JPEG** lên `80–85%`. |
| **Màu sắc chưa tươi hoặc hơi nhạt/lóa** | Chưa bật `4:4:4`, để nguyên bộ lọc `Gốc` cho nguồn nhạt, hoặc đèn nền để `85–100%` làm lóa nền IPS. | Trong Holo Studio bật **Khử bệt màu 4:4:4**, chọn bộ lọc **Sống động** hoặc **Tự nhiên**, tăng nhẹ `Contrast`/`Saturation` và hạ đèn nền LCD xuống **`50–65%`**. *(Nhớ bóc lớp seal bảo vệ mỏng trên mặt kính LCD nếu còn).* |
| **Màn hình đen hoàn toàn** | Độ sáng ở `0%`, màn hình đã tắt thủ công, đang chọn Test mẫu `Đen`, hoặc lỏng dây cáp màn hình bên trong. | Vào Dashboard kiểm tra thanh **Độ sáng**, bấm **Bật lại màn hình**, nhấn **Thoát kiểm tra** (nếu đang Test LCD), hoặc chọn lại một ảnh mẫu trong Media. |
| **Màn hình có sọc hoặc xé hình (`tearing`)** | Xé hình nhẹ ở cảnh chuyển động cực nhanh là giới hạn vật lý do panel không có chân đồng bộ khung; sọc nhiễu nặng kéo dài có thể do dây nối lỏng hoặc nguồn USB yếu. | Thay cáp USB và củ sạc 5V ổn định; kiểm tra ở tốc độ `20–25 FPS`; vào **Advanced Settings** chạy mẫu **Đỏ / Xanh / Lưới** để loại trừ lỗi panel. |
| **Thiết bị nóng bất thường** | Wi-Fi hoặc nội dung đang hoạt động trong không gian kín, hoặc thiết bị ở gần nguồn nhiệt. | Ngắt Wi-Fi điều khiển khi đã cấu hình xong. Nếu nhiệt tiếp tục tăng bất thường, rút nguồn và để bo nguội. |
| **Thiết bị tự tắt** | LCD và Wi-Fi cùng tắt có thể là Deep Sleep do bảo vệ nhiệt. Mất nguồn hoặc lỗi khác cũng có thể có biểu hiện tương tự. | Đợi bo nguội trước khi dùng EN hoặc cấp nguồn lại. Ghi lại ngữ cảnh và log nếu sự cố lặp lại. |
| **Thiết bị tự khởi động lại (`Reset Reason`)** | Xem mục `Reset Reason` trên Dashboard: nếu là `TASK_WDT (6)` hoặc sập nguồn lặp lại. | Đổi củ sạc & dây USB tốt hơn; giảm tải `Target FPS` về `20–25 FPS` nếu chạy clip nặng liên tục và ghi nhận lại `Reset Reason` báo kỹ thuật. |
| **Playlist không phát lại sau khi khởi động** | Playlist hoặc các file trong đó có thể đã bị xóa. Lựa chọn cuối cũng có thể là một media đơn lẻ. | Vào **Playlist (`04`)**, kiểm tra danh sách rồi bấm **▶ Phát**. |

---

## 14. Những điều không nên làm

- **Không rút nguồn hoặc bấm nút EN** trong lúc Holo Studio đang upload file, xóa media hoặc lưu cấu hình Wi-Fi.
- **Không cấp sai điện áp** (ví dụ 9V/12V) vào chân nguồn của bo mạch.
- **Không cắm song song cả cổng USB-C lẫn nguồn ngoài 5V** trừ khi mạch nguồn đã được xác minh có bảo vệ chống dòng ngược.
- **Không bọc kín hoặc che bít khu vực bo mạch ESP32-S3** khiến thiết bị không thoát được nhiệt.
- **Không bấm nút EN/RESET liên tục nhiều lần** khi cảm thấy thiết bị đang quá nóng — hãy rút nguồn cho máy nghỉ nguội hẳn trước.
- **Không bỏ qua hiện tượng tự khởi động lại lặp đi lặp lại (`TASK_WDT` / tụt nguồn)** — cần kiểm tra lại củ sạc/cáp trước khi dùng tiếp 24/7.
- **Không tự ý nạp lại firmware hoặc chỉnh phân vùng Flash** khi chưa sao lưu dữ liệu trên phân vùng Media và NVS.

---

## 15. Hướng dẫn sử dụng nhanh (Quick Start)

1. **Cấp nguồn.** Cắm cáp USB-C 5V ổn định và tránh chạm vào dải cảm ứng trong 3 giây đầu.
2. **Kết nối Wi-Fi.** Trong 30 giây đầu, kết nối với mạng `HOLOCUBE` hoặc tên mạng bạn đã đặt. Máy giữ Wi-Fi khi còn thiết bị kết nối.
3. **Mở Web OS.** Truy cập `http://192.168.4.1` hoặc giữ dải cảm ứng để đọc IP đã lưu và mở địa chỉ đó bằng `http://`.
4. **Chọn hoặc upload media:** Vào **Holo Studio (`03`)** chọn ảnh/GIF/video → căn **Safe Zone** → bấm **Lưu vào Media** *(hoặc bấm **Mã hóa MJPEG** → **Lưu vào Media** đối với clip động)*.
5. **Phát nội dung:** Vào **Media (`02`)** (hoặc **Playlist (`04`)**) và bấm **▶ Phát**.
6. **Hoạt động độc lập.** HOLOCUBE chuyển sang DISPLAY Offline sau 30 giây kể từ lúc thiết bị cuối cùng rời AP. Nội dung đang phát tiếp tục trên LCD.
7. **Mở lại Wi-Fi khi cần.** Chạm nhanh rồi giữ lần hai khoảng 0,4 giây. Máy tiếp tục phát trong khi bạn kết nối lại. Xem [bảng thao tác cảm ứng](#điều-khiển-bằng-dải-cảm-ứng).

---

## 16. Câu hỏi thường gặp — FAQ

1. **HOLOCUBE có cần kết nối Internet để sử dụng không?**  
   **Không.** Toàn bộ trang Web OS và trình chuyển đổi Holo Studio nằm sẵn bên trong bộ nhớ thiết bị và chạy trực tiếp trên trình duyệt của bạn, hoàn toàn ngoại tuyến.
2. **Có cần điện thoại hoặc máy tính luôn kết nối để hologram hiển thị không?**  
   **Không.** Sau khi bạn bấm phát media hoặc Playlist, thiết bị lưu và tự trình chiếu độc lập ngay cả khi bạn tắt điện thoại hoặc ở chế độ `DISPLAY` (Offline).
3. **Rút điện hoặc tắt nguồn có bị mất ảnh/video và Playlist không?**  
   **Không.** Media, danh sách Playlist, cấu hình Wi-Fi, độ sáng, Target FPS và lựa chọn media đã lưu vẫn còn sau khi rút điện. Clip được phát lại từ đầu nếu file vẫn còn trong Media.
4. **Tại sao Wi-Fi `HOLOCUBE` biến mất sau khoảng 30 giây?**  
   Nếu không có thiết bị nào kết nối trong 30 giây, HOLOCUBE chờ các yêu cầu đang xử lý hoàn tất rồi tắt Wi-Fi. Khi thiết bị cuối cùng rời mạng, thời gian chờ 30 giây bắt đầu lại. Nội dung vẫn tiếp tục phát.
5. **Làm sao mở lại Wi-Fi `HOLOCUBE` khi máy đã sang chế độ Offline?**  
   Chạm nhanh một lần rồi giữ lần hai khoảng 0,4 giây. Máy mở lại Wi-Fi theo tên và IP đã lưu. Khi Wi-Fi và trang điều khiển sẵn sàng, màn hình đang bật sẽ hiện **AP ON** ở mép dưới trong 2 giây. Nếu máy không có dải cảm ứng, nhấn **EN** một lần để khởi động lại.
6. **Tại sao `Actual FPS` thấp hơn `Target FPS` đã chọn?**  
   Có 3 nguyên nhân phổ biến: *(a)* File nguồn `Source FPS` thấp hơn `Target FPS` (ví dụ video xuất `20 FPS` nhưng đặt Target `40 FPS` thì Actual vẫn là `20`); *(b)* Bạn đang xem ảnh tĩnh (`Actual FPS` không áp dụng); *(c)* Khung hình MJPEG có độ chi tiết màu cực lớn khiến tốc độ đọc Flash & giải mã thực tế không đuổi kịp `40 FPS`. Hãy giảm Quality nhẹ hoặc chọn mức `20–30 FPS`.
7. **Làm sao để màu sắc hologram tươi, đen sâu và sắc nét hơn?**  
   Hãy chọn ảnh nền đen sạch, bật **Khử bệt màu 4:4:4**, dùng bộ lọc **Tự nhiên** hoặc **Sống động** trong Holo Studio, giữ đèn nền LCD ở mức **`50%–70%`** thay vì `100%`, và đảm bảo đã bóc lớp seal bảo vệ trên mặt màn hình.
8. **Có thể sử dụng HOLOCUBE chạy liên tục nhiều giờ hay 24/7 không?**  
   Bạn có thể trưng bày liên tục trong nhiều giờ tốt nhất ở chế độ **`DISPLAY` (Offline)** vì lúc tắt Wi-Fi chip chạy mát hơn đáng kể (`~40–50°C`) và nên đặt máy nơi thoáng gió. Chưa xác minh vận hành 24/7 với ngưỡng mới 85°C. Chú ý nguồn điện ổn định và độ thoáng khí.
9. **Tại sao thiết bị tự tắt màn hình hoặc tắt hẳn?**  
   Nếu Web OS vẫn truy cập được, hãy kiểm tra trạng thái bật/tắt LCD, độ sáng và LCD Test trên Dashboard. Nếu LCD và Wi-Fi cùng tắt, để bo nguội trước khi nhấn EN hoặc cấp nguồn lại. Xem [bảo vệ quá nhiệt](#11-bảo-vệ-quá-nhiệt) để phân biệt Deep Sleep với sự cố nguồn.
10. **Có cần nhấn RESET / EN ngay sau khi đổi cài đặt Wi-Fi không?**  
    - Nếu bạn đổi **tên/mật khẩu AP (`HOLOCUBE`)** khi đang trong `CONFIG`: thiết bị sẽ tự áp dụng và khởi động lại Wi-Fi AP mới sau khoảng nửa giây mà không cần nhấn EN (điện thoại của bạn chỉ cần nối lại bằng tên/mật khẩu mới).
