# Phục hồi tuyến khi mất điện

Trong **LORA MESH SIMULATION TP**, chọn giao thức rồi mở **Kịch bản → Đứt Repeater tự phục hồi**. Mở **Gói tin** để xem lịch sử và **Inspector → Trạng thái** để xem bộ nhớ hiện tại của nút. Trong A/B, hai bên nhận chung lịch. Nhật ký của cả hai nằm trong báo cáo JSON hoặc CSV.

## Phép thử trên bản đồ thung lũng

Seed 42, SF7, BW 125 kHz, CR 4/5, 921,4 MHz, 14 dBm, gain 2 dBi, trời nắng. Node 01 và 05 ở hai bên núi. **03 và 04 đều có điện từ đầu**. Kịch bản chỉ tắt 03. Mọi tuyến đều phải được học từ các gói qua kênh RF. Việc tắt 03 ngắt ngay TX của nó và hủy các công việc chờ của phiên cũ. Nút khác vẫn giữ bộ nhớ cục bộ cho tới khi giao thức tìm được bằng chứng để đổi tuyến.

Số liệu dưới đây lấy từ DES của từng phiên đơn, tính theo ms kể từ đầu phiên, làm tròn tới 0,1 ms. `DELIVERED` là lúc ứng dụng ở đích nhận lần đầu. Một lần thu RF, ACK hoặc lần thử lại không tự tăng bộ đếm giao thành công.

| Chế độ | Lần đầu đến 05 | Quan sát sau khi 03 tắt | Lần tiếp theo đến 05 | Đã giao / yêu cầu |
|---|---:|---|---:|---:|
| MeshPhyr | 743,4 | 3 retry DIRECT, FLOOD ở 14.606,0. 01 lưu tuyến qua 04 ở 14.985,0 và 05 đồng bộ ở 15.100,5 | 14.783,7 | 2/2 |
| Meshtastic | 765,9 | 4 lượt ưu tiên 03 gồm lần đầu, lượt 5 FLOOD ở 23.971,5. ACK về giúp 01 học 04 ở 24.586,8 | 24.367,4 | 2/2 |
| MeshCore | 798,4 | Client thử DIRECT hai lượt, xóa path rồi FLOOD ở 7.361,6. PATH đồng bộ về 05 ở 8.751,5 | 7.698,0 | 2/2 |
| LoRaMesher | 15.114,7 | Gói thứ hai trong Q_SP đã mang next hop 03. Vector mới giúp 01 đổi sang 04 ở 21.639,3. Gói thứ ba sử dụng 04 | 71.614,7 | 2/3 |
| LoRa P2P | — | Đường thẳng 01 → 05 không đủ SNR. Không có chuyển tiếp | — | 0/2 |

Lịch ngắn gửi ở 550 và 2.600 ms, tắt 03 ở 2.200 ms. Khi có LoRaMesher ở một trong hai bên, lịch chung dành thời gian cho trao đổi bảng định tuyến. Gửi ở 12.500, 20.500 và 66.600 ms, tắt 03 ở 20.100 ms. Gói cuối là một yêu cầu mới. Thời điểm nó đến **không phải** thời gian hội tụ. Dùng cùng một lượt A/B khi cần so sánh định lượng. Các tỉ lệ nhỏ này chỉ kiểm tra hành vi của kịch bản.

## Cơ sở đối chiếu

Đường dẫn trong bảng tính từ `references/` trên máy phát triển. Xem [đặc tả và phiên bản](PROTOCOL_SPECS.md) cùng [các giả định của DES](DES.md). Kho Git và gói Pages không chứa các thư mục nguồn tham chiếu.

| Nguồn | Ký hiệu và hành vi được kiểm tra |
|---|---|
| `Meshtatic/firmware-develop/src/mesh/NextHopRouter.cpp` L117–180, 189–243, 269–300, 488–595, `NextHopRouter.h` L111–120 | `sendWithNextHop`, `shouldFilterReceived`, `sniffReceived`, `perhapsRebroadcast` và `doRetransmissions`. DIRECT ở đây là ưu tiên một next hop. Nút nguồn unicast có ACK mặc định tối đa 5 lượt. Nút trung gian có next hop và thỏa điều kiện thử tối đa 3 lượt tính cả lượt đầu. Lượt cuối xóa ưu tiên và flood. |
| `Meshtatic/firmware-develop/src/mesh/PacketHistory.cpp` L159–208, 511–559, `ReliableRouter.cpp` L66–111, 177–199 | `checkRelayers`, `perhapsGenerateImplicitAckForOwnOverheard`. Phải có lịch sử chuyển tiếp phù hợp và byte nhận dạng duy nhất để học chặng. `IMPLICIT_ACK` dừng phát lại tại nguồn khi nghe bản sao. ACK từ đích được ghi riêng. |
| `Meshtatic/firmware-develop/src/mesh/RadioLibInterface.cpp` L801–821, `RadioInterface.cpp` L856–947, `../modules/RoutingModule.cpp` L80–96 | `clampToLateRebroadcastWindow` dùng bản gốc đang chờ cùng SNR của nó. `getTxDelayMsecWeighted` ưu tiên ROUTER. `getHopLimitForResponse` dùng hop đã đi và giới hạn ở đích. |
| `Meshcore/MeshCore-main/src/helpers/BaseChatMesh.cpp` L41–55, 225–243, 316–352, `src/Mesh.cpp` L88–115, 155–168, 433–469 | `sendAckTo`, `onContactPathRecv`, `onAckRecv` và `handleReturnPathRetry`. Lưu PATH hợp lệ kể cả khi host đã hết giờ. PATH đến qua FLOOD dẫn đến PATH đối ứng sau 500 ms. Nếu chỉ mất chiều về và ACK về bằng FLOOD, gửi lại PATH qua DIRECT sau 3.000 ms khi còn đường đi. |
| `Meshcore/meshcore_py-main/src/meshcore/commands/messaging.py` L103–165 | `send_msg_with_retry` trên client đặt tối đa 3 lượt, tối đa 2 FLOOD và `flood_after=2`. Khớp ACK theo lượt, dùng thời gian chờ đầu tiên nhân 1,2. Tắt `meshCore.clientRetry` để thử riêng firmware. |
| `LoRaMesher-main/src/protocols/lora_mesh/services/network_service.cpp` L664–672, 982–997, 3247–3259, `src/types/configurations/protocol_configuration.hpp` L637–642 | `ScheduleRoutingMessageExpectations`, `SetLinkQualityParams`. Cấu hình mặc định 0,30 nhân 256 và ép kiểu nguyên thành 76. Ngưỡng 10 vòng thiếu, 2 lần xác nhận khi kích hoạt lại đường dài hơn. |
| `LoRaMesher-main/src/protocols/lora_mesh/routing/distance_vector_routing_table.cpp` L551–656, 659–975, `src/types/protocols/lora_mesh/network_node_route.cpp` L15–103, 151–190 | `UpdateLinkStatistics`, `ProcessRoutingTableMessage` và `CalculateRouteCost`. Mất quảng bá làm giảm chất lượng ngay cả khi nút đó không trở lại. Có thể chọn tuyến rẻ hơn trước ngưỡng 10. Khi chạm ngưỡng, ngưng dùng cả các tuyến còn phụ thuộc nút đó. Không tự phát lại DATA. |
| `MeshPhyr/seminar_loramesh_11_1.pptx` slide 7–13 | AT_REQ và AT_RESP ghi hai đường độc lập. Trong lần đầu 01 đi qua 03, chiều ngược qua 04. DIRECT PATH đồng bộ cho đích. Khi mất hồi đáp, giữ Tag, Time lần lượt 1, 4, 7, 10, rồi 13 với FLOOD, Hop 0 và Path rỗng. Repeater DIRECT chỉ xử lý hash đầu, bỏ đúng một byte. |

## Tái kiểm tra và giới hạn

Chạy `npm test -- src/tests/recovery.test.ts src/tests/protocols.test.ts` trong `web-app/`. [Các ca mất nguồn](../web-app/src/tests/recovery.test.ts) kiểm tra cả mất điện giữa TX, khởi động lại, đích mất cache chiều về, đường nhiều repeater, byte định danh trùng, không có đường dự phòng, im lặng đủ 10 vòng TDMA và A/B. Bộ [test giao thức](../web-app/src/tests/protocols.test.ts) kiểm tra thêm queue, vai trò, MTU, dedup và retry.

`[ASSUMPTION - NEEDS VERIFICATION]` Đây là mô hình mức gói. Chưa đo với bo mạch và chưa mô phỏng đầy đủ quá trình JOIN, bầu quản lý TDMA, NodeDB, protobuf, mật mã và đồng hồ phần cứng. MeshPhyr dựa vào Seminar 1. Timeout, kích thước hàng đợi và cách xử lý khi chưa có đường ngược cần đối chiếu firmware. Các phép đo RF phụ thuộc địa hình, công suất, nhiễu và cấu hình được chọn.
