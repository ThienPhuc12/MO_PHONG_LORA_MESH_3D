# Mô hình vật lý vô tuyến LoRa

Phạm vi là LoRa thông thường SF7–SF12, một đường truyền mặt đất và các gói đến **cùng một bộ thu**. Mã nằm trong [`web-app/src/engine/rf/`](../web-app/src/engine/rf/). Các hàm dùng số thực, không dựa vào đồng hồ, DOM, React, Three.js hay trạng thái ngẫu nhiên toàn cục. Thời điểm, seed, cao độ và cấu hình do nơi gọi cung cấp.

| Đầu vào | Đơn vị và quy ước |
|---|---|
| `payloadBytes` | Số byte đã đóng gói chuyển xuống modem, gồm overhead của giao thức mesh theo [đặc tả gói](PROTOCOL_SPECS.md). Loại trừ preamble, header vật lý LoRa và CRC do modem thêm |
| `bandwidthHz`, `frequencyMHz` | Băng thông theo Hz, tần số trung tâm theo MHz. Ví dụ 125000 và 921.4 |
| `x`, `z`, cao độ, chiều cao anten | Mét trong một hệ tọa độ phẳng cục bộ, chung mốc cao độ. `antennaHeightM` tính từ bề mặt tại nút |
| Thời gian | Mili giây. Mọi khoảng thu và xung sét dùng `[startMs, endMs)`, bao gồm đầu và loại trừ cuối |
| Công suất và suy hao | dBm cho công suất tuyệt đối, dBi cho độ lợi anten, dB cho tỷ số và suy hao. Giá trị suy hao dương trừ khỏi công suất thu |

## 1. Time-on-Air và năng lượng

[`loraAirTime.ts`](../web-app/src/engine/rf/loraAirTime.ts) dùng `loraAirTime` theo [Semtech AN1200.13](https://www.mouser.com/pdfdocs/semtech-lora-modem-design.pdf), [datasheet SX1276/77/78/79, mục 4.1.1](https://cdn.sparkfun.com/assets/7/7/3/2/2/SX1276_Datasheet.pdf#page=27) và nhánh SF > 6 của [driver SX126x, `sx126x_get_lora_time_on_air_numerator`](https://github.com/Lora-net/sx126x_driver/blob/master/src/sx126x.c#L1004-L1055). SF5–6 có quy tắc khác giữa các chip. Engine từ chối các SF ngoài 7–12.

Ký hiệu $PL$ là số byte từ 0 đến 255. $IH=1$ khi dùng implicit header, $IH=0$ với explicit. $CRC=1$ khi bật CRC. $CR$ nhận 1, 2, 3, 4 tương ứng 4/5, 4/6, 4/7, 4/8. Mặc định dùng 8 symbol preamble, explicit, CRC bật và CR 4/5.

$$
T_s=\frac{2^{SF}}{BW_{\mathrm{Hz}}}\ \mathrm{s},\qquad
DE=\begin{cases}1 & T_s\ge 0.016\ \mathrm{s}\\0 & T_s<0.016\ \mathrm{s}\end{cases}
$$

$$
T_{\mathrm{preamble}}=(N_{\mathrm{preamble}}+4.25)T_s
$$

$$
N_{\mathrm{payload}}=8+\max\left(0,\left\lceil
\frac{8PL-4SF+28+16CRC-20IH}{4(SF-2DE)}
\right\rceil\right)(CR+4)
$$

$$
T_{\mathrm{air,ms}}=1000\left(T_{\mathrm{preamble}}+N_{\mathrm{payload}}T_s\right)
$$

Chỉ làm tròn lên **số khối mã hóa**. `timeOnAirMs` giữ phần lẻ để lập lịch. Hàm trả thêm `symbolMs`, `de`, `preambleMs`, `payloadSymbols`, `payloadMs` và `totalSymbols`. DE được quyết định từ thời gian symbol, nên SF11 ở 125 kHz bật DE còn SF11 ở 250 kHz tắt DE.

### Đối chiếu trực tiếp với Semtech

Đã nhập vào [Semtech LoRa Calculator](https://www.semtech.com/design-support/lora-calculator), tab LoRa Calculator, SX1262, 921400000 Hz, các thiết lập mặc định của engine ở trên và LDRO khớp cột DE. Dùng tổng số symbol hiển thị nhân với $T_s$ chưa làm tròn để lấy mốc chính xác cho Vitest.

| SF | BW (kHz) | PL (B) | DE | $T_s$ (ms) | Symbol payload | Tổng symbol | Calculator hiển thị | Engine (ms) |
|---|---|---|---|---|---|---|---|---|
| 7 | 125 | 20 | 0 | 1,024 | 43 | 55,25 | 56,57 ms | 56,576 |
| 11 | 250 | 50 | 0 | 8,192 | 58 | 70,25 | 575,48 ms | 575,488 |
| 12 | 125 | 50 | 1 | 32,768 | 58 | 70,25 | 2,30 s | 2.301,952 |

Máy tính hiển thị riêng phần preamble lập trình, ví dụ 8,19 ms ở dòng 1. Engine tính cả 4,25 symbol bổ sung trong `preambleMs`, cho 12,544 ms ở dòng đó. Tổng thời lượng đã bao gồm phần bổ sung đúng một lần. Phép tính không cộng thời gian khởi động radio, đổi chế độ hay chờ truy cập kênh.

### Dòng tiêu thụ

`radioEnergy({ txMs, rxMs, sleepMs }, profile)` tích phân thời gian của ba trạng thái không chồng lấn trên một thiết bị. Đưa `timeOnAirMs` vào `txMs` cho một lần phát. `rxMs` là thời gian thực sự bật thu, có thể dài hơn một gói. Trạng thái bỏ trống có thời lượng bằng 0.

$$
E_i[\mathrm{mJ}]=\frac{V[\mathrm{V}]I_i[\mathrm{mA}]t_i[\mathrm{ms}]}{1000},
\qquad Q[\mathrm{mAh}]=\frac{\sum I_it_i}{3\,600\,000}
$$

`DEFAULT_RADIO` dùng 3,3 V, TX 118 mA ở ví dụ +22 dBm, RX 5,3 mA, sleep 0,001 mA theo cấu hình mẫu người dùng. Có thể thay riêng `voltageV`, `txMa`, `rxMa`, `sleepMa`. Gói đầu tiên tiêu thụ 22,0306944 mJ ở TX. Đầu ra gồm `txMj`, `rxMj`, `sleepMj`, `totalMj` và `chargeMah`.

**Cần hiệu chuẩn theo thiết bị.** Hồ sơ này chỉ ước tính khối radio. Dòng toàn bo Heltec V4 còn phụ thuộc bộ nguồn, chế độ thu, công suất PA, MCU và ngoại vi. Thay đổi `txDbm` trong ngân sách liên kết cần chọn lại `txMa` phù hợp. Chưa có bảng đo dòng theo công suất cho bo thực.

## 2. Địa hình và truyền sóng

[`propagation.ts`](../web-app/src/engine/rf/propagation.ts) cung cấp `propagation`, `elevationFromGrid`, `fsplDb` và `knifeEdgeLossDb`. Các biểu thức dựa trên [ITU-R P.525](https://www.itu.int/rec/R-REC-P.525/en) và [ITU-R P.526-16, mục 4.1 và 4.5.1](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.526-16-202511-I%21%21PDF-E.pdf).

### 2.1. Mặt cắt và FSPL

1. `getElevation(x,z)` trả cao độ mặt đất hoặc bề mặt vật cản. Cộng chiều cao cột tại hai đầu để có $H_t,H_r$. Nếu bề mặt đã tính nóc nhà thì chiều cao anten tại đó tính từ nóc.
2. $D=\sqrt{(x_r-x_t)^2+(z_r-z_t)^2}$ là cự ly ngang theo mét. Cự ly thẳng giữa hai anten $d=\sqrt{D^2+(H_r-H_t)^2}$ được dùng cho FSPL. Hai vị trí trùng trên mặt phẳng bị từ chối.
3. Chia tuyến thành $2\max(1,\lceil D/(2s)\rceil)$ đoạn với $s=$ `sampleStepM`, mặc định 10 m. Lấy cả hai đầu và trung điểm. Trên 100.000 đoạn, engine báo lỗi để tránh cấp phát quá mức. Nên chọn bước đủ nhỏ để bắt được đỉnh núi, mái nhà hoặc gờ hẹp.
4. Ở tỷ lệ $u$ dọc tuyến, lấy cao độ $g_i$ tại $(x_t+u\Delta x,z_t+u\Delta z)$. Đường ngắm cao $H_i=(1-u)H_t+uH_r$. Đặt $d_1=uD$, $d_2=D-d_1$. Nếu truyền `effectiveEarthRadiusM` bằng $R_e$, cộng độ lồi $b_i=d_1d_2/(2R_e)$ vào mặt cắt. Mặc định $b_i=0$ cho mặt phẳng cục bộ.

$$
L_{\mathrm{FSPL}}=32.44+20\log_{10}(f_{\mathrm{MHz}})+20\log_{10}(d_{\mathrm{km}})
$$

`fsplDb` nhận km, còn `propagation` tự đổi `distanceM` sang km. Dùng hệ số 32,44 theo yêu cầu. Đây là suy hao trường xa giữa anten đẳng hướng. Mô hình không xét ghép trường gần hoặc phản xạ đa đường.

**Dữ liệu địa hình.** `elevationFromGrid` nhận lưới DEM/DSM đã chiếu sang hệ mét, cao độ `elevationsM` theo hàng, số cột và hàng `columns`, `rows`, gốc `originX`, `originZ` và bước `stepXM`, `stepZM` dương. Hàm nội suy song tuyến tính giữa bốn mẫu, từ chối tọa độ ngoài lưới hoặc giá trị không hữu hạn. Cần xử lý mã NoData và hướng trục trước khi đưa vào engine. Có thể truyền trực tiếp callback lấy cao độ từ nguồn khác. Bốn bản đồ minh họa trên UI hiện dùng đơn vị chuẩn hóa, chưa có căn cứ quy đổi thành mét thực địa.

### 2.2. Fresnel và cạnh dao đơn

Với $c=299\,792\,458$ m/s, $\lambda=c/(10^6 f_{\mathrm{MHz}})$. Theo quy ước mặt cắt địa hình của P.526, dùng khoảng cách ngang và chênh cao đứng cho đường truyền gần ngang.

$$
r_1=\sqrt{\frac{\lambda d_1d_2}{d_1+d_2}},\qquad
h_i=g_i+b_i-H_i,\qquad
v_i=h_i\sqrt{\frac{2(d_1+d_2)}{\lambda d_1d_2}}=\frac{\sqrt{2}h_i}{r_1}
$$

`profile` lưu `elevationM`, `earthBulgeM`, `losM`, `clearanceM` bằng $-h_i$, `fresnelM` và `v`. Hai đầu có bán kính 0, `v = null` và được loại khỏi phép tìm cực đại. `losClear` đòi hỏi mọi mẫu trong tuyến có khoảng hở dương. `fresnelClear` đòi hỏi khoảng hở ít nhất bằng **toàn bộ** bán kính thứ nhất.

$$
J(v)=\begin{cases}
0 & v\le -0.78\\
6.9+20\log_{10}\left(\sqrt{(v-0.1)^2+1}+v-0.1\right) & v>-0.78
\end{cases}
$$

Chế độ `single` mặc định dùng $J(\max_i v_i)$ cho cạnh chi phối. Đây là xấp xỉ một cạnh khi có nhiều vật cản. Một vật cản có thể chỉ xâm lấn vùng Fresnel trong khi LOS vẫn thông. Phần xâm lấn nhỏ có thể cho $J=0$ theo ngưỡng trên.

### 2.3. Bullington

Với `diffraction: 'bullington'`, engine dùng phần Bullington của P.526-16, phương trình 49–57. Khi thông LOS, lấy $v_b=\max v_i$. Khi có vật cản vượt đường ngắm, tìm hai đường chân trời theo độ dốc tương đối so với LOS.

$$
s_t=\max_i(h_i/d_1),\quad s_r=\max_i(h_i/d_2),\quad
d_b=D\frac{s_r}{s_t+s_r},\quad h_b=s_td_b
$$

Tính $v_b$ từ $h_b,d_b,D-d_b$ như trên. Nếu chỉ tiếp xúc đường ngắm thì dùng $v_b=0$, tránh chia cho 0. Kết quả sau hiệu chỉnh dùng $D_{\mathrm{km}}=D/1000$.

$$
L_{uc}=J(v_b),\qquad L_b=L_{uc}+(1-e^{-L_{uc}/6})(10+0.02D_{\mathrm{km}})
$$

`edge` mô tả cạnh thực hoặc điểm Bullington tương đương. `pathLossDb = fsplDb + diffractionDb`, chọn đúng một phương pháp. Chưa triển khai phương pháp đầy đủ Delta-Bullington ở mục 4.5.2 với mặt đất trơn và nhiễu xạ địa cầu.

**Mốc kiểm tra.** Với 921,4 MHz, tuyến ngang 1 km và hai cột 20 m trên nền 0 m, FSPL là 91,729 dB và $r_1$ tại giữa tuyến là 9,019 m. Đỉnh ở cao độ 70 m vượt LOS 50 m cho $v=7,8402$. Mức cộng thêm là 30,732 dB theo cạnh dao đơn hoặc 40,692 dB theo Bullington. Trên nền trống của cùng ca kiểm tra, mức cộng thêm bằng 0.

## 3. Thời tiết ở 920–923 MHz

[`weatherModel.ts`](../web-app/src/engine/rf/weatherModel.ts) tách suy hao trên đường truyền khỏi nhiễu ở bộ thu. Bảng dưới là **kịch bản có thể cấu hình**, chưa được hiệu chuẩn theo địa điểm. Các mức tán cây, shadowing và xung sét là đầu vào mô phỏng theo yêu cầu.

| `condition` | Mưa $R$ (mm/h) | `wetLossDb` nếu có vật cản ướt | `sigmaDb` |
|---|---|---|---|
| `Clear` | 0 | 0 dB | 2 dB |
| `Rain` | 25 | 5 dB | 4 dB |
| `Storm` | 100 | 9 dB | 7 dB |

### 3.1. Suy hao trực tiếp do mưa và bề mặt ướt

[ITU-R P.838-3, phương trình 1 và bảng 5](https://www.itu.int/dms_pubrec/itu-r/rec/p/R-REC-P.838-3-200503-I%21%21PDF-E.pdf) xác định $\gamma_R=kR^\alpha$ từ 1 đến 1.000 GHz. **920–923 MHz nằm ngoài miền này.** Engine lấy điểm biên 1 GHz phân cực ngang làm xấp xỉ, $k=0.0000259$, $\alpha=0.9691$. Các hệ số này không phải số đo tại 921,4 MHz. Giả sử mưa đều trên đường truyền.

$$
L_{\mathrm{rain}}=\gamma_R\,d_{\mathrm{km}}
$$

Với 100 mm/h, $\gamma_R\approx0.0022465$ dB/km, nhỏ hơn 0,05 dB/km. Giá trị do công thức tạo ra, không dùng phép cắt ngưỡng. `rainRateMmH` cho phép đặt lượng mưa khác.

`clutter: 'open'` không cộng suy hao do vật cản ướt. Với `'foliage'` hoặc `'urban'` trong Rain/Storm, cộng `wetLossDb` một lần cho cả tuyến, cấu hình được trong 3–10 dB. Nơi gọi xác định tuyến có xuyên vùng đó hay không. Không cộng lặp theo mỗi điểm lấy mẫu. Nếu dữ liệu nền đã bao gồm hiệu ứng ướt thì cần tránh tính hai lần.

### 3.2. Shadowing có thể tái lập

[`mulberry32`](../web-app/src/engine/sim/random.ts) tạo chuỗi giả ngẫu nhiên cục bộ từ 32 bit thấp của seed nguyên an toàn. Dùng Box–Muller với hai mẫu $U_1,U_2$ trong $[0,1)$.

$$
X_{\mathrm{dB}}=\sigma\sqrt{-2\ln(1-U_1)}\cos(2\pi U_2),
\qquad L_{\mathrm{weather}}=L_{\mathrm{rain}}+L_{\mathrm{wet}}+X_{\mathrm{dB}}
$$

$X$ là biến chuẩn trong dB nên hệ số ở miền công suất tuyến tính có phân bố log-normal. Giữ cả giá trị âm của $X$. `sigmaDb: 0` tắt biến thiên. Dùng cùng seed cho cùng tuyến và khoảng thời gian để so sánh A/B, đổi seed khi chủ động lấy mẫu mới. Engine không tự giả định thời gian tương quan hay trường ngẫu nhiên không gian. Tên đầu ra tổng của `weatherModel` là `lossDb`.

### 3.3. Nền nhiễu và xung sét

Theo [Semtech AN1200.13, phương trình 1](https://www.mouser.com/pdfdocs/semtech-lora-modem-design.pdf#page=3), với mật độ nhiễu nhiệt xấp xỉ −174 dBm/Hz ở nhiệt độ phòng và hệ số nhiễu $NF$ mặc định 6 dB, `thermalNoiseFloorDbm` tính

$$
N_0=-174+10\log_{10}(BW_{\mathrm{Hz}})+NF_{\mathrm{dB}}.
$$

BW 125 kHz cho $N_0=-117.0309$ dBm. `lightningStrike(startMs, durationMs, seed)` sinh xung có biên độ từ 4 đến dưới 10 dB. Có thể truyền sự kiện tường minh từ 4 đến 10 dB, gồm cả hai cận. Bộ lập lịch bên ngoài quyết định khi nào xảy ra sét và thời lượng, có thể chia sẻ cùng sự kiện với cảnh 3D.

`noiseDuringPacketDbm` dùng $N=N_0+\max(\Delta N_i)$ trong các xung chồng thời gian thu. Không có xung thì $N=N_0$. Đây là tiêu chí lấy mức đỉnh bảo thủ cho cả gói. Xung chỉ chạm đầu hoặc cuối không làm đổi nền nhiễu. Xung chồng nhau lấy mức tăng lớn nhất. Độ nâng nền nhiễu không cộng thêm vào `lossDb`.

## 4. Bộ thu và va chạm

[`receiver.ts`](../web-app/src/engine/rf/receiver.ts) áp dụng các ngưỡng từ [Semtech SX1276/77/78/79, bảng 13](https://cdn.sparkfun.com/assets/7/7/3/2/2/SX1276_Datasheet.pdf#page=27). `sensitivityDbm` trả độ nhạy **tính theo mô hình**. Giá trị thực phụ thuộc chip, băng thông, bộ khuếch đại, chế độ thu và điều kiện đo.

| SF | 7 | 8 | 9 | 10 | 11 | 12 |
|---|---|---|---|---|---|---|
| $SNR_{\min}$ (dB) | −7,5 | −10 | −12,5 | −15 | −17,5 | −20 |
| $RSSI_{\min}$ (dBm), BW 125 kHz, NF 6 dB | −124,53 | −127,03 | −129,53 | −132,03 | −134,53 | −137,03 |

$$
P_r=P_t+G_t+G_r-L_{\mathrm{system}}-L_{\mathrm{path}}-L_{\mathrm{weather}},
\qquad RSSI_{\min}=N_0+SNR_{\min},\qquad SNR=P_r-N
$$

`receivedPowerDbm` tính $P_r$. Nếu đầu vào đã là EIRP, tránh cộng độ lợi phát lần thứ hai. `receivePackets` nhận danh sách các gói đến cùng bộ thu, giữ thứ tự và thông tin đầu vào. Quyết định theo thứ tự sau.

1. `BELOW_SENSITIVITY` khi RSSI dưới độ nhạy danh định.
2. `LOW_SNR` khi có đủ công suất danh định nhưng $P_r<N+SNR_{\min}$, ví dụ có xung sét.
3. `COLLISION` khi có gói khác cùng `frequencyMHz`, cùng SF và chồng thời gian mà công suất gói xét không vượt gói kia ít nhất 6 dB. Hai gói A, B chồng nhau khi $t_{A0}<t_{B1}$ và $t_{B0}<t_{A1}$.
4. Các trường hợp còn lại trả `decoded: true`, `reason: null`. Có thể đọc `noiseFloorDbm`, `snrDb`, `snrMinDb` và `rssiMinDbm` để giải thích kết quả.

**Capture Effect** dùng ngưỡng 6 dB theo yêu cầu. Khi cả hai đủ độ nhạy, chênh 7 dB hoặc đúng 6 dB giữ gói mạnh, còn 3 dB làm cả hai rớt vì va chạm. Với nhiều gói, áp dụng điều kiện cặp cho từng gói chồng trực tiếp. Tín hiệu dưới độ nhạy vẫn có thể gây nhiễu. Chỉ mô phỏng kết quả giải mã tương đương lỗi CRC, không tính CRC trên từng bit. Chưa xét khóa preamble, nhiễu xuyên SF, phổ chồng một phần, tổng công suất nhiều nguồn hoặc xác suất lỗi bit. Thuật toán so từng cặp có độ phức tạp $O(n^2)$, nên truyền vào cửa sổ gói có khả năng chồng nhau tại từng máy thu.

## 5. Ghép các module và tái lập kết quả

Ví dụ TypeScript trong engine, với đầu vào thời gian theo đồng hồ mô phỏng.

~~~ts
import { loraAirTime, radioEnergy } from './rf/loraAirTime'
import { propagation } from './rf/propagation'
import { weatherModel, lightningStrike } from './rf/weatherModel'
import { receivedPowerDbm, receivePackets } from './rf/receiver'

const phy = { sf: 7, bandwidthHz: 125_000, frequencyMHz: 921.4 }
const { timeOnAirMs } = loraAirTime({ ...phy, payloadBytes: 20 })
const energy = radioEnergy({ txMs: timeOnAirMs, rxMs: 100, sleepMs: 500 })
const link = propagation({
  frequencyMHz: phy.frequencyMHz,
  tx: { x: 0, z: 0, antennaHeightM: 20 },
  rx: { x: 1000, z: 0, antennaHeightM: 20 },
  getElevation: (x, _z) => Math.abs(x - 500) < 5 ? 70 : 0,
})
const weather = weatherModel({
  condition: 'Storm', clutter: 'foliage', seed: 51, distanceM: link.distanceM,
})
const rssiDbm = receivedPowerDbm({
  txDbm: 22, pathLossDb: link.pathLossDb, weatherLossDb: weather.lossDb,
})
const arrivals = [{ ...phy, rssiDbm, startMs: 0, endMs: timeOnAirMs }]
const reception = receivePackets(arrivals, { strikes: [lightningStrike(20, 10, 75)] })
~~~

Chạy trong `web-app/`. Các mốc đối chiếu nằm trong [`src/tests/rf.test.ts`](../web-app/src/tests/rf.test.ts).

| Lệnh | Phạm vi |
|---|---|
| `npm test` | Toàn bộ test, gồm kiểm tra giới hạn phụ thuộc của engine |
| `npm run test:rf` | Test RF và độ phủ V8 của các module RF cùng PRNG |
| `npm run build` | Kiểm tra kiểu ứng dụng, kiểm tra riêng engine với ES2022 không DOM rồi build Vite |

Các test xác nhận phép tính, điều kiện biên và tính tái lập. Dự báo cự ly thực cần hiệu chuẩn bằng cao độ, công suất, đặc tính anten, dữ liệu thời tiết và phép đo trên thiết bị tại địa điểm cụ thể.

## Kết nối sandbox 3D

`elevationFromGrid` mặc định vẫn nội suy song tuyến tính. Bốn bản đồ dùng `interpolation: 'triangular'` theo cùng đường chéo với lưới 3D. [surfaceFromGrid](../web-app/src/engine/rf/surface.ts) bổ sung các mái nhà hình chữ nhật. Xem [quy ước địa hình và lớp phủ](SCENE.md) để biết cách tính hệ số ướt theo mặt cắt. Phản xạ ánh sáng trên mặt nước và kính chỉ có tác dụng hiển thị.
