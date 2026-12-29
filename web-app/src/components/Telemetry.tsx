import { Activity, ChevronDown, ChevronUp, Radio, X } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { thermalNoiseFloorDbm } from '../engine/rf/weatherModel'
import { type Totals } from '../engine/sim/metrics'
import { focusPacket, useLive, type VisualEvent } from '../scene/playback'
import { observedPath } from '../scene/vfx/trace'
import { describeEvent } from '../scene/vfx/events'
import { edit, nameOf, useArena } from '../store/arena'

const display = (v: number | undefined | null, precision = 1) => (v == null ? '—' : v.toFixed(precision))
function Statistics() {
  const { comparison, protocol, nodes, selected, radio } = useArena()
  const stats = useLive((s) => s.totals),
    other = useLive((s) => s.other),
    rise = useLive((s) => s.riseDb)
  const noise =
    thermalNoiseFloorDbm(
      nodes.find((n) => n.id === selected)?.bandwidthHz ?? radio.bandwidthHz,
      radio.noiseFigureDb,
    ) + rise
  const lines: [string, string, (t: Totals) => string][] = [
    ['PDR', '%', (v) => display(v.pdr)],
    ['Độ trễ TB', 'ms', (v) => display(v.latencyMs)],
    ['Time-on-Air', 'ms', (v) => display(v.toaMs, 2)],
    ['TX / phụ trội', '', (v) => v.tx + ' / ' + v.overhead],
    ['Va chạm', '', (v) => String(v.collisions)],
    ['Điện lượng', 'mAh', (v) => display(v.mah, 4)],
    ['Nền nhiễu', 'dBm', () => display(noise)],
  ]
  if (comparison)
    return (
      <div className="ab-stats">
        <div className="row">
          <b>A · {protocol}</b>
          <b className="side-B">B · {comparison}</b>
        </div>
        <table>
          <thead>
            <tr>
              <th>Chỉ số</th>
              <th>A</th>
              <th>B</th>
            </tr>
          </thead>
          <tbody>
            {lines.map(([label, unit, render]) => (
              <tr key={label}>
                <td>
                  {label} {unit}
                </td>
                <td>{render(stats)}</td>
                <td>{other ? render(other) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <small>Inspector và Gói tin hiển thị A.</small>
      </div>
    )
  return (
    <>
      <div className="headline">
        {lines.slice(0, 2).map(([k, u, render]) => (
          <div
            key={k}
            title={
              k === 'PDR'
                ? stats.delivered + ' / ' + stats.sent + ' tin đã đến đích'
                : 'Tính từ lúc gửi đến khi ứng dụng nhận'
            }
          >
            <small>{k}</small>
            <strong>
              {render(stats)} <span>{u}</span>
            </strong>
          </div>
        ))}
      </div>
      <dl className="readings">
        {lines.slice(2).map(([k, u, render]) => (
          <div key={k} className={'row ' + (u === 'dBm' && rise ? 'surge' : '')}>
            <dt>{k}</dt>
            <dd>
              {render(stats)} {u}
            </dd>
          </div>
        ))}
      </dl>
    </>
  )
}
function Detail({ event }: { event: VisualEvent }) {
  const hops = observedPath(event)
  return (
    <section className="packet-detail">
      <div className="row">
        <b>
          {event.messageId != null ? '#' + event.messageId + ' · ' : ''}
          {event.kind ?? event.type}
          {event.bytes != null ? ' · ' + event.bytes + ' B' : ''}
        </b>
        <button aria-label="Bỏ chọn gói" onClick={() => focusPacket()}>
          <X size={15} />
        </button>
      </div>
      <small>{hops.map(nameOf).join(' → ')}</small>
      {event.nextHop != null && event.nextHop >= 0 && event.mode === 'DIRECT' && (
        <small>Chặng kế tiếp · {nameOf(event.nextHop)}</small>
      )}
      {event.path &&
        event.hop !== undefined &&
        (event.protocol === 'MeshPhyr' || event.protocol === 'MeshCore') && (
          <small>
            Hop {event.hop} · Path {event.path.join(' → ') || '∅'}
          </small>
        )}
      {event.tag != null && (
        <small>
          Tag {event.tag}
          {event.time == null ? '' : ' · Time ' + event.time}
        </small>
      )}
      {event.rssiDbm !== undefined && (
        <dl className="readings">
          {(
            [
              ['RSSI', event.rssiDbm],
              ['SNR', event.snrDb],
              ['Path Loss', event.pathLossDb],
              ['Diffraction Loss', event.diffractionDb],
              ['Weather Loss', event.weatherLossDb],
            ] as const
          ).map(([label, v]) => (
            <div className="row" key={label}>
              <dt>{label}</dt>
              <dd>
                {display(v, 2)} {label === 'RSSI' ? 'dBm' : 'dB'}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <small>{describeEvent(event, event.sf ?? 7)}</small>
      {event.type === 'TX_START' && <small>Chưa có phép đo thu cho sự kiện này.</small>}
    </section>
  )
}
function PacketLog() {
  const events = useLive((s) => s.events),
    focused = useLive((s) => s.focus)
  const rows = useMemo(() => {
    const received = new Set<number>()
    return events
      .slice()
      .reverse()
      .filter((e) => {
        if (e.type.startsWith('RX_')) {
          if (e.txId != null && !e.overheard) received.add(e.txId)
          return true
        }
        return e.type === 'TX_START'
          ? !received.has(e.txId!)
          : [
              'RETRY',
              'WARNING',
              'TX_ABORT',
              'QUEUE_DROP',
              'TIMEOUT',
              'LIGHTNING',
              'NODE_STATE',
              'ROUTE_LEARNED',
              'ROUTE_EXPIRED',
              'IMPLICIT_ACK',
              'ACKED',
              'DELIVERED',
            ].includes(e.type)
      })
  }, [events])
  // New arrivals prepend rows. Keep a reader's current row at the same screen offset.
  const list = useRef<HTMLDivElement>(null!)
  const anchor = useRef<{ row: Element; offset: number } | null>(null)
  const remember = () => {
    const box = list.current
    const top = box.getBoundingClientRect().top
    const row = document.elementFromPoint(box.getBoundingClientRect().left + 16, top + 8)?.closest('button,p')
    anchor.current = row && box.contains(row) ? { row, offset: row.getBoundingClientRect().top - top } : null
  }
  useLayoutEffect(() => {
    const box = list.current,
      saved = anchor.current
    if (!saved || !box.contains(saved.row)) return
    const offset = saved.row.getBoundingClientRect().top - box.getBoundingClientRect().top
    box.scrollTop += offset - saved.offset
  }, [rows])
  return (
    <div className="log-wrap">
      {focused && <Detail event={focused} />}
      <div
        className="packet-log"
        ref={list}
        onPointerEnter={remember}
        onPointerLeave={() => {
          if (!list.current.scrollTop) anchor.current = null
        }}
        onScroll={() => (list.current.scrollTop ? remember() : (anchor.current = null))}
      >
        {!rows.length ? (
          <p>Gửi gói hoặc chạy Burst để xem từng chặng.</p>
        ) : (
          rows.map((e) => {
            const failed =
              e.type.includes('DROP') ||
              e.type === 'WARNING' ||
              e.type === 'TX_ABORT' ||
              e.type === 'TIMEOUT' ||
              e.type === 'ROUTE_EXPIRED'
            return e.type === 'LIGHTNING' || e.type === 'NODE_STATE' ? (
              <p key={e.index}>
                {e.atMs.toFixed(1)} ms · {e.nodeId ? nameOf(e.nodeId) : ''} {describeEvent(e, 7)}
              </p>
            ) : (
              <button
                key={e.index}
                aria-pressed={focused?.index === e.index}
                onClick={() => focusPacket(focused?.index === e.index ? undefined : e)}
              >
                <div className="row">
                  <b>
                    {e.messageId != null ? '#' + e.messageId + ' · ' : ''}
                    {e.mode ?? e.type} {e.kind === 'ROUTE_TABLE' ? 'ROUTING' : e.kind}
                  </b>
                  <time>{e.atMs.toFixed(1)} ms</time>
                </div>
                <div className="row">
                  <small>
                    {e.peerId !== undefined && e.type.startsWith('RX_') ? 'N' + e.peerId + ' → ' : ''}N
                    {e.nodeId}
                  </small>
                  <small className={failed ? 'bad' : 'good'}>
                    {e.type === 'DELIVERED'
                      ? 'Đã giao · ' + e.payloadBytes + ' B'
                      : e.type === 'RX_SUCCESS'
                        ? (e.overheard ? 'Nghe ngoài tuyến · ' : 'RX · ') + display(e.snrDb) + ' dB'
                        : e.type === 'TX_START'
                          ? display(e.durationMs) + ' ms'
                          : describeEvent(e, 7)}
                  </small>
                </div>
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}
export function Telemetry() {
  const { drawer, comparison } = useArena()
  const open = (which: typeof drawer) => {
    if (which !== 'log') focusPacket()
    edit({ drawer: which, ...(window.innerWidth <= 950 ? { panel: null } : {}) })
  }
  if (drawer === 'closed')
    return (
      <button className="glass open-telemetry" onClick={() => open('metrics')}>
        <Activity size={18} />
        Telemetry
        <ChevronUp size={16} />
      </button>
    )
  return (
    <aside
      className={'plate telemetry ' + (comparison || drawer === 'log' ? 'wide' : '')}
      aria-label="Telemetry"
    >
      <div className="row telemetry-top">
        <button aria-pressed={drawer === 'metrics'} onClick={() => open('metrics')}>
          <Activity size={16} />
          Telemetry
        </button>
        <button aria-pressed={drawer === 'log'} onClick={() => open('log')}>
          <Radio size={15} />
          Gói tin
        </button>
        <button title="Thu gọn" aria-label="Thu gọn Telemetry" onClick={() => open('closed')}>
          <ChevronDown size={17} />
        </button>
      </div>
      {drawer === 'log' ? <PacketLog /> : <Statistics />}
    </aside>
  )
}
