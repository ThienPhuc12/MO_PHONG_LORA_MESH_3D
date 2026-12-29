# RF

Xem [công thức, giả định và ví dụ ghép các hàm](../../../../docs/RF_PHYSICS_MODEL.md) và [bộ kiểm thử RF](../../tests/rf.test.ts).

- `loraAirTime.ts` tính thời lượng từ số byte đã đóng gói và năng lượng từng trạng thái radio.
- `propagation.ts` lấy cao độ theo mét từ callback hoặc lưới DEM/DSM và tính FSPL, Fresnel, nhiễu xạ.
- `weatherModel.ts` tách suy hao dọc đường truyền khỏi nhiễu tại bộ thu. Seed và thời gian đến từ nơi gọi.
- `receiver.ts` tính công suất, độ nhạy và kết quả nhận cho các gói đến cùng một bộ thu.

Tọa độ chuẩn hóa của bản xem trước chưa có tỉ lệ mét. Không đưa trực tiếp các tọa độ này vào mô hình.
