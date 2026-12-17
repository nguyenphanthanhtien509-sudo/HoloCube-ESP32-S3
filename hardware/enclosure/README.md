# Vỏ in 3D HOLOCUBE (v2, tản nhiệt thụ động)

Vỏ cho ESP32-S3 SuperMini, module ST7789 1.54" và lăng kính lập phương 30 mm. Kích thước ngoài 38,4 × 50,1 × 21,2 mm, thêm 2 mm chân, chưa tính lăng kính.

![Mặt trước](preview.png)

## Bố cục

| Hướng | Có gì |
|---|---|
| Mặt trước (người xem) | Lăng kính; thành trơn, cảm biến chạm dán phía trong |
| Mặt sau | Lỗ cắm cáp USB-C 13 × 7,5 mm có vát mép ngoài, phía trên là 4 khe thoát gió ngắn |
| Hai bên | Mỗi bên 10 khe thoát gió dọc, nằm sát dưới LCD |
| Trong vỏ, từ dưới lên | Đáy có lưới hút gió → ESP32 + tản nhiệt → LCD trên 4 trụ → nắp có khung lăng kính |
| Mặt đáy | Lưới tròn bắt sẵn 4 lỗ quạt 30 mm; 4 chân có hốc lục giác giữ cọc đồng M2.5 |

Đường gió kiểu ống khói: khí lạnh vào lưới ở đáy, nóng lên khi qua cánh tản rồi bốc lên, tụ dưới bo LCD, sau đó thoát ra các khe cao ở hai bên và phía sau. Khe vào thấp, khe ra cao, nên không cần quạt khí vẫn tự lưu thông. Các khe hai bên tránh 4 trụ góc và nằm ngang tầm tản nhiệt.

USB-C: lỗ đủ rộng cho phần nhựa bọc đầu cáp, loại cao tới khoảng 6,8 mm (phần lỗ dưới tâm cổng bị giới hạn để giữ lại 1,2 mm nhựa ở mép đáy). Mép ngoài vát 0,8 mm nên cắm cáp không cần nhìn cũng dễ tìm lỗ. Cáp có đầu bọc to hơn thì tăng `usb_plug`.

![Mặt sau](preview-back.png)

Cố định: cả vỏ dùng **một loại vít M2.5**, vặn thẳng vào nhựa (lỗ mồi 2,2 mm), không cần đai ốc hay vòng đệm.

- **Nắp:** 4 vít M2.5 × 12 đầu bằng xuyên qua nắp và lỗ LCD, ăn 7,2 mm vào đầu trên của 4 trụ. Nắp tựa lên miệng thành vỏ. LCD nằm trên trụ, mặt kính cách nắp 0,2 mm nên không xê dịch được.
- **Cọc đồng:** vặn từ dưới lên vào đầu dưới của chính 4 trụ đó, không đụng tới vít nắp.
- **Quạt:** 4 vít M2.5 × 16 qua quạt vào 4 trụ trong đáy.

Đường ghép nắp: miệng thành vỏ có một gờ cao 0,8 mm chạy quanh, ăn vào rãnh dưới nắp. Gờ che kín khe giữa nắp và thân, và giữ nắp đúng chỗ khi vặn vít.

Lăng kính: trong khung có 6 gân nhỏ (2 ở mỗi thành bên, 2 ở thành sau), mỗi gân nhô 0,4 mm. Ấn lăng kính xuống, gân hơi bẹp lại và kẹp chặt lăng kính, không còn lắc. Đầu gân vát nên dễ đưa lăng kính vào.

![Mặt đáy](preview-bottom.png)

## File

| File | In | Ghi chú |
|---|---|---|
| `base.stl` / `.3mf` | đáy úp xuống bàn in | Không cần support |
| `lid.stl` / `.3mf` | mặt phẳng úp xuống bàn in | Không cần support |
| `holocube_plate.3mf` | cả bộ trên một bàn in | Dùng **Split to objects** nếu muốn chỉnh riêng từng chi tiết |

Gợi ý: PETG màu đen, layer 0,2 mm, 3 đường viền, infill 20%. Màu đen giúp nền lăng kính tối hơn; PETG chịu nhiệt tốt hơn PLA.

## Vật tư

- 4 vít M2.5 × 12 mm đầu bằng (đầu côn) cho nắp.
- Cảm biến chạm (ví dụ module TTP223) thay cho nút STATUS.
- Tản nhiệt nhôm 9 × 9 × 5 mm và băng keo tản nhiệt.
- Tùy chọn quạt: quạt 30 × 30 × 10 mm (5 V), 4 vít M2.5 × 16 đầu tròn và một cặp đầu cắm 2 chân.
- Tùy chọn kê cao: 4 cọc đồng M2.5 **đực–cái** (đầu ren ngoài dài 5–6 mm), lục giác 5 mm. Lắp quạt thì thân cọc phải dài từ 15 mm.

## Lắp ráp

1. Dán tản nhiệt lên chip ESP32-S3, các khe giữa cánh chạy **từ trước ra sau** để gió đi thẳng tới khe thoát.
2. Lắp ESP32, linh kiện hướng lên, cổng USB-C quay ra sau. Nghiêng bo, đầu USB nhấc cao, luồn mép trước của bo vào dưới 2 gờ chặn ở 2 góc trước. Sau đó hạ đầu USB xuống giữa 2 vấu định vị phía sau, cổng USB-C lọt vào lỗ. Bo bị giữ ở cả 4 phía: gờ trước chặn trượt tới và nhấc lên, thành sau chặn trượt lùi, vấu hai bên chặn lệch ngang. Khi cắm cáp, đầu cáp nằm trong lỗ USB nên đầu sau cũng không nhấc lên được. Lấy ra: nhấc đầu USB lên rồi rút bo về phía sau.

   ![Gờ chặn ESP32](preview-esp-lips.png)
3. Dán mặt cảm ứng của module chạm vào mặt trong thành trước, chính giữa, bằng băng keo 2 mặt mỏng (càng mỏng càng nhạy). Thành PETG 2 mm vẫn chạm được. Nếu không nhạy, tăng độ nhạy trên module hoặc dùng băng keo mỏng hơn.
4. Hàn dây LCD thẳng vào chân, không dùng header cắm, để đủ chỗ trong vỏ. Kiểm tra dây và chân hàn không chạm cánh tản nhôm.
5. Đặt LCD lên 4 trụ, mặt kính hướng lên, hàng chân về phía sau.
6. Đậy nắp, vặn 4 vít M2.5 × 12 từ trên xuống. Lần đầu vặn hơi nặng vì vít tự cắt ren vào nhựa. Dừng khi nắp vừa ép sát miệng thành vỏ, đừng siết thêm để khỏi toét ren.
7. Thả lăng kính qua khung trên nắp cho tới khi chạm mặt kính LCD. Xoay lăng kính trong khung sao cho hình nổi ra **mặt trước**. Khung chỉ có thành sau và hai bên (cao 3 mm), mặt trước để trống để không che hình. Muốn lấy ra, nắm qua 2 rãnh hai bên khung.

Không có lỗ cho nút EN: rút và cắm lại USB cũng mở lại Wi-Fi cấu hình.

### Quạt (tháo lắp được)

Đáy luôn có lưới, nên không lắp quạt vẫn tản nhiệt thụ động bình thường. Bên trong đáy có sẵn 4 trụ ren cố định (lỗ mồi 2,2 mm, sâu 6,5 mm) ngay trên 4 lỗ quạt, nên lắp quạt không cần mở vỏ.

Với quạt 5 V hai dây điều tốc bằng GPIO3, đưa **+5 V và Drain của AO3400A** ra đầu cắm quạt theo [sơ đồ đấu quạt](../../docs/FAN.md). Nối cực âm quạt trực tiếp với GND sẽ khiến quạt chạy liên tục. Luồn hai dây qua lỗ nhỏ cạnh lưới ra ngoài, gắn đầu cắm 2 chân và đánh dấu cực tính. Lúc chưa dùng quạt, nhét đầu cắm vào trong vỏ.

Lắp quạt:

1. Áp quạt vào mặt dưới đáy, **mặt có nhãn hướng lên** để quạt thổi vào trong vỏ.
2. Vặn 4 vít M2.5 × 16 từ dưới lên, xuyên qua quạt vào trụ ren. Lần đầu vặn hơi nặng vì vít tự cắt ren vào nhựa.
3. Cắm dây quạt vào đầu cắm chờ sẵn.
4. Lắp 4 cọc đồng dài từ 15 mm để quạt không chạm bàn.

Tháo quạt: tháo 4 vít và rút đầu cắm. Ren nhựa chịu được vài chục lần tháo lắp; đừng siết quá chặt.

### Cọc đồng kê cao

Cọc gắn từ bên ngoài, không cần mở nắp: vặn đầu ren ngoài của cọc **đực–cái** từ dưới lên qua lỗ chân, vào lỗ mồi ở đầu dưới trụ. Thân lục giác lọt vào hốc nông 1,5 mm ở chân. Siết bằng tay hoặc cờ lê 5 mm, vừa chặt là dừng.

Bỏ cọc: vặn ra. Đáy đứng trên 4 chân 2 mm. Đầu dưới cọc có ren trong, có thể bắt thêm chân cao su.

Ren ngoài của cọc phải dài 5–6 mm: dài hơn thì chạm đầu vít nắp đi xuống trong cùng lỗ.

## Chế độ xem

Mở `holocube_case.scad` bằng OpenSCAD, bỏ chọn **View → Hide Customizer** để hiện bảng **Customizer**, rồi chọn trong mục **Chế độ**:

| Chế độ | Hiển thị |
|---|---|
| Assembly | Cả bộ đã lắp, kèm linh kiện |
| Exploded View | Các tầng tách rời theo chiều lắp; chỉnh khoảng cách bằng `explode` |
| Individual Part | Một chi tiết, chọn ở `single_part` |
| Cross Section | Cắt đôi để xem bên trong; chọn hướng `section_axis` và vị trí `section_at` |
| Print Layout | Các chi tiết xếp trên bàn in |
| Electronics Only | Chỉ ESP32, tản nhiệt, LCD và lăng kính |

Bỏ chọn `show_electronics` để ẩn linh kiện. Chọn `show_fan` và `show_standoffs` (mục **Đáy: quạt và cọc đồng**) để xem thử khi lắp quạt và cọc. Linh kiện, quạt và cọc chỉ là mô hình gần đúng để xem, không xuất ra STL.

| Exploded View | Cross Section |
|---|---|
| ![Exploded](preview-exploded.png) | ![Section](preview-section.png) |

## Chỉnh kích thước

Mở `holocube_case.scad` bằng OpenSCAD (F5 để xem, xoay bằng chuột), sửa tham số ở đầu file, rồi xuất lại:

```powershell
$o = "C:\Program Files\OpenSCAD\openscad.exe"
foreach ($p in 'base','lid') {
  foreach ($ext in 'stl','3mf') { & $o -D "part=`"$p`"" -o "$p.$ext" holocube_case.scad }
}
& $o -D 'part="plate"' -o holocube_plate.3mf holocube_case.scad
```

Nên đo lại bằng thước kẹp trước khi in:

| Tham số | Mặc định | Đo gì |
|---|---|---|
| `lcd_aa_center_y` | 22,0 | Từ mép bo LCD phía hàng chân tới tâm vùng sáng. Sai thì lăng kính lệch khỏi hình |
| `lcd_hole_inset` | 2,7 / 2,2 | Tâm lỗ vít tới cạnh bên / cạnh đầu của bo LCD |
| `lcd_glass_h` | 1,5 | Từ mặt trên bo LCD tới mặt kính |
| `esp_lift` | 0 | Kê cao bo ESP32 nếu có dây hàn ở mặt dưới |
| `esp_chip_y` | 13,0 | Từ mép có cổng USB tới tâm chip ESP32, để lưới đáy nằm đúng dưới chip |
| `heatsink` | 9 / 5,5 | Cạnh và chiều cao tản nhiệt, tính cả băng keo |
| `cube_size` | 30,0 | Cạnh lăng kính |
| `fit` | 0,3 | Tăng nếu bo bị chật |
| `cube_rib` | 0,4 | Gân kẹp lăng kính nhô bao nhiêu. Lăng kính còn lỏng thì tăng lên 0,5–0,6; ấn không vào thì giảm |
| `lcd_glass_gap` | 0,2 | Khe giữa mặt kính LCD và nắp. Đặt nắp lên chưa vặn vít mà nắp cập kênh, không nằm phẳng trên miệng vỏ, thì tăng lên 0,4 |
| `tongue_fit` | 0,15 | Khe hở giữa gờ và rãnh nắp. Nắp đậy không vào thì tăng lên 0,25 |
| `fan_y` | 25,0 | Từ mép sau vỏ tới tâm quạt |
| `fan_hole_pitch` | 24 | Khoảng cách tâm 2 lỗ vít quạt |
| `screw_pilot` | 2,2 | Lỗ mồi M2.5 ở trụ LCD và trụ quạt. Vít vặn quá nặng thì tăng lên 2,3; lỏng hoặc toét ren thì giảm 2,1 |
| `esp_pcb_t` | 1,0 | Độ dày bo ESP32. Gờ chặn chừa thêm 0,2 mm |
| `lip_over` | 0,6 | Gờ chặn trùm lên mép trước bo bao nhiêu. Phải nhỏ hơn khoảng cách từ mép tới pad chân cuối |
| `usb_plug` | 13 / 7,5 | Rộng và cao phần nhựa bọc đầu cáp USB-C bạn dùng, cộng 0,5 mm |
| `vent_pitch` | 3,0 | Khoảng cách giữa các khe thoát gió |
| `standoff_af` | 5,0 | Cạnh đối cạnh thân lục giác của cọc đồng |
| `standoff_seat` | 1,5 | Hốc lục giác ở chân giữ thân cọc |

Khi xuất, OpenSCAD in dòng `Lid screws: M2.5 countersunk x ...` cho biết chiều dài vít nắp phù hợp sau khi đổi tham số.

Số mặc định lấy từ bản vẽ và ảnh của nhà bán, chưa đo trên linh kiện thật. Nên in nắp trước (khoảng 20 phút) để thử độ khớp với LCD và lăng kính.
