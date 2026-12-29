# Mô phỏng sự kiện rời rạc

[Simulator](../web-app/src/engine/sim/index.ts) chạy trên TypeScript ES2022 thuần. Bộ mô phỏng dùng [đặc tả đã kiểm toán](PROTOCOL_SPECS.md) và [mô hình RF](RF_PHYSICS_MODEL.md). Đây là mô phỏng hành vi gói tin, không chạy firmware hay tạo bản mã trên sóng. Các giá trị chưa được xác định trong mã nguồn hoặc Seminar 1 được liệt kê riêng ở cuối.

## Chạy lại kịch bản MeshPhyr

Ví dụ từ một tệp trong `web-app/src/`. Tất cả tọa độ và chiều cao đều theo mét. Ví dụ dùng công suất thấp có chủ đích để 1 km còn nhận được và 2 km dưới độ nhạy. Hai repeater đều bật khi bắt đầu. Với cấu hình và seed này, hai chiều ban đầu cùng đi qua R0.

~~~ts
import { Simulator, type SimConfig } from './engine/sim'

const config: SimConfig = {
  protocol: 'MeshPhyr', seed: 10,
  radio: { frequencyMHz: 921.4, sf: 7, bandwidthHz: 125000, txDbm: -30 },
  sigmaDb: 0, meshPhyr: { ackTimeoutMs: 1200, workers: 3 },
  nodes: [
    { id: 10, x: 0, z: 0, antennaHeightM: 20 },
    { id: 0, hash: 0, role: 'Repeater', x: 1000, z: 0, antennaHeightM: 20 },
    { id: 1, hash: 1, role: 'Repeater', x: 1000, z: 100, antennaHeightM: 20 },
    { id: 20, x: 2000, z: 0, antennaHeightM: 20 },
  ],
}
const sim = new Simulator(config)
const send = { type: 'SEND', from: 10, to: 20, payloadBytes: 7 } as const
sim.schedule(0, send)
sim.schedule(1500, send)
sim.schedule(3000, { type: 'KILL', nodeId: 0 })
sim.schedule(3001, send)
sim.runUntil(10500)
const events = sim.drain()
const outbound = sim.route(10, 20)
const inbound = sim.route(20, 10)
~~~

Kết quả mong đợi là ba sự kiện `RETRY` cho cùng Tag, tiếp theo một `TX_START` loại AT_REQ ở lần 4 với `mode = FLOOD`, `hop = 0` và `path = []`. Hai bảng tuyến sau đồng bộ đều lưu `[1]`. Các test còn dùng seed 72 cho tuyến đi qua R1 và tuyến về qua R0.

Khi chạy ví dụ này bằng Worker đã build trong một luồng Node.js, hai cấu hình `limit = 1` và `limit = 256` trả cùng 127 sự kiện theo cùng thứ tự. Các mốc dưới đây là thời gian mô phỏng của kịch bản seed 10, làm tròn tới 0,001 ms.

| Mốc (ms) | Sự kiện quan sát được |
|---|---|
| 1,200 | Nguồn phát AT_REQ FLOOD, Tag 1 |
| 384,492 và 500,044 | Nguồn rồi đích lưu tuyến qua R0 |
| 1.501,200 | Nguồn phát AT_REQ DIRECT qua R0, Tag 2 |
| 3.000,000 và 3.002,200 | R0 tắt, sau đó nguồn bắt đầu giao dịch Tag 3 qua tuyến cũ |
| 4.203,400 / 5.404,600 / 6.605,800 | Ba lần thử lại DIRECT, Time bằng 4 / 7 / 10 |
| 7.807,000 | AT_REQ FLOOD giữ Tag 3, Time bằng 13, Path rỗng |
| 8.115,224 và 8.230,776 | Nguồn rồi đích lưu tuyến thay thế qua R1 |

## Thời gian, RF và khả năng tái lập

- [Min-heap](../web-app/src/engine/sim/eventQueue.ts) sắp theo `atMs`, pha rồi thứ tự chèn. Tại cùng mốc, kết thúc TX/xung trước, sau đó lệnh thay đổi môi trường và trạng thái nút, yêu cầu gửi, xử lý của task, cuối cùng bắt đầu phát. Trong cùng pha giữ FIFO. MeshCore dùng mức ưu tiên nhỏ trước khi nhiều gói cùng hạn.
- `runUntil(t, budget)` trả `false` khi còn việc tới mốc t nhưng đã hết số phần tử được xử lý. Gọi lại tới khi nhận `true`. `drain()` lấy các sự kiện đã phát ra và giải phóng buffer. Không chạy đến khi hàng rỗng ở LoRaMesher vì nó quảng bá định kỳ. Không đặt lệnh vào quá khứ.
- Tạo hai instance độc lập cho A/B. Dùng cùng seed, thứ tự node, cấu hình RF, lưới cao độ và danh sách lệnh theo cùng thứ tự. Mỗi nút có một chuỗi Mulberry32 riêng. Shadowing phụ thuộc seed, cặp ID không phân biệt hướng và lần đổi thời tiết. Đổi kích thước batch không đổi thứ tự trace khi các đầu vào đã lên lịch giống nhau. Giữ nguyên dữ liệu cấu hình và lưới khi đang chạy.
- [RadioMedium](../web-app/src/engine/sim/medium.ts) giữ thời lượng phát modem ở độ chính xác số thực ms, tính công suất từ hai đầu anten, FSPL, Fresnel, nhiễu xạ và thời tiết. Engine lưu suy hao địa hình theo cặp cho vị trí cố định. Trong Worker, truyền `config.terrain` dạng `ElevationGrid`. Trên Node có thể dùng `new Simulator(config, getElevation)`. Nếu thiếu cả hai thì mặt đất cao 0 m.
- Mỗi mốc thay đổi tập máy phát, thời tiết, xung sét hoặc trạng thái nút kết thúc khoảng RF cũ. `receivePackets` áp dụng ngưỡng SF và capture 6 dB trong từng khoảng. Một khoảng lỗi đủ làm hỏng gói. Nút đang phát không thu đồng thời. Các gói lệch network hoặc sai đường đi vẫn có thể gây nhiễu trước khi lọc. Hai TX cùng mốc không thấy nhau bằng CAD tại mốc bắt đầu.
- `KILL` ngắt TX, hủy quyền nhận gói đang dở và vô hiệu callback cũ của nút. `REVIVE` tạo phiên mới với các bảng cục bộ trống. Không xóa tuyến của nút khác khi một relay bị tắt. Chúng phải phát hiện qua thiếu ACK hoặc hết hạn tuyến.
- Radio mặc định chung SF7, BW 125 kHz, CR 4/5, explicit, CRC bật, preamble 8, 14 dBm, NF 6 dB và 921,4 MHz. Đây là cấu hình so sánh. Có thể chọn tham số theo firmware qua `radio`. Với MeshPhyr, `meshPhyr.channel` chọn kênh 0–6 trong bảng Seminar, `radio.frequencyMHz` nếu đặt sẽ được ưu tiên. `node.networkId` là mã 32 bit đã chuẩn bị sẵn, mặc định 0. Từng node có thể ghi đè SF, BW, tần số và CR. Mô hình explicit header dùng CR của bên phát. Chỉ tần số, SF và BW trùng nhau mới đưa vào cùng phép thu. Network ID lọc sau khi xử lý can nhiễu.

## Giao diện Worker và luồng sự kiện

[SimInput, SimEvent và SimConfig](../web-app/src/engine/sim/types.ts) định nghĩa dữ liệu qua biên Worker. [SimulationClient](../web-app/src/workers/client.ts) tạo một Worker riêng cho mỗi mô phỏng. Ví dụ dưới dùng clock của vòng render bên ngoài.

~~~ts
import { SimulationClient } from './workers/client'

const client = new SimulationClient(config, batch => {
  // Chuyển batch.events sang bộ đệm hiệu ứng theo atMs.
}, message => { throw new Error(message) })
client.schedule({ type: 'SEND', from: 10, to: 20, text: 'Thử 📡' }, 0)
client.schedule({ type: 'WEATHER', condition: 'Rain' }, 1000)
client.schedule({ type: 'WEATHER', condition: 'Storm' }, 2000)
client.schedule({ type: 'LIGHTNING', durationMs: 25, riseDb: 8 }, 2050)
client.schedule({ type: 'BURST', from: [10, 20], to: 0, payloadBytes: 12 }, 3000)
client.schedule({ type: 'KILL', nodeId: 0 }, 4000)
client.schedule({ type: 'REVIVE', nodeId: 0 }, 6000)
client.schedule({ type: 'WEATHER', condition: 'Clear' }, 7000)
// Gọi client.tick(elapsedSimulationMs) từ requestAnimationFrame hoặc useFrame.
// Khi tháo giao diện, gọi client.dispose().
~~~

- `SEND` nhận `text` hoặc `payloadBytes`. Văn bản tính theo UTF-8, ví dụ trên chiếm 10 B. Mỗi mục `BURST.from` sinh một gói tại cùng mốc. Lặp cùng ID để thử tràn hàng đợi ở một nguồn. Quy tắc truy cập kênh và lịch slot vẫn có hiệu lực. `to = -1` là broadcast ở LoRaP2P, Meshtastic và LoRaMesher.
- [sim.worker.ts](../web-app/src/workers/sim.worker.ts) vẫn nhận `{seed, count}` từ màn xem trước. Với DES, dùng `INIT` với `config`, `SCHEDULE` với `input` và `atMs` tùy chọn, `ADVANCE` với `untilMs` và `limit` tùy chọn, hoặc `RESET`. Khi bỏ `atMs` thì lệnh có hiệu lực ở thời điểm hiện tại của Worker.
- [WorkerSession](../web-app/src/workers/session.ts) trả `EVENTS` gồm `events`, `nowMs` và `done`. Mặc định tối đa 256 sự kiện mỗi batch và 256 phần tử heap mỗi lượt. `limit` hợp lệ 1–2048. Khi `done = false` vẫn còn việc hoặc còn dữ liệu phải đọc. `SimulationClient.tick` chỉ cho một yêu cầu ADVANCE đang chờ. Cơ chế này hạn chế sao chép và tồn đọng công việc trên luồng hiển thị. 60 FPS là mục tiêu của renderer, không phải bảo đảm của DES.
- Tất cả sự kiện có `protocol` và `atMs`. Với TX, `nodeId` là máy phát thực, `src` và `dst` là đầu cuối. Với RX, `nodeId` là máy thu, `peerId` là máy phát ngay trước. `messageId` liên kết các lần thử và phản hồi. `tag` và `time` là trường logic của MeshPhyr.

| Sự kiện | Ý nghĩa |
|---|---|
| `TX_START`, `TX_ABORT` | Bắt đầu hoặc ngắt phát. TX_START có `bytes`, `durationMs`, `kind`, `mode`, `path`, `hop` và `attempt` |
| `RX_SUCCESS`, `RX_DROP_SNR`, `RX_DROP_COLLISION`, `RX_DROP_BUSY` | Kết quả RX sau lọc địa chỉ. `reason` tách dưới độ nhạy khỏi thiếu SNR. RX thành công còn phải qua dedup và xử lý giao thức |
| `WORK_START`, `QUEUE_DROP` | `queue` và thời gian đợi `waitMs` khi task bắt đầu, hoặc từ chối vì hết chỗ |
| `DELIVERED`, `ACKED`, `RETRY`, `TIMEOUT` | Giao cho ứng dụng một lần, xác nhận tại nguồn, thử lại, hết thời gian chờ |
| `ROUTE_LEARNED`, `ROUTE_EXPIRED`, `CANCEL` | Cập nhật đường đi, xóa đường hoặc hủy bản chuyển tiếp chờ |
| `LIGHTNING`, `WEATHER`, `NODE_STATE`, `WARNING` | Xung nhiễu, thay thời tiết, trạng thái sống hoặc cảnh báo có mã lý do |

## Ánh xạ các giao thức

[ILoRaProtocol](../web-app/src/engine/protocols/common.ts) tạo một máy trạng thái riêng cho từng nút. Bảng dưới bổ sung phạm vi triển khai vào [bảng đặc tả và nguồn theo dòng](PROTOCOL_SPECS.md).

| Bộ xử lý | Cách mô phỏng |
|---|---|
| [LoRaP2P](../web-app/src/engine/protocols/loRaP2P.ts) | Đưa trực tiếp số byte đầu vào xuống modem. Không tự tạo ACK hay chuyển tiếp |
| [Meshtastic](../web-app/src/engine/protocols/meshtastic.ts) | Header 16 B. Đầu vào độ dài là phần sau header. CLIENT hủy phát khi nhận trùng, CLIENT_MUTE không lặp, ROUTER dùng cửa sổ sớm, ROUTER_LATE chuyển sang cửa sổ muộn khi có bản trùng. Hop mặc định 3, tối đa 7. `wantAck` bật theo dõi tối đa 3 lượt broadcast hoặc 5 lượt unicast. Nhận ACK qua relay có thể học next hop, lần unicast cuối flood |
| [MeshCore](../web-app/src/engine/protocols/meshCore.ts) | TXT không scoped, hash 1 B. Companion không chuyển tiếp. Repeater áp dụng jitter và CAD. FLOOD học đường qua PATH kèm ACK, gửi PATH chiều ngược. DIRECT bóc hash đầu, trả ACK. Mặc định bật retry của client Python, tối đa 3 lượt, tối đa 2 lượt FLOOD, reset trước lượt 3 khi DIRECT thất bại. `meshCore.clientRetry = false` chỉ giữ timeout firmware |
| [LoRaMesher](../web-app/src/engine/protocols/loRaMesher.ts) | Mạng TDMA đã gia nhập. Mỗi superframe có một CONTROL rồi một DATA cho mỗi nút, chia thành hai nhóm theo thứ tự cấu hình. CONTROL gửi ROUTE_TABLE 12 + 10n B. DATA 10 + N B dùng next hop có chi phí nhỏ nhất, TTL mặc định 10. Bảng học qua gói thật đi qua RF. Bỏ tuyến quay lại mình, cập nhật chất lượng và hết hạn mặc định 180.000 ms |
| [MeshPhyr](../web-app/src/engine/protocols/meshPhyr.ts) | AT_REQ FLOOD, AT_RESP FLOOD ghi lại chiều về đồng thời mang chiều đi bên trong, sau đó một DIRECT PATH. DIRECT chỉ đưa vào Zbus của repeater khớp hash đầu hoặc đích khi Path rỗng. Giữ Tag và tăng Time từ 1 đến 4, 7, 10 và 13. Lần 4 là FLOOD mới, tách khỏi ba sự kiện RETRY |

**Bằng chứng bổ sung.** Meshtastic dùng [`CHANNEL_UTILIZATION_PERIODS`](../references/Meshtatic/firmware-develop/src/airtime.h#L84) và [`localChannelUtilizationPercent`](../references/Meshtatic/firmware-develop/src/airtime.cpp#L190-L205) với sáu khoảng 10 giây. Có thể cố định `meshtastic.utilizationPct` khi thử A/B. MeshCore dùng [`createPathReturn`](../references/Meshcore/MeshCore-main/src/Mesh.cpp#L433-L470) và [`createAck`](../references/Meshcore/MeshCore-main/src/Mesh.cpp#L545-L555). LoRaMesher dùng [`LinkQualityStats`](../references/LoRaMesher-main/src/types/protocols/lora_mesh/network_node_route.cpp#L15-L103), [`SlidingWindowPDR`](../references/LoRaMesher-main/src/types/protocols/lora_mesh/sliding_window_pdr.hpp#L28-L65) và [`ToRoutingTableEntry`](../references/LoRaMesher-main/src/types/protocols/lora_mesh/network_node_route.cpp#L337-L347). [LinkQuality](../web-app/src/engine/protocols/linkQuality.ts) khởi động với chất lượng 64, EWMA mặc định của struct là 77/256. NetworkService áp dụng cấu hình 0,30 bằng phép ép kiểu nên DES dùng 76/256 với mạng đã cấu hình. Cửa sổ PDR gồm 16 lượt. Mỗi kỳ đều cập nhật số lượt thiếu. Xem [phục hồi tuyến](ROUTING_RECOVERY.md).

## Giới hạn và tham số cần hiệu chuẩn

- `[ASSUMPTION - NEEDS VERIFICATION]` MeshPhyr dùng `ackTimeoutMs = 3000`, độc lập với bước Time +3. Timeout tính từ khi bắt đầu TX. Một FLOOD không được trả lời sẽ kết thúc bằng TIMEOUT. Nút đáp ứng mặc định gửi 1 B kết quả. Mỗi nút có Zbus 16 chỗ chờ, 0,2 ms/lượt, Thread Pool Queue 16 chỗ chờ, 3 worker, 1 ms/work item. Các giá trị đều cấu hình được. Relay FLOOD có jitter 0–100 ms, khi kênh bận đợi lại 1–21 ms. Dedup mặc định 256 mục theo nguồn, loại, định danh giao dịch và Time. `hash` là tiền tố 1 B đã cấp, nếu thiếu thì dùng byte thấp ID để mô phỏng. Trùng giá trị sinh `HASH_COLLISION`.
- `[ASSUMPTION - NEEDS VERIFICATION]` MeshPhyr tính `10 + path.length + encryptedBytes`. Phần mã hóa gồm 8 B Tag và Time rồi Content. AT_RESP và PATH tính thêm 1 B số hop và tuyến bên trong. Theo cận 180 B, AT_REQ tối đa 172 B nội dung. Vượt trần này sinh `ENCRYPTED_SIZE`. Nếu vượt 255 B toàn khung thì ưu tiên `MTU`. Cả hai đều từ chối phát, không tự cắt.
- `[ASSUMPTION - NEEDS VERIFICATION]` LoRaMesher 1.0.0 dùng tên hàng đợi khác sơ đồ bài báo. Dùng `Q_RP` cho nhận, `Q_SP` cho FIFO DATA chờ slot, `Q_URP` cho giao ứng dụng. Mỗi hàng mặc định 10 chỗ. Dịch vụ lần lượt 2/1/1 ms. Có thể đổi qua `loRaMesher.queues`. Q_SP giữ phần tử đến slot phát. Hai hàng khác chỉ tính phần đang chờ, không gồm task đang chạy. Mô hình chưa dựng quá trình JOIN, bầu quản lý, beacon đồng bộ và tiết kiệm điện.
- `[ASSUMPTION - NEEDS VERIFICATION]` Meshtastic dùng ACK mô phỏng với 7 B sau header, giản lược kiểm tra gợi ý next hop, chưa dựng protobuf, xác minh khóa, favorite hoặc toàn bộ cơ chế ưu tiên hàng TX. MeshCore dùng nhận dạng payload logic thay cho băm bản mã, giới hạn 63 hash và mô phỏng pool chờ TX. Không mô phỏng sụt áp, CPU theo từng lệnh hay sai lệch đồng hồ phần cứng.
- Mỗi instance có một bộ thông số modem, chưa có truyền đa kênh đồng thời. Khoảng RF dùng mốc TX chung, bỏ qua trễ lan truyền theo tốc độ ánh sáng. Không suy cự ly đo được từ lưới bản xem trước chưa có tỉ lệ mét.

## Kiểm tra

Trong `web-app/` chạy `npm test`, `npm run test:sim` và `npm run build`. [Bộ test giao thức](../web-app/src/tests/protocols.test.ts) kiểm tra cùng seed qua nhiều kích thước batch, tải đồng thời, hồi phục, hai tuyến bất đối xứng, ngưỡng RF, thứ tự queue, đối chiếu overhead và tương thích Worker.

## Dữ liệu cho HUD

Khi `telemetry: true`, Worker trả thêm `MESSAGE_START` và gắn `txId`, `trace` vào dữ liệu theo dõi TX/RX. Đây là metadata ngoài khung, không tham gia tính byte, thời lượng hoặc lựa chọn tuyến. Mỗi lần chuyển tiếp nối ID máy phát vào trace. Máy nhận bổ sung ID của nó trong bản ghi RX. Phản hồi và PATH bắt đầu chuỗi mới từ nguồn tương ứng. `ADVANCE` nhận `inspectId` tùy chọn để chụp trạng thái thiết bị. [Metrics](../web-app/src/engine/sim/metrics.ts) xử lý các batch theo thứ tự. Xem [quy ước số liệu](SCENE.md#cấu-hình-và-đọc-kết-quả) và [kiểm thử HUD](../web-app/src/tests/hud.test.ts).
