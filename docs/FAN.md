# Quạt tản nhiệt GPIO3 trên N4R2

Thiết kế thử cho quạt 5 V hai dây 30 × 30 × 10 mm trong [tài liệu vỏ](../hardware/enclosure/README.md). Kiểm tra mã quạt, điện áp, dòng khởi động và khả năng điều tốc bằng đóng cắt nguồn trước khi lắp. Không dùng sơ đồ này cho dây điều khiển của quạt PWM bốn dây.

## Đấu nối

Ngắt nguồn trước khi đấu. Dùng chung GND giữa ESP32 và nguồn quạt. Chọn nguồn 5 V đủ dòng cho cả thiết bị và lúc quạt khởi động.

```text
GPIO3 ─── 220 Ω ──┬── Gate    AO3400A
                  │
                 10 kΩ
                  │
GND ──────────────┴── Source

+5 V ─────── (+) Quạt (−) ────── Drain
```

- Điện trở 10 kΩ nối Gate với Source giữ quạt tắt khi reset hoặc Deep Sleep. Điện trở 220 Ω nối tiếp chân điều khiển. Không cấp điện cho động cơ từ GPIO3.
- GPIO3 cũng là chân chọn giao diện JTAG nếu eFuse `STRAP_JTAG_SEL` đã bật. Mạch kéo xuống khi reset sẽ chọn JTAG ngoài qua GPIO39–42 trong trường hợp này. Không cần thay đổi eFuse. Kiểm tra cấp nguồn và nhấn EN sau khi lắp mạch. [Tài liệu Espressif](https://docs.espressif.com/projects/esp-idf/en/v4.4.7/esp32s3/api-guides/jtag-debugging/configure-other-jtag.html)
- Đặt diode Schottky dập xung song song quạt, đầu có vạch (K) về +5 V, đầu còn lại (A) về Drain. Chọn diode đủ dòng và điện áp cho quạt. Đặt mạch gần đầu nối, tách đường dòng quạt khỏi ba dây cảm ứng.
- Đối chiếu ký hiệu G, S, D với [datasheet AO3400A](https://www.aosmd.com/res/datasheets/AO3400A.pdf). Không nối cực âm quạt thẳng xuống GND khi muốn điều tốc.

## Điều khiển tự động

GPIO3 xuất xung 3,3 V tích cực mức cao. LEDC dùng kênh 2, timer 1, 12 bit, thử ở 100 Hz. Đèn nền GPIO7 vẫn dùng kênh 0, timer 0, 12 kHz. N16R8 không cấu hình chân quạt. Không thêm task hay ghi NVS. [FanPolicy.h](../src/FanPolicy.h) chứa các mốc điều khiển.

| Nhiệt độ chip đã lọc | Lệnh điều khiển |
|---|---|
| ≤ 45 °C | Tắt |
| Trên 45 đến dưới 50 °C | Nếu quạt đã chạy thì giữ 40%, nếu đang tắt thì tiếp tục tắt |
| Từ 50 °C | Khi bắt đầu quay, chạy 100% trong một chu kỳ lấy mẫu khoảng 1 giây |
| 50–60 °C sau khởi động | Tăng tuyến tính từ 40% đến 75%, tại 55 °C là 58% |
| 60–70 °C | Tăng tuyến tính từ 75% đến 100%, tại 65 °C là 88% |
| ≥ 70 °C | 100% |

Mỗi giây dùng lại mẫu nhiệt của chip. Nhiệt thô từ 70 °C hoặc mẫu lỗi tạm thời yêu cầu 100% ngay. Khi LEDC không khả dụng, firmware dùng mức bật/tắt. Cơ chế bảo vệ 85 °C thô trên N4R2 vẫn ưu tiên. Khi ngắt nhiệt lúc đang chạy, quạt được yêu cầu chạy hết công suất trong lúc chờ các tác vụ dừng, rồi tắt trước Deep Sleep. Nếu đã quá nóng khi cấp nguồn, thiết bị vào bảo vệ trước khi khởi tạo quạt.

## Nghiệm thu trên bo thật — NOT TESTED

1. Kiểm tra mức Gate khi reset, lúc dưới ngưỡng và khi chạy. Đối chiếu PWM GPIO3 với bảng trên và kiểm tra đèn nền GPIO7 vẫn ở 12 kHz.
2. Kiểm tra quạt tự khởi động và duy trì quay ở 40% qua nhiều chu kỳ. Nếu quạt khựng hoặc đứng, dừng thử và đối chiếu tần số, mức tối thiểu với tài liệu của đúng quạt. [Quạt hai dây](https://www.analog.com/en/resources/analog-dialogue/articles/how-to-control-fan-speed.html) không phản hồi RPM. Phần trăm PWM chỉ biểu thị thời gian cấp điện.
3. Kiểm tra chạm giả, nguồn, LCD và phát video khi quạt khởi động với AP bật và tắt. Chỉ thử ngắt nhiệt bằng bản chẩn đoán trên bo nguội. Không làm nóng bo để ép ngắt.
