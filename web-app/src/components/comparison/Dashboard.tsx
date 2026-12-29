import { useEffect, useRef, useState } from 'react'
import { Line, LineChart, ResponsiveContainer, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts'
import { ChartNoAxesCombined, Download, Pause, Play, X } from 'lucide-react'
import { edit, useArena } from '../../store/arena'
import { useLive } from '../../scene/playback'
import { INTERVAL_MS, summarize, type PairedRun, type Sample } from '../../scene/comparison/match'
import { download } from '../../scene/comparison/report'
import { labelOf } from './ArenaBar'

type Row = ReturnType<typeof summarize>[number]
const num = (n: number | null, digits: number) => (n == null ? '—' : n.toFixed(digits))
const seconds = (n: number) => Number((n / 1000).toFixed(2)) + 's'
function Trend({ data, row }: { data: Sample[]; row: Row }) {
  const { name, key, unit, digits } = row
  return (
    <section className="trend" aria-label={name}>
      <div className="row">
        <h3>
          {name} <small>{unit}</small>
        </h3>
        <span>
          <strong className="side-A">A {num(row.A, digits)}</strong> ·{' '}
          <strong className="side-B">B {num(row.B, digits)}</strong>
        </span>
      </div>
      <div className="plot">
        <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
          <LineChart data={data} margin={{ top: 5, right: 16, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="#344657" vertical={false} strokeDasharray="3 4" />
            <XAxis
              type="number"
              dataKey="atMs"
              domain={[0, Math.max(1000, data.at(-1)!.atMs)]}
              tickCount={5}
              tickFormatter={seconds}
              minTickGap={22}
              axisLine={false}
              tickLine={false}
              stroke="#c0cfe1"
              height={22}
            />
            <YAxis
              width={key === 'meanMah' ? 64 : 44}
              allowDecimals={key !== 'tx'}
              domain={key === 'pdr' ? [0, 100] : [0, 'auto']}
              tickCount={4}
              stroke="#c0cfe1"
              axisLine={false}
              tickLine={false}
              tickFormatter={(n) => String(Number(Number(n).toPrecision(3)))}
            />
            <Tooltip
              isAnimationActive={false}
              contentStyle={{
                color: '#f5f9ff',
                background: '#0c1a2b',
                border: '1px solid #617890',
                borderRadius: 12,
              }}
              labelFormatter={(ms) => seconds(Number(ms))}
              formatter={(v) => num(Number(v), digits) + ' ' + unit}
            />
            {(['A', 'B'] as const).map((s) => (
              <Line
                key={s}
                type="linear"
                name={s}
                dataKey={s + '.' + key}
                isAnimationActive={false}
                dot={data.length <= 2 ? { r: 3 } : false}
                activeDot={{ r: 4 }}
                stroke={s === 'A' ? '#65bdff' : '#d3a2ff'}
                strokeWidth={s === 'A' ? 2.8 : 2.3}
                strokeDasharray={s === 'B' ? '7 4' : undefined}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  )
}
function analysis(row: Row) {
  if (row.better === null) return 'Chưa đủ dữ liệu'
  if (row.better === 'tie') return 'Bằng nhau'
  const amount = Math.abs(row.delta!)
  const delta = amount < 10 ** -row.digits ? amount.toPrecision(2) : num(amount, row.digits)
  return (
    row.better +
    (row.key === 'pdr' ? ' cao hơn ' : ' thấp hơn ') +
    delta +
    ' ' +
    (row.key === 'pdr' ? 'điểm %' : row.unit)
  )
}
function Summary({ run }: { run: PairedRun }) {
  const sample = run.current!
  const rows = summarize(sample)
  const stride = Math.max(1, Math.ceil(run.samples.length / 240))
  const chart: Sample[] = []
  for (let i = 0; i < run.samples.length; i += stride) chart.push(run.samples[i]!)
  if (chart.at(-1)?.atMs !== sample.atMs) chart.push(sample)
  const { A, B } = sample
  const c = run.configs.A
  return (
    <>
      <div className="match-meta">
        <span className="side-A">
          A · {labelOf(c.protocol)}{' '}
          <b>
            {A.delivered}/{A.sent} tin
          </b>
        </span>
        <span className="side-B">
          B · {labelOf(run.configs.B.protocol)}{' '}
          <b>
            {B.delivered}/{B.sent} tin
          </b>
        </span>
        <small>
          {c.nodes.length} node · Seed {c.seed} · RF chung · {sample.atMs.toFixed(1)} ms
        </small>
      </div>
      {!A.sent && (
        <p className="empty-match">Chưa gửi tin. Dùng Gửi gói, Burst hoặc Kịch bản để đo PDR và độ trễ.</p>
      )}
      <div className="trend-grid">
        {rows.map((row) => (
          <Trend key={row.key} data={chart} row={row} />
        ))}
      </div>
      <div className="table-wrap">
        <table aria-label="Phân tích phiên">
          <thead>
            <tr>
              <th>Chỉ số</th>
              <th>A</th>
              <th>B</th>
              <th>Chênh lệch trong phiên</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <td>
                  {row.name} <small>({row.unit})</small>
                </td>
                <td>{num(row.A, row.digits)}</td>
                <td>{num(row.B, row.digits)}</td>
                <td className={'side-' + row.better}>{analysis(row)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="notes">
        {A.delivered !== B.delivered ? 'Số tin đã giao khác nhau. ' : ''}
        Độ trễ chỉ tính tin đã giao. PDR tính cả tin đang truyền. Tổng TX gồm cả gói điều khiển và phát lại.
        Điện lượng ước tính chia cho {c.nodes.length} node ban đầu. Mỗi mẫu cách {INTERVAL_MS} ms, báo cáo giữ
        đầy đủ mẫu và log hai bên.
      </p>
    </>
  )
}
export default function Dashboard() {
  const dialog = useRef<HTMLDialogElement>(null!)
  const run = useLive((s) => s.match)
  const paused = useArena((s) => s.paused)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  // Refresh on the simulation sampling cadence, including new events while paused.
  useLive((s) => (paused ? s.sample : Math.floor(s.time / INTERVAL_MS)))
  useEffect(() => {
    const el = dialog.current
    el.showModal()
    setReady(true)
    return () => el.close()
  }, [])
  const close = () => edit({ dashboard: false })
  return (
    <dialog
      aria-label="Đối chuẩn A/B"
      ref={dialog}
      className="scrim"
      onCancel={close}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section className="modal plate dashboard">
        <div className="match-toolbar">
          <ChartNoAxesCombined size={22} />
          <h2>Đối chuẩn A/B</h2>
          <button
            aria-label={paused ? 'Tiếp tục phiên' : 'Tạm dừng phiên'}
            onClick={() => edit({ paused: !paused })}
          >
            {paused ? <Play size={15} /> : <Pause size={15} />}
          </button>
          {(['json', 'csv'] as const).map((fmt) => (
            <button
              key={fmt}
              className="export"
              aria-label={'Xuất ' + fmt.toUpperCase()}
              disabled={!run?.current}
              onClick={() => {
                if (!run) return
                try {
                  download(run, fmt)
                  setError('')
                } catch {
                  setError('Không thể xuất báo cáo. Hãy kiểm tra bộ nhớ của trình duyệt.')
                }
              }}
            >
              <Download size={15} />
              <span>{fmt.toUpperCase()}</span>
            </button>
          ))}
          <button aria-label="Đóng đối chuẩn" onClick={close}>
            <X size={18} />
          </button>
        </div>
        {error && (
          <p className="bad" role="alert">
            {error}
          </p>
        )}
        {ready && run?.current ? <Summary run={run} /> : <p role="status">Đang chờ dữ liệu đồng bộ…</p>}
      </section>
    </dialog>
  )
}
