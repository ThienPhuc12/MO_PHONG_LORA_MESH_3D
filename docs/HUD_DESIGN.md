# Kế hoạch HUD desktop

Mục tiêu là giữ bản đồ và đường truyền quan sát được trong khi cấu hình node và đọc số đo. Dùng lớp điều khiển nổi kiểu macOS cho ứng dụng React, giao diện tối theo yêu cầu. Đây là lựa chọn thiết kế cho web. Các màu dưới đây là token riêng của dự án.

## Token trước triển khai

Tỷ lệ đo theo WCAG 2.x bằng `.agents/skills/apple-design/scripts/contrast.mjs`. Lớp kính dùng `rgba(16,27,42,.91)`, mờ 24 px. Kiểm tra trên nền sáng nhất làm tròn lên `#26303e` để mô phỏng trường hợp sét đánh sau kính. Mục tiêu 7:1 cho chữ nhỏ và số liệu, 4.5:1 cho mọi chữ, 3:1 cho chỉ dấu điều khiển.

| Công dụng | Tiền cảnh | Nền | Tương phản | Mức cho chữ thường |
|---|---|---|---:|---|
| Nhãn chính | #f5f9ff | #101b2a | 16.40:1 | AAA |
| Nhãn phụ | #c0cfe1 | #26303e | 8.42:1 | AAA |
| Tương tác | #60e3ff | #26303e | 8.85:1 | AAA |
| Nút gửi | #061a27 | #60e3ff | 11.76:1 | AAA |
| Lỗi | #ff949c | #26303e | 6.33:1 | AA |
| Đang hoạt động | #73efbe | #26303e | 9.41:1 | AAA |
| Cảnh báo | #ffca7a | #26303e | 8.88:1 | AAA |
| Viền cần phân biệt | #7995af | #26303e | 4.27:1 | Phi văn bản |
| Phân đoạn đã chọn | #f5f9ff | #264760 | 9.23:1 | AAA |

- Chữ hệ thống `-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`. Dùng rem tương ứng 12–13 px cho chú thích, 14 px cho điều khiển, 16–20 px cho giá trị và tiêu đề. Số liệu dùng `tabular-nums lining-nums`. Biểu tượng Lucide đi cùng nhãn hoặc tên truy cập.
- Lưới 4 px, các khoảng 4, 8, 12, 16, 20 và 24 px. Mục tiêu 44 px cho thao tác chính và cảm ứng, tối thiểu 28 px cho nút phụ desktop. Trạng thái chọn có hình nền và thuộc tính truy cập. Hỗ trợ bàn phím, giảm chuyển động, giảm trong suốt và tăng tương phản.
- Kính cho thanh trên, Dock và điều khiển camera. Dùng mặt tối ổn định cho nội dung số liệu, Inspector và log. Khi thu hẹp cửa sổ, thu bảng bên, giữ các công cụ có thể tiếp cận. Camera tính lại khoảng nhìn theo vùng trống. Kiểm tra ở 1280 × 720 và chiều rộng 390 px.

## Trình tự ECC

1. Kiểm thử cấu hình từng node, bộ đếm theo ID ứng dụng, sự kiện RF, hàng đợi, cache và kịch bản.
2. Bổ sung dữ liệu từ Worker, chạy hai kịch bản A/B cùng đầu vào và thời gian. Sau đó ghép thanh nổi, Dock, Inspector và ngăn telemetry.
3. Tự rà soát từ khả năng truy cập, quy ước desktop, bố cục và vật liệu đến phản hồi thao tác. Chạy TypeScript, Vitest, build và kiểm tra bản production trong trình duyệt.

Tham chiếu HIG cục bộ của Apple Design trong `.agents/skills/apple-design/references/hig/` gồm `designing-for-macos.md`, `layout.md › Visual hierarchy`, `typography.md › Ensuring legibility`, `color.md › Best practices`, `dark-mode.md › Dark Mode colors`, `materials.md › Liquid Glass`, `liquid-glass.md › The two layers`, `accessibility.md › Vision, Mobility`, `buttons.md › Best practices`, `toolbars.md` và `sidebars.md`. Quy ước web theo `web-build.md`, `cross-platform.md` và `tokens.md`.

## Design review — LORA MESH SIMULATION TP

### Tóm tắt

Đánh giá nội bộ theo Apple Design ở mức **Tốt**. Người dùng có thể chọn một gói, đối chiếu đường vàng trên địa hình với từng chặng trong log và kiểm tra Path Cache đồng thời. Phạm vi rà soát gồm tương phản, quy ước desktop, bố cục, tương tác và nội dung ở những kích thước đã đo. Chưa đánh giá toàn diện WCAG bằng trình đọc màn hình.

### Các vấn đề nghiêm trọng đã sửa

- **Vùng bấm trên màn hẹp.** Ở 390 × 844, trước khi sửa, header chiếm 174 px và đồng hồ che hàng tốc độ. Theo `accessibility.md › Mobility` và `layout.md › Visual hierarchy`, các điều khiển cần giữ được khả năng thao tác khi kích thước thay đổi. Đã chỉnh khoảng cách của header, gom hai nhóm nút vào hàng thứ hai. Đo lại header 110 px, khoảng cách tới đồng hồ 14 px. Cả 35 điều khiển hiển thị ở trạng thái ban đầu có cạnh ngắn nhất từ 44 px trở lên.

### Cải tiến đã kiểm tra

- **Cao · Nhãn 3D.** Bố trí chỉ đẩy nhãn lên trên từng khiến một số node khuất sau thanh công cụ trong kịch bản 30 node. Theo `layout.md › Visual hierarchy`, nội dung chính cần dễ quan sát. Đã kiểm tra vị trí cả hai phía, lệch ngang khi cần và nối nhãn với điểm đặt. Đo khung bao ở 1280 × 720, không nhãn nào trong 6 node mặc định hoặc 30 node Burst giao với khung bảng và thanh điều khiển ở góc nhìn ban đầu.
- **Trung bình · Chi tiết gói.** Ở 1440 × 900, bảng log mở rộng từng lấn 11 px vào cụm camera. Theo `toolbars.md › Best practices`, các lệnh liên quan cần dễ truy cập. Sau khi dành hai cột cho cụm điều khiển và giới hạn chiều cao bảng, cụm kết thúc tại y = 195 và log bắt đầu tại y = 238, cách 43 px. Ở 1280 × 720 khi tạm dừng, khoảng cách đo lại là 23 px.
- **Trung bình · Đọc nhật ký.** Các dòng mới có thể đẩy lệch dòng đang đọc. Đã giữ vị trí cuộn khi con trỏ nằm trong danh sách, xử lý lựa chọn theo ID sự kiện và lưu đường thực tế theo lần phát. Đối chiếu luồng PATH 01 → 03 → 05 với hash 3 trong Inspector. Ở 390 × 844, cả 6 nhãn nằm ngoài bảng chi tiết khi mở log hoặc Inspector.

### Điểm nên giữ

- **Màu và vật liệu.** Đo lại bằng `contrast.mjs` với ngưỡng riêng 7, 4,5 và 3 cho các hàng trong bảng token. Hai phối màu bổ sung trên dòng được chọn `#264760` gồm chữ tương tác 6,47:1 và báo lỗi 4,63:1, đều đạt AA cho chữ thường. Kính đặt ở thanh điều khiển, số liệu dùng nền đặc theo `materials.md › Liquid Glass` và `liquid-glass.md › The two layers`. Lỗi có cả nhãn chữ. Nút đang chọn có nền và `aria-pressed`.
- **Kiểu chữ và khoảng cách.** Số liệu dùng chữ số có chiều rộng cố định theo `typography.md › Ensuring legibility`. Ở 1280 × 720, lề hai bên 16 px, thanh trên cao 60 px, cách Inspector 12 px. Dock cao 74 px, nút cao 60 px. Cạnh ngắn nhất trong 52 điều khiển desktop đo được là 28 px ở thanh trượt. Những kích thước này là lựa chọn của dự án.
- **Tương tác và nội dung.** Đã thử thay SF, áp dụng cho mọi node, đổi vai trò theo giao thức, tắt và bật lại nguồn, nạp Burst, xóa bản đồ rồi đặt Gateway, gửi A/B, mở ngăn gói và đối chiếu route. Lượt gửi 20 B từ 01 tới 05 trên địa hình mặc định cho PDR 100% ở cả hai vế, độ trễ 208,8 ms ở MeshPhyr và 226,1 ms ở Meshtastic. Đây là kết quả một lần mô phỏng với seed 42.

### Ghi chú nền tảng

Desktop Web dùng React, DOM và canvas WebGL 2. Trên cửa sổ hẹp, hai bảng dùng chung phần dưới, Dock cuộn ngang. Tùy chọn giảm chuyển động của hệ điều hành tắt chuyển động CSS và chớp sáng của sét, giữ sự kiện RF trong Worker. Tùy chọn tăng tương phản hoặc giảm độ trong suốt dùng mặt đặc khi trình duyệt hỗ trợ. Mốc đo áp dụng cho các góc nhìn nêu trên. Người dùng vẫn có thể dịch camera đưa node ra ngoài màn hình hoặc dưới bảng.

### Bổ sung A/B Arena

Đường A liền xanh, đường B đứt tím, có cả chữ A/B trên nhãn và số liệu. Đo bằng `contrast.mjs` trên nền biểu đồ `#142438` cho nhãn A `#75c4ff` đạt 8,29:1 và B `#d4aaff` đạt 8,21:1. Bảng HTML bên dưới lặp lại các giá trị tại thời điểm đo bằng chữ. Trên 1280 × 720, sau khi xoay từ B và zoom từ A, sáu cặp nhãn tương ứng cách nhau 640 px theo chiều ngang và 0 px theo chiều dọc. Ở 390 × 844, A ở trên, B ở dưới và bốn biểu đồ cuộn theo một cột. Xem [quy ước so sánh](AB_ARENA.md).

## Design review · LORA MESH SIMULATION TP trên desktop

### Tổng kết

**Tốt.** Bản đồ là vùng làm việc chính. Dấu hiệu nhận biết A/B là hai đường truyền nét liền và nét đứt cùng nhãn A/B. Các kiểm tra bên dưới áp dụng cho bản production tại 1366 × 768, 1440 × 900 và 1920 × 1080 CSS px.

### Vấn đề nghiêm trọng đã sửa

- **Tương phản nhãn mất nguồn.** Chữ trên nền bán trong suốt cũ đạt 4,18:1 khi lớp sau sáng trắng. Có thể khó đọc đúng thời điểm sét đánh.
- **Cơ sở.** `accessibility.md › Vision` trong Apple Design nêu “Strive to meet color contrast minimum standards.”
- **Thay đổi.** Dùng `--dim` trên `#282d34f2` ở `.marker.off`. Đo lại bằng `contrast.mjs` với nền trắng phía sau và alpha 242/255 được 7,48:1. Bổ sung nền cho chữ N của la bàn và tăng tương phản viền trạng thái chọn cùng rãnh thanh trượt.

### Cải tiến đã kiểm tra

- **Trung bình.** Khi mở đồng thời A/B, tạm dừng, bão và Telemetry, góc nút sét từng lấn 4 px vào đồng hồ.
- **Cơ sở.** `accessibility.md › Mobility` nêu “Consider spacing between controls as important as size.”
- **Thay đổi.** Dùng hàng và cột CSS Grid cùng cụm camera. Đo khoảng trống dọc với đồng hồ được 5, 5 và 4 px theo thứ tự ba kích thước trên. Khoảng cách ngang với camera là 8 px. Cả ngăn số liệu và ngăn gói đều đạt.

### Điểm nên giữ

| Trạng thái sau khi bố cục ổn định | 1366 × 768 | 1440 × 900 | 1920 × 1080 |
|---|---:|---:|---:|
| Điều khiển có thể thấy ở cảnh mặc định | 52 | 52 | 52 |
| Điều khiển thấy ở A/B, bão, dừng, mở Inspector và Telemetry | 65 | 65 | 65 |
| Điều khiển bị che ở tâm trong hai trạng thái trên | 0 | 0 | 0 |
| Nhãn bị bảng che trong preset 30 node, chia đôi ở góc mặc định | 0/60 | 0/60 | 0/60 |
| Cạnh ngắn nhất đo ở HUD mặc định | 28 px | 28 px | 28 px |

Đối chiếu khung chữ, vùng bấm, chiều rộng cuộn và hình chụp ở các trạng thái chọn giao thức, cấu hình RTOS, trạng thái thiết bị, gửi tin, nạp kịch bản, nhập DEM, xác nhận xóa, trợ giúp, LOS, xem chi tiết gói, chồng lớp và đối chuẩn. Kiểm tra riêng chữ bên trong nhãn vì nét nối tới node cố ý kéo dài bên ngoài nút. Ở độ cao 768 px, phần nhật ký dài cuộn trong bảng. Điều khiển nền bị khóa khi hộp thoại mở là hành vi dự kiến.

Các cặp màu chữ kiểm tra thêm gồm trắng trên nền DROP 12,30:1, DIRECT 5,52:1, PATH 6,34:1 và chữ chính trên nền nút đang nhấn 7,06:1. Đây là kiểm tra từng trạng thái trên một trình duyệt desktop, chưa phải chứng nhận WCAG cho toàn bộ sản phẩm.
