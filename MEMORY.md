# LORA MESH SIMULATION TP

Kho [ThienPhuc12/MO_PHONG_LORA_MESH_3D](https://github.com/ThienPhuc12/MO_PHONG_LORA_MESH_3D) dùng nhánh `main`. [Cloudflare Pages](https://lora-mesh-simulation-tp.pages.dev/) dùng Direct Upload từ `web-app/dist`. Xem [quy trình xuất bản](README.md#cloudflare-pages). Duy trì `references/` chỉ ở máy phát triển.

Đã kiểm toán giao thức, triển khai engine RF và [DES cho năm giao thức](docs/DES.md). [Sandbox 3D](docs/SCENE.md) đã kết nối Worker, hỗ trợ ba địa hình tổng hợp và nhập ảnh độ cao. Lưới địa hình, mái nhà và biểu đồ Fresnel dùng cùng hệ tọa độ mét với Worker. [HUD](docs/HUD_DESIGN.md) hỗ trợ cấu hình theo node, ba kịch bản, kiểm tra gói theo từng chặng và so sánh A/B. Hai Worker nhận cùng lệnh và mốc thời gian. [A/B Arena](docs/AB_ARENA.md) chia đôi đồng bộ camera hoặc chồng hai tuyến, dùng RF chung, lấy mẫu 250 ms và xuất JSON/CSV. Hai log đầy đủ nằm trong báo cáo, Inspector và ngăn Gói tin theo A. [SCENE.md](docs/SCENE.md) ghi quy ước đo và giới hạn. Chạy `npm test` và `npm run build` trong `web-app/`.

- [Đặc tả giao thức](docs/PROTOCOL_SPECS.md) ghi nguồn và các điểm chưa xác minh. [Mô hình RF](docs/RF_PHYSICS_MODEL.md) ghi công thức, API và ca đối chiếu Semtech. Chạy `npm run test:rf` trong `web-app/` để kiểm tra phần RF.
- [Kiểm toán production](docs/PRODUCTION_QA.md) ghi các phép đo RF, GPU, HUD và kết quả build sạch. Chạy `npm run build` để chuẩn hóa quy tắc Pages trong `dist/` và kiểm tra Worker trên bốn địa hình. `npm run build -- --mode qa` bật bộ đếm GPU cục bộ. Build lại ở chế độ mặc định trước khi phát hành.
- [Kiểm thử phục hồi](docs/ROUTING_RECOVERY.md) dùng hai repeater đang hoạt động và một sự kiện mất nguồn. Không ép chuyển công nghệ. Đã tách ACK ngầm khỏi giao ứng dụng và ghi nhận nút nghe ngoài tuyến.
- [Hướng dẫn phát triển](README.md) ghi lệnh kiểm tra và cấu hình Cloudflare Pages.
- Thư viện cục bộ giữ 583 mục của bốn kho. Tra [Apple Design](.agents/catalog/apple.md), [ECC](.agents/catalog/ecc.md), [Zephyr](.agents/catalog/zephyr.md) và [Magnus](.agents/catalog/magnus.md). Cả hai mục `seo` được giữ riêng theo kho. Thông tin phiên bản nằm trong [danh sách nguồn](.agents/catalog/sources.json).
- Khi tra cứu, mở tệp hướng dẫn của skill phù hợp. Tài liệu tham khảo không tự cấp quyền thực thi script hay hook.

## Công cụ đã thiết lập

- Apple Design được cài bằng `npx skills add` ở phạm vi dự án cho Codex, Cursor và Claude Code. Xem [phiên bản đã khóa](skills-lock.json).
- Claude Code dùng plugin `ecc@ecc` 2.2.3, phạm vi `local`, hồ sơ hook `standard`. Kiểm tra bằng `claude plugin list --json` trong thư mục này. Lệnh `npx ecc-universal@2.2.3 doctor` chỉ báo cáo tệp trạng thái do trình cài quản lý, nên có thể trả về 0 mục khi plugin đã hoạt động.
- Codex dùng mục [ecc](.agents/skills/ecc/SKILL.md) trong thư viện cục bộ và [quy trình 5 bước](AGENTS.md). Cấu hình này tách biệt với plugin của Claude Code.
