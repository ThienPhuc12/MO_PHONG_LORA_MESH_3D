# Kiểm toán trước phát hành · LORA MESH SIMULATION TP

Ngày 29/12/2026. Đã xác minh bản tĩnh trên Windows với Node.js 24.16.0, npm 11.13.0, Vite 8.4.6, Vitest 5.1.2 và Wrangler 4.177.0.

## Bản phát hành sau khi kiểm tra tuyến

[Cloudflare Pages](https://lora-mesh-simulation-tp.pages.dev/) · [Nhánh main](https://github.com/ThienPhuc12/MO_PHONG_LORA_MESH_3D/tree/main). Kho Git có 0 tệp thuộc `references/`. Sau khi chạy `npm ci`, bộ `test:sim` đạt 87/87 ca, độ phủ dòng 96,38% và nhánh 90,97%. Bộ `test:rf` đạt 43/43 ca, độ phủ dòng 100% và nhánh 98,55%.

Đợt kiểm tra cập nhật xem [phục hồi đường truyền](ROUTING_RECOVERY.md). 157/157 ca qua trong 9 tệp, gồm 17 ca mới. Build TypeScript và Vite hoàn tất, 18 tệp tổng cộng 1.978.272 byte, tệp lớn nhất 406.562 byte. Sai số cao độ lớn nhất trên 5.178 điểm là 0 m. Đã kiểm tra tiêu đề và thanh công cụ ở 1366 × 768, 1440 × 900 và 1920 × 1080. Bản phát hành dùng Wrangler Direct Upload. Hướng dẫn kết nối Git bên dưới dành cho dự án Pages mới.

## Số liệu của đợt kiểm toán trước khi sửa định tuyến

| Phép kiểm | Kết quả |
|---|---|
| `npm test` | 140/140 ca qua, 8 tệp, gồm 11 ca bổ sung cho kiểm toán |
| `npm run test:rf` | 43/43 ca, độ phủ dòng 100%, nhánh 98,55% cho RF và PRNG |
| `npm run test:sim` | 70/70 ca, độ phủ dòng 96,78%, nhánh 89,70% cho DES, giao thức và Worker |
| `npm run build` | Hai lượt kiểm tra TypeScript qua, 0 cảnh báo chunk vượt ngưỡng |
| Cài đặt độc lập | `npm ci` từ 82 tệp web trong danh sách Git cho phép, npm báo 0 lỗ hổng đã biết. 140/140 ca qua trong bản cài sạch |
| Tính tái lập khi build | Cùng máy và phiên bản công cụ, cả 18 tệp đầu ra khớp SHA-256 giữa hai thư mục |
| Tài nguyên Pages | 1.972.561 byte cho toàn bộ `dist/`, gồm cả `_redirects`. Tệp lớn nhất 406.562 byte |
| Kiểm tra HTTP | 19/19 phản hồi 200, nội dung trùng từng byte với bản build |
| Giao diện | [Kết quả đo HUD và đánh giá theo Apple HIG](HUD_DESIGN.md#design-review--lora-mesh-simulation-tp-trên-desktop) |

Các lệnh đo độ phủ chạy tập con của bộ test. Tỷ lệ ca qua và độ phủ nhánh là hai chỉ số khác nhau.

## Từ công thức đến số hiển thị

- [Bộ kiểm thử RF](../web-app/src/tests/rf.test.ts) kiểm tra thời lượng phát với preamble 8, CR 4/5, header tường minh và CRC. SF7/BW125/20 B cho 56,576 ms, SF11/BW250/50 B cho 575,488 ms và SF12/BW125/50 B cho 2.301,952 ms. Có kiểm tra trường hợp thoáng, đỉnh chắn 50 m, Fresnel, nhiễu xạ, sét, nhiễu nhiệt và capture ở 3, 6, 7 dB.
- [RadioMedium.signal](../web-app/src/engine/sim/medium.ts) lấy suy hao đường truyền và thời tiết theo tọa độ, tần số, cấu hình và seed. [receivedPowerDbm và receivePackets](../web-app/src/engine/rf/receiver.ts) tính RSSI từ công suất, gain và các suy hao, sau đó tính SNR từ nền nhiễu. [Simulator.receive](../web-app/src/engine/sim/index.ts) xuất giá trị vào sự kiện RX. Hình sóng và tia sáng không đi vào phép tính.
- [Metrics.ingest và Metrics.at](../web-app/src/engine/sim/metrics.ts) đếm yêu cầu ứng dụng và chỉ tính lần giao đầu tiên của từng ID. PDR bằng 100 × số đã giao / số đã gửi, gồm cả tin còn chờ trong mẫu số. Chưa gửi trả về `null`, HUD hiển thị dấu gạch. Số đếm tích lũy độc lập với ngăn sự kiện gần nhất.
- [Kiểm thử bổ sung](../web-app/src/tests/production.test.ts) đối chiếu cả LoRa P2P, Meshtastic, MeshCore, LoRaMesher và MeshPhyr với phép tính độc lập trên liên kết phẳng 1 km, 921,4 MHz, SF7/BW125, không shadowing. Tăng TX từ 8 lên 14 dBm làm RSSI tăng 6 dB. Thêm 55 dB suy hao thử nghiệm đưa liên kết xuống dưới ngưỡng, PDR từ 100% về 0%. Với LoRaMesher, mất bản tin bảng tuyến cũng ngăn học tuyến. Các con số này chỉ thuộc ca kiểm thử.
- [Báo cáo A/B](../web-app/src/scene/comparison/report.ts) từng ghi TX 14 dBm và tham số queue mặc định khi đầu vào chỉ đặt giá trị chung. Sau sửa, radio dùng chung `resolveRadio` với engine và áp dụng giá trị từng node sau cấu hình chung. Kiểm thử hồi quy xác nhận thứ tự ưu tiên. Tải lại báo cáo và chạy lại chuỗi sự kiện được kiểm tra trong [comparison.test.ts](../web-app/src/tests/comparison.test.ts).

**Giới hạn khoa học.** Không tìm thấy PDR hoặc RSSI điền sẵn trong luồng tính và hiển thị. Mô hình có hằng số và giả định được ghi trong [RF_PHYSICS_MODEL.md](RF_PHYSICS_MODEL.md), [DES.md](DES.md) và [PROTOCOL_SPECS.md](PROTOCOL_SPECS.md). Ngưỡng SF, NF mặc định 6 dB và capture 6 dB là tham số. Suy hao mưa dùng điểm 1 GHz gần nhất ngoài dải áp dụng bên dưới 1 GHz. Mức ướt, sigma theo thời tiết, vùng tán cây 20 m, thời gian xử lý và một số hành vi định tuyến là giả định kịch bản. Dòng TX/RX/ngủ cố định 118/5,3/0,001 mA dùng để ước tính điện lượng radio. Mẫu TX tại +22 dBm chưa có đường cong dòng theo công suất, chưa gồm MCU. Chưa hiệu chuẩn thực địa, chưa so với chuyển động sóng đa đường hoặc firmware chạy trên thiết bị.

## Đồng bộ độ cao

[Cảnh 3D](../web-app/src/scene/terrain/model.ts) và Worker dùng [surfaceFromGrid](../web-app/src/engine/rf/surface.ts) với cùng lưới tam giác cùng mái nhà. [Markers](../web-app/src/scene/vfx/Markers.tsx) lấy x, z từ raycast rồi tính lại y theo bề mặt này. `DeviceSnapshot.elevationM` lấy trực tiếp từ `RadioMedium.getElevation` trước khi cộng cột ăng-ten. Biên DEM 8 × 8, rộng 2.400 m từng vượt chỉ số cuối do sai số chia số thực. Đã chặn phần sai số làm tròn tại biên và giữ kiểm tra từ chối mẫu ngoài lưới.

Sau mỗi build, [verify-dist.mjs](../web-app/scripts/verify-dist.mjs) chạy đúng tệp `sim.worker-*.js` trong luồng Node độc lập, chỉ thay lớp truyền tin `self` bằng `worker_threads`. Dùng lệnh INIT và ADVANCE với inspectId, đọc lại kết quả qua structured clone. So sánh tuyệt đối, không làm tròn hay đặt ngưỡng dung sai.

| Địa hình | Số điểm | Sai số tuyệt đối lớn nhất |
|---|---:|---:|
| Thung lũng | 1.089 | 0 m |
| Đô thị, gồm 274 mái nhà và điểm sát mép | 1.911 | 0 m |
| Lưu vực sông | 1.089 | 0 m |
| DEM kiểm thử 43 × 37 | 1.089 | 0 m |
| Tổng | 5.178 | 0 m |

Vitest còn so sánh tọa độ Y của mọi đỉnh lưới nền với raster và thử điểm ngẫu nhiên có seed. Kết luận 0 m áp dụng cho bộ lấy mẫu tại cùng x, z. Phép giao tia thô trên lưới Float32 dùng kiểm tra gần đúng riêng trong [scene.test.ts](../web-app/src/tests/scene.test.ts).

## WebGL và bộ nhớ

- Mở `npm run build -- --mode qa` rồi `npm run preview` để hiện G cho geometry, T cho texture, P cho shader program và GL cho tổng context tạo/mất. Đếm sau khi cảnh ổn định. Build lại bằng `npm run build` trước khi phát hành để loại bỏ đồng hồ chẩn đoán.
- Trước sửa, T ở thung lũng tăng từ 14 lên 18 rồi 21. [Relief](../web-app/src/scene/terrain/Relief.tsx) giải phóng đích render phản chiếu nước và bộ lọc môi trường PMREM của tòa nhà. Drei giải phóng đích cube camera. Fiber xử lý material và geometry khai báo trong cây, mã ứng dụng giải phóng tài nguyên tạo riêng như lưới đất, vách, rừng, mưa, sương và DataTexture. EffectComposer của thư viện giải phóng các pass và bộ đệm khi tháo.
- Sau sửa, chạy thung lũng → đô thị → ven biển → thung lũng rồi lặp hai lần thung lũng → đô thị → thung lũng ở 1366 × 768. Mỗi lần trở lại có G 43, T 14, P 15 sau khi làm nóng. Khi chia đôi, mỗi khung tĩnh có G 36, T 14, P 13. Qua ba vòng chia đôi → chồng lớp, GL lần lượt là 2/1, 3/2, 4/3. [ArenaScene](../web-app/src/scene/ArenaScene.tsx) giữ renderer A và chỉ tạo thêm B khi chia đôi.
- Đây là kiểm tra hữu hạn bằng bộ đếm renderer và sự kiện mất context. Chưa đo VRAM bằng trình phân tích driver hoặc bảo đảm 60 FPS trên mọi GPU. Trình duyệt có cảnh báo API `THREE.Clock` do Fiber 9.8.2 khởi tạo, không ghi nhận lỗi JavaScript/WebGL trong các lượt kiểm tra. Phiên A/B giữ đủ log để xuất báo cáo nên RAM phía CPU có thể tăng theo thời lượng.

## Đóng gói và triển khai

[Vite 8](../web-app/vite.config.ts) dùng danh sách `manualChunks` trong `rolldownOptions.output.codeSplitting.groups` để ưu tiên tách `react-vendor` (217.554 byte), `three-core` (382.369), `three` (363.779) và `recharts` (406.562). Cấu hình giữ ngưỡng cảnh báo mặc định. Recharts tải khi mở đối chuẩn. Tailwind chỉ quét nguồn giao diện và index, tránh đọc bundle cũ.

1. Dùng `lora-mesh-arena/` làm gốc kho trên GitHub hoặc GitLab. Cần có ít nhất một nhánh đã đẩy để Pages chọn. [Hướng dẫn kết nối Git](https://developers.cloudflare.com/pages/get-started/git-integration/).
2. [Mở Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages), chọn **Create application** nếu xuất hiện, tiếp tục bằng **Get started** hoặc **Continue to Pages** rồi **Import an existing Git repository**. Chọn nhà cung cấp, kho và **Begin setup**. [Các bước tạo dự án](https://developers.cloudflare.com/pages/get-started/git-integration/).
3. Chọn nhánh phát hành thực tế, preset **React (Vite)**, **Root directory** `web-app`, **Build command** `npm run build`, **Build output directory** `dist`. [Cấu hình build](https://developers.cloudflare.com/pages/configuration/build-configuration/).
4. Giữ `web-app/.node-version` ở 24.16.0. Nếu đã đặt `NODE_VERSION` trên Pages, bảo đảm giá trị tương ứng. [Cấu hình Node.js](https://developers.cloudflare.com/pages/configuration/build-image/).
5. Chọn **Save and Deploy** khi muốn xuất bản. Đọc log `postbuild` và thử tải lại `/arena/test` trên URL do Pages cấp. [Triển khai đầu tiên](https://developers.cloudflare.com/pages/get-started/git-integration/).

[.gitignore](../.gitignore) loại `references/`, thư viện skill, cache, `node_modules` và `dist/`. Kiểm tra bằng `git check-ignore -v --no-index` cùng `git ls-files --others --exclude-standard` với metadata Git tạm, dùng đúng gốc dự án. Gói tĩnh không cần Pages Functions. Pages Free giới hạn 500 lần build mỗi tháng, 20.000 tệp và tối đa 25 MiB mỗi tệp. [Giới hạn Pages](https://developers.cloudflare.com/pages/platform/limits/).

**Lưu ý định tuyến.** [public/_redirects](../web-app/public/_redirects) chứa đúng `/* /index.html 200`. Wrangler 4.73.0 và 4.177.0 cùng phát hiện vòng lặp. Ngay cả `/arena/* /index.html 200` cũng bị 4.177.0 bỏ qua. [pages.mjs](../web-app/scripts/pages.mjs) chỉ sửa bản sao trong `dist/` thành `/arena/* / 200`, được Wrangler nhận là một quy tắc hợp lệ. Các đường dẫn sâu còn lại dùng [cơ chế SPA mặc định](https://developers.cloudflare.com/pages/configuration/serving-pages/). Đọc thêm [quy tắc chuyển hướng của Pages](https://developers.cloudflare.com/pages/configuration/redirects/).

## Chạy lại từ web-app

```powershell
npm ci
npm test
npm run test:rf
npm run test:sim
npm run build
npx wrangler@4.177.0 pages dev dist --ip 127.0.0.1 --port 8774 --compatibility-date=2026-12-01
```

Mở `/`, `/arena/test` và `/bao-cao/deep` trên máy chủ cục bộ. Đợt kiểm toán so sánh cả ba phản hồi với `index.html` và kiểm tra đủ 16 tài nguyên còn lại gồm JS, CSS, SVG và PNG. Kiểm tra đúng MIME của từng tệp, đặc biệt `sim.worker-*.js`. Trình duyệt đã chạy kịch bản 30 node và tải bảng Recharts từ đường dẫn sâu này.
