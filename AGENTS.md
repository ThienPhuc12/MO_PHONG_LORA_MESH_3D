# LORA MESH SIMULATION TP

Đọc [MEMORY.md](MEMORY.md) để nắm phạm vi của bản hiện tại. Dùng [thư viện skill](.agents/skills/lora-mesh-library/SKILL.md) khi cần. Chạy `python .agents/lookup.py <tên>` từ thư mục này.

- Giữ nguyên các bản sao trong `references/`. Khi đọc mã để xác định hành vi, ghi tên tệp, ký hiệu hoặc số dòng và phiên bản đối chiếu trong `docs/`. Phân biệt các biến thể firmware. Giữ nguyên tên thư mục `Meshtatic`.
- Chỉ `web-app/` được dùng làm gốc build. Không import, phục vụ hay sao chép tệp từ `references/`, `.agents/` hoặc `docs/` vào ứng dụng.
- `web-app/src/engine/` chỉ dùng TypeScript thuần, không dùng DOM, React, Three.js, Zustand hoặc đồng hồ toàn cục. Truyền seed và đầu vào tường minh. Đặt giao tiếp với trình duyệt tại `src/workers/`.
- Chạy `npm run build` và `npm test` trong `web-app/` sau khi sửa mã. Giữ mọi giả định tách biệt với số liệu thực nghiệm.

## Quy trình ECC khi thay đổi mã

1. **Plan** — Xác định hành vi cần đạt, nguồn đối chiếu, phạm vi và cách kiểm tra.
2. **Test** — Viết ca kiểm thử mô tả hành vi cần thay đổi, xác nhận lỗi ban đầu theo [TDD workflow](.agents/library/ecc/skills/tdd-workflow/SKILL.md).
3. **Implement** — Thực hiện thay đổi nhỏ nhất đáp ứng ca kiểm thử. Với HUD và điều khiển, tham khảo [Apple Design](.agents/skills/apple-design/SKILL.md).
4. **Review** — Rà soát thay đổi, trường hợp biên, khả năng tái lập với cùng seed và ranh giới engine, Worker, giao diện.
5. **Verify** — Kiểm tra kiểu, build, chạy lại kiểm thử và thử tương tác đã sửa theo [Verification loop](.agents/library/ecc/skills/verification-loop/SKILL.md). Ghi rõ những phần còn chưa kiểm chứng.
