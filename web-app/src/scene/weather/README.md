# Thời tiết

[Atmosphere.tsx](Atmosphere.tsx) nội suy ánh sáng, sương và mưa trên GPU. [playback.ts](../playback.ts) lên lịch xung sét theo thời gian mô phỏng. Tia sét, đèn chớp và mức nhiễu trên HUD chỉ xuất hiện sau khi Worker phát `LIGHTNING`. Hình học sét được tạo theo mốc sự kiện và không tác động đến kết quả thu RF.
