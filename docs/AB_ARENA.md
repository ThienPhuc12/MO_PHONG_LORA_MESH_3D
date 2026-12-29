# A/B Arena

## Chạy một phiên

1. Mở **So sánh A/B**. Chọn A ở thanh trên và B ở thanh thứ hai. Hãy chọn cả hai trước khi gửi. Đổi công nghệ, bản đồ, vị trí, vai trò hoặc thông số sẽ khởi tạo lại hai Worker. Các lệnh thủ công của phiên cũ không được phát lại.
2. Chọn **Kịch bản** hoặc **Gửi gói**. Có thể thay đổi thời tiết, tạo xung sét, tắt hoặc bật node và chạy Burst trong phiên. Kịch bản có lịch tự động, thay thế địa hình và các node đang chỉnh. Kịch bản đứt Repeater giữ cặp công nghệ đã chọn.
3. **Chia đôi** đồng bộ vị trí camera, hướng nhìn và tâm xoay từ bên đang thao tác. A bên trái và B bên phải. Ở cửa sổ rộng tối đa 760 px, A ở trên và B ở dưới. **Chồng lớp** dùng một địa hình. Đổi cách hiển thị đặt lại góc máy và giữ thời gian, số liệu, tuyến lẫn lịch sự kiện.
4. **Đối chuẩn** mở bốn biểu đồ cập nhật theo thời gian mô phỏng. Nút tạm dừng trong bảng dừng cả hai bên. Để lấy JSON và CSV ở cùng một mốc, tạm dừng trước khi bấm lần lượt hai nút. Nên chờ hết thời gian retry và xử lý hàng đợi nếu muốn đo kết quả cuối. Với LoRaMesher, cần dành thời gian cho quảng bá tuyến nếu mục tiêu là đo mạng đã hội tụ.

## Kiểm soát đầu vào và sai số

- [Cấu hình](../web-app/src/store/arena.ts) dùng chung lưới cao độ, tòa nhà, lớp phủ, thứ tự node, tọa độ, chiều cao cột, nguồn ban đầu, modem, công suất, gain và Network ID. Seed mô phỏng là 42. Lịch chớp dùng Mulberry32 với seed 729, chỉ sinh một lần cho cả cặp. Nhiễu theo liên kết, thời tiết và số thứ tự xung được xác định trong [RadioMedium](../web-app/src/engine/sim/medium.ts). Hai giao thức có lịch phát khác nhau có thể gặp những phần khác nhau của cùng cơn bão.
- Quy ước của phiên là **RF chung**. Khi hai công nghệ khác nhau, B dùng vai trò tương ứng với nhóm chuyển tiếp của A và tham số giao thức mặc định của B. LoRa P2P luôn truyền một chặng. Các vai trò đặc thù không có ánh xạ tương đương hoàn toàn. Khi hai công nghệ trùng nhau, cả hai dùng cùng toàn bộ cấu hình để kiểm tra tái lập. Không suy rộng kết quả một seed thành kết luận chung về firmware.
- [Bộ điều phối](../web-app/src/scene/playback.ts) gửi cùng danh sách lệnh theo thứ tự và mốc ms. [PairedRun](../web-app/src/scene/comparison/match.ts) ghép các lô đã xử lý xong, chỉ công bố hai kết quả khi cùng mốc. Cỡ lô Worker và tốc độ khung hình không xác định khoảng lấy mẫu. Lệnh thủ công ghi theo đồng hồ mô phỏng tại lúc thao tác.
- Nét liền xanh cho A, nét đứt tím cho B. Các đường lưu lại là các chặng RX thành công của lượt gửi dữ liệu hoặc Burst mới nhất. Bỏ qua nút chỉ nghe ngoài tuyến và ẩn các cạnh qua nút đang tắt. Nhánh có lần thu đến đích đậm hơn. Đây là dấu vết ở tầng thu, còn giao tin ứng dụng cần qua xử lý giao thức. Lớp B nâng nhẹ cung để thấy cả hai khi cùng tuyến. Hai đầu mút và phép tính RF giữ nguyên. Hiển thị tối đa 96 cạnh mỗi bên, ưu tiên đường tới đích, cùng tối đa 38 hiệu ứng gần nhất mỗi lớp. Inspector và Gói tin theo A. Nhật ký xuất giữ đủ cả A và B.

## Cách đọc bảng

| Chỉ số | Quy ước |
|---|---|
| PDR | 100 × số ID tin ứng dụng giao ít nhất một lần / số tin khởi tạo. Tin đang bay vẫn có trong mẫu số. Đơn vị chênh lệch là điểm phần trăm. |
| Độ trễ | Trung bình từ lúc khởi tạo đến lần giao đầu tiên, tính trên các tin đã giao. Nếu hai bên giao số tin khác nhau, cần xem kèm PDR. |
| Tổng lượt phát RF | Đếm mọi TX_START, kể cả chuyển tiếp, thử lại và điều khiển. Trường overhead riêng đếm các lượt ngoài phát dữ liệu lần đầu. |
| Điện lượng mỗi node | Tổng mAh của các radio chia số node lúc bắt đầu, gồm cả thời gian ngủ. Dòng TX 118 mA, RX 5,3 mA, SLEEP 0,001 mA là giả định cố định. Không đo MCU hay pin thực tế. |

Biểu đồ dùng mẫu tích lũy mỗi 250 ms và mốc cuối. Với phiên dài, đường vẽ lấy thưa còn khoảng 240 điểm. Bảng dùng giá trị chưa làm tròn để tính A trừ B. PDR cao hơn hoặc chi phí thấp hơn được đánh dấu theo từng hàng. Dấu gạch ngang biểu thị thiếu mẫu. Ít lượt phát hơn cũng có thể do không giao được tin. Không có điểm thắng chung.

## Dữ liệu xuất và tái lập

[report.ts](../web-app/src/scene/comparison/report.ts) tạo báo cáo phiên bản `lora-mesh-arena/ab/1` trên máy. JSON lưu môi trường, lưới địa hình, cấu hình thô `engineInputs`, bảng thông số `parameters`, các lệnh `inputs`, mẫu, số tổng hợp và luồng `events.A`, `events.B` đầy đủ đến mốc `atMs`. Lệnh đặt trước có thể nằm sau mốc xuất. Các lệnh thực hiện lúc dừng có cùng thời gian nhưng khác nhóm và thứ tự. Hàm `replayReport(report, 'A')` hoặc `replayReport(report, 'B')` có thể dùng trong TypeScript để đối chiếu log từ báo cáo JSON tin cậy cùng phiên bản engine.

CSV dùng UTF-8 BOM và một bảng chữ nhật. Lọc `record` theo `node`, `settings`, `input`, `sample`, `summary` hoặc `event`. Các hàng `grid`, `raster` và `building` lưu thông tin địa hình. Để theo dõi từng chặng, lọc `side` rồi ghép TX và RX bằng `txId`. Trên hàng RX, `peerId` là node phát và `nodeId` là node thu. `trace` lưu chuỗi ID. `pathLossDb` đã gồm `diffractionDb`. Tin có ký tự mở đầu giống công thức bảng tính được thêm dấu nháy đơn trong CSV. JSON giữ nguyên nội dung.

Hai log và mẫu nằm trong RAM đến khi kết thúc phiên. Thời gian chạy, mật độ phát và kích thước DEM làm thay đổi bộ nhớ cần dùng. Hãy xuất trước khi đổi cấu hình. Báo cáo có thể chứa nội dung tin nhập thủ công và địa hình riêng, cần kiểm tra trước khi chia sẻ.

[Kiểm thử](../web-app/src/tests/comparison.test.ts) bao gồm hai công nghệ giống nhau, lô Worker không cân, seed, sai khác mốc thời gian, bật tắt nguồn khi tạm dừng, trace sau lần gửi lỗi, hai định dạng xuất và chạy lại JSON.
