# LORA MESH SIMULATION TP

**[Mở mô phỏng 3D trên Cloudflare Pages](https://lora-mesh-simulation-tp.pages.dev/)** · [Thử mất điện và đổi tuyến](docs/ROUTING_RECOVERY.md)

LORA MESH SIMULATION TP kết nối [lõi mô phỏng sự kiện rời rạc](docs/DES.md) của năm giao thức với [sandbox 3D](docs/SCENE.md). Đặt và kéo node, thay đổi thời tiết, gửi gói hoặc đo vùng Fresnel giữa hai vị trí. Chọn một trong ba bản đồ tổng hợp hoặc nhập ảnh độ cao trên máy.

Ứng dụng dùng Vite, React, TypeScript, Tailwind CSS, Zustand, React Three Fiber, Drei và Postprocessing. Biểu đồ mặt cắt dùng SVG. Chế độ A/B đồng bộ hai Web Worker và chỉ tải Recharts khi mở bảng đối chuẩn.

## Chạy trên máy

Dùng Node.js 24 (đã kiểm tra bằng 24.16.0) và npm. Mở terminal trong `lora-mesh-arena`.

```powershell
Set-Location web-app
npm ci
npm run dev
```

Nếu đã có `node_modules` từ lần cài trước, có thể chạy thẳng `npm run dev`. Mở địa chỉ Vite in ra bằng trình duyệt hỗ trợ WebGL 2. Chọn **0.05×**, mở **Gửi gói** ở Dock, bấm **Gửi tin nhắn** từ Node 01 đến Node 05, đợi đồng bộ PATH rồi gửi lần nữa để xem tuyến DIRECT. Chọn **Tạm dừng** và **+1 ms** để xem từng bước.

Mở **Kịch bản** để thử vượt núi, 30 node phát tranh chấp hoặc đổi tuyến sau khi đứt Repeater. Bật **[So sánh A/B](docs/AB_ARENA.md)** trước khi gửi. Chọn hai công nghệ, dùng **Chia đôi** hoặc **Chồng lớp** rồi mở **Đối chuẩn** để đọc bốn biểu đồ và xuất JSON hoặc CSV. Tham khảo [cách đọc telemetry](docs/SCENE.md) và [token, kết quả tự rà soát HUD](docs/HUD_DESIGN.md).

## Kiểm tra

Trong `web-app`, chạy từng lệnh sau.

| Lệnh | Kết quả |
|---|---|
| `npm run typecheck` | Kiểm tra TypeScript cho ứng dụng, sau đó kiểm tra riêng engine với thư viện ES2022, không có DOM |
| `npm test` | Vitest kiểm tra DES, giao thức, RF, Worker, dữ liệu HUD, địa hình, raycast, góc máy và ranh giới của engine |
| `npm run test:sim` | Đo độ phủ của DES, các giao thức và Worker |
| `npm run test:rf` | Chạy riêng các ca RF và báo cáo độ phủ của module RF và PRNG |
| `npm run build` | Kiểm tra kiểu, tạo `dist/`, chuẩn hóa định tuyến Pages, đối chiếu kích thước và Worker đã đóng gói |
| `npm run verify:dist` | Kiểm tra lại bản build sẵn có, gồm so sánh cao độ trên bốn loại bản đồ |
| `npm run preview` | Phục vụ bản vừa build trên máy |
| `node scripts/generate-maps.mjs` | Tùy chọn, tạo lại bốn tệp PNG mẫu trong `public/maps/` |

## Ranh giới mã nguồn

- `src/engine/` chứa TypeScript thuần. `sim/` lập lịch sự kiện và xử lý môi trường vô tuyến. `rf/` tính thời lượng phát, năng lượng, suy hao, thời tiết và va chạm. `protocols/` chứa năm bộ xử lý theo `ILoRaProtocol`.
- `src/workers/sim.worker.ts` hỗ trợ cả bố cục cũ lẫn luồng DES. Xem [lệnh Worker và ví dụ tái lập MeshPhyr](docs/DES.md).
- `src/scene/` hiển thị địa hình bằng React Three Fiber và vẽ nhãn nút. `src/components/` và `src/store/` quản lý các điều khiển và trạng thái giao diện bằng React và Zustand.
- [Đặc tả giao thức](docs/PROTOCOL_SPECS.md) ghi bằng chứng theo phiên bản. [Mô hình RF](docs/RF_PHYSICS_MODEL.md) có công thức, nguồn, giả định và ví dụ TypeScript. Slide MeshPhyr chỉ có trong thư mục cục bộ `references/MeshPhyr/`.
- `references/` là bản sao cục bộ chỉ đọc của các nguồn đã cung cấp, giữ cả thư mục phụ thuộc có sẵn và bỏ qua metadata `.git` ở hai kho con. Thuộc tính chỉ đọc của Windows áp dụng ở cấp tệp. `.agents/` lưu kỹ năng tra cứu. Hai thư mục này nằm ngoài gốc build và được bỏ qua trong Git.

## Cloudflare Pages

Bản phát hành sử dụng [Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/) từ `web-app/dist` với Wrangler. Push lên `main` không tự xuất bản. Để cập nhật dự án Pages hiện có, chạy trong `web-app/` từ nhánh `main` đã đẩy lên GitHub, bằng tài khoản Cloudflare có quyền triển khai.

```powershell
npm ci
if ($LASTEXITCODE -ne 0) { throw "Cài phụ thuộc thất bại" }
npm test
if ($LASTEXITCODE -ne 0) { throw "Kiểm thử thất bại" }
npm run build
if ($LASTEXITCODE -ne 0) { throw "Build thất bại" }
npx wrangler@4.177.0 pages deploy dist --project-name lora-mesh-simulation-tp --branch main --commit-hash (git rev-parse HEAD)
```

Bảng bên dưới dành cho trường hợp tạo một dự án mới dùng Git integration.

Dùng `lora-mesh-arena/` làm gốc kho Git. [Báo cáo kiểm toán và các bước triển khai](docs/PRODUCTION_QA.md) ghi lệnh tái kiểm tra, kết quả đo và giới hạn. Chỉ đưa `web-app/dist/` lên Pages.

| Trường | Giá trị |
|---|---|
| Framework preset | React (Vite) |
| Root directory | `web-app` |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Node.js | `24.16.0` theo [tệp ghim phiên bản](web-app/.node-version) |

[Cloudflare hướng dẫn cấu hình React với Vite](https://developers.cloudflare.com/pages/configuration/build-configuration/) sử dụng lệnh và thư mục đầu ra này. Chạy đủ `npm run build` để thực hiện cả `postbuild`. Wrangler bỏ qua mẫu `/* /index.html 200` do vòng lặp. [Bước đóng gói](web-app/scripts/pages.mjs) giữ [mẫu nguồn](web-app/public/_redirects) và xuất `/arena/* / 200` vào `dist/_redirects`. Các đường dẫn sâu còn lại dùng [SPA fallback mặc định của Pages](https://developers.cloudflare.com/pages/configuration/serving-pages/). Giữ thư mục gốc đầu ra không có `404.html`.
