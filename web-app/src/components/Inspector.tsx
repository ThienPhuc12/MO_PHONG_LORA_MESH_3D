import { useState, type ReactNode } from 'react'
import { CheckCheck, ChevronDown, PanelRightClose, Power, Radio, RadioTower, Trash2 } from 'lucide-react'
import type { Role, SimNode } from '../engine/sim'
import {
  edit,
  nameOf,
  relay,
  removeSelected,
  restart,
  roles,
  roleLabel,
  selectNode,
  updateNode,
  useArena,
} from '../store/arena'
import { setPower, useLive } from '../scene/playback'

function NumberField({
  label,
  value,
  min,
  max,
  unit,
  step = 1,
  change,
}: {
  label: string
  value: number
  min: number
  max: number
  unit?: string
  step?: number
  change: (v: number) => void
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <span className="numeric">
        <input
          type="number"
          key={value}
          aria-label={label}
          defaultValue={value}
          min={min}
          max={max}
          step={step}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
          onBlur={(e) => {
            const input = e.currentTarget
            if (!input.value || !Number.isFinite(input.valueAsNumber)) {
              input.value = String(value)
              return
            }
            const v = Math.min(
              max,
              Math.max(min, Number((Math.round(input.valueAsNumber / step) * step).toFixed(3))),
            )
            input.value = String(v)
            if (v !== value) change(v)
          }}
        />
        {unit && <small>{unit}</small>}
      </span>
    </label>
  )
}
function Choice({
  label,
  children,
  value,
  change,
}: {
  label: string
  children: ReactNode
  value: number | string
  change: (v: string) => void
}) {
  return (
    <label className="field">
      {label}
      <select value={value} onChange={(e) => change(e.target.value)}>
        {children}
      </select>
    </label>
  )
}
function Range({
  label,
  value,
  unit,
  min,
  max,
  node,
  field,
}: {
  label: string
  value: number
  unit: string
  min: number
  max: number
  node: SimNode
  field: 'gainDbi' | 'antennaHeightM' | 'txDbm'
}) {
  const [sliding, setSliding] = useState(false)
  const finish = () => {
    if (sliding) {
      setSliding(false)
      restart()
    }
  }
  return (
    <label className="range">
      <span>
        {label}
        <strong>
          {value} {unit}
        </strong>
      </span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        value={value}
        style={{ backgroundSize: ((value - min) / (max - min)) * 100 + '% 4px' }}
        onChange={(e) => {
          setSliding(true)
          updateNode(node.id, { [field]: +e.target.value }, false)
        }}
        onKeyUp={finish}
        onBlur={finish}
        onPointerUp={finish}
        onPointerCancel={finish}
      />
    </label>
  )
}
function Internal({ id }: { id: number }) {
  const snapshot = useLive((s) => s.snapshot)
  if (snapshot?.nodeId !== id) return <p role="status">Đang đồng bộ…</p>
  const { queues, dedup, routes } = snapshot
  return (
    <div className="internal">
      <h3>Hàng đợi RTOS</h3>
      {!queues.length ? (
        <small>Không có hàng đợi RTOS đang chạy.</small>
      ) : (
        queues.map((q) => {
          const usage = q.capacity ? (100 * q.pending) / q.capacity : 0
          return (
            <div key={q.name} className="queue">
              <div className="row">
                <span>{q.name}</span>
                <b>
                  {q.pending}/{q.capacity} · {usage.toFixed(0)}%
                </b>
              </div>
              <progress max={100} value={usage} aria-label={q.name} />
              {!!q.workers && (
                <small>
                  {q.active}/{q.workers} worker đang xử lý
                </small>
              )}
            </div>
          )
        })
      )}
      <h3>
        Routing Table / Path Cache <b>{routes.length}</b>
      </h3>
      {!routes.length ? (
        <small>Chưa có tuyến đã học.</small>
      ) : (
        routes.map((r) => (
          <div className="internal-row" key={r.dst}>
            <b>{nameOf(r.dst)}</b>
            <span>
              {r.nextHop !== undefined
                ? 'Qua ' + nameOf(r.nextHop)
                : r.path?.length
                  ? 'Hash ' + r.path.join(' → ')
                  : 'Trực tiếp'}{' '}
              · {r.hops} hop
            </span>
          </div>
        ))
      )}
      <h3>
        Dedup Table <b>{dedup.length}</b>
      </h3>
      {dedup.length ? (
        <ul>
          {dedup
            .slice()
            .reverse()
            .map((key) => (
              <li key={key}>{key}</li>
            ))}
        </ul>
      ) : (
        <small>Chưa có gói trong bộ nhớ.</small>
      )}
    </div>
  )
}
export function Inspector() {
  const { nodes, protocol, selected, radio, terrain } = useArena()
  const node = nodes.find((n) => n.id === selected)!
  const status = useLive((s) => (s.snapshot?.nodeId === selected ? s.snapshot.state : undefined))
  const surfaceM = useLive((s) => (s.snapshot?.nodeId === selected ? s.snapshot.elevationM : undefined))
  const [tab, setTab] = useState('Vô tuyến')
  const [confirm, setConfirm] = useState(false)
  const [applied, setApplied] = useState<number>()
  const revision = useArena((s) => s.revision)
  const isMesher = protocol === 'LoRaMesher',
    phyr = protocol === 'MeshPhyr',
    p2p = protocol === 'LoRaP2P'
  const hop = phyr ? 64 : isMesher ? 5 : protocol === 'MeshCore' ? 63 : 3
  const retries = phyr ? 3 : protocol === 'MeshCore' ? 2 : protocol === 'Meshtastic' ? 4 : 0
  const on = node.alive !== false
  const Icon = relay(node) ? RadioTower : Radio
  const cfg = {
    frequencyMHz: node.frequencyMHz ?? radio.frequencyMHz,
    sf: node.sf ?? radio.sf,
    bandwidthHz: node.bandwidthHz ?? radio.bandwidthHz,
    codingRate: node.codingRate ?? radio.codingRate,
    txDbm: node.txDbm ?? radio.txDbm ?? 14,
    gainDbi: node.gainDbi ?? 0,
    antennaHeightM: node.antennaHeightM,
    networkId: node.networkId ?? 0,
    hopLimit: node.hopLimit ?? hop,
    maxRetries: node.maxRetries ?? retries,
    payloadBytes: node.payloadBytes ?? 20,
    queueSize: node.queueSize ?? (phyr ? 16 : 10),
    workers: node.workers ?? (phyr ? 3 : 1),
    workMs: node.workMs ?? (phyr ? 1 : 2),
  }
  const change = (patch: Partial<SimNode>) => updateNode(selected, patch)
  return (
    <aside className="plate inspector" aria-label="Inspector">
      <div className="row inspector-title">
        <div className={'node-icon ' + (relay(node) ? 'gold' : '')}>
          <Icon size={22} />
        </div>
        <label className="pick node-name">
          {nameOf(node.id)}
          <ChevronDown size={14} />
          <select
            aria-label="Node đang chỉnh"
            value={node.id}
            onChange={(e) => selectNode(+e.target.value, true)}
          >
            {nodes.map((n) => (
              <option value={n.id} key={n.id}>
                {nameOf(n.id)}
              </option>
            ))}
          </select>
        </label>
        <span className={'state ' + (on ? 'good' : 'bad')}>
          <i className="dot" />
          {on ? (status ?? '…') : 'SLEEP'}
        </span>
        <button
          title="Thu gọn Inspector"
          aria-label="Thu gọn Inspector"
          onClick={() => edit({ panel: null })}
        >
          <PanelRightClose size={18} />
        </button>
      </div>
      <div className="row role">
        <select
          aria-label="Vai trò"
          value={node.role}
          onChange={(e) => change({ role: e.target.value as Role })}
        >
          {roles[protocol].map((r) => (
            <option key={r} value={r}>
              {roleLabel(protocol, r)}
            </option>
          ))}
        </select>
        <small>Cao độ {(surfaceM ?? terrain.getElevation(node.x, node.z)).toFixed(1)} m</small>
      </div>
      <div className="switch tabs">
        {['Vô tuyến', 'Giao thức', 'Trạng thái'].map((label) => (
          <button key={label} aria-pressed={tab === label} onClick={() => setTab(label)}>
            {label}
          </button>
        ))}
      </div>
      <div className="inspector-scroll">
        {tab === 'Vô tuyến' ? (
          <>
            <div className="field-grid">
              <NumberField
                label="AS923-2"
                value={cfg.frequencyMHz}
                min={920}
                max={923}
                step={0.1}
                unit="MHz"
                change={(frequencyMHz) => change({ frequencyMHz })}
              />
              <Choice label="Spreading factor" value={cfg.sf} change={(v) => change({ sf: +v })}>
                {[7, 8, 9, 10, 11, 12].map((v) => (
                  <option value={v} key={v}>
                    SF{v}
                  </option>
                ))}
              </Choice>
              <Choice label="Băng thông" value={cfg.bandwidthHz} change={(v) => change({ bandwidthHz: +v })}>
                {[125, 250, 500].map((v) => (
                  <option value={v * 1000} key={v}>
                    {v} kHz
                  </option>
                ))}
              </Choice>
              <Choice
                label="Coding rate"
                value={cfg.codingRate}
                change={(v) => change({ codingRate: v as SimNode['codingRate'] })}
              >
                {['4/5', '4/6', '4/7', '4/8'].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </Choice>
            </div>
            <Range
              node={node}
              field="txDbm"
              label="Công suất TX"
              value={cfg.txDbm}
              min={2}
              max={22}
              unit="dBm"
            />
            <Range
              node={node}
              field="gainDbi"
              label="Gain ăng-ten"
              value={cfg.gainDbi}
              min={-5}
              max={20}
              unit="dBi"
            />
            <Range
              node={node}
              field="antennaHeightM"
              label="Chiều cao ăng-ten"
              value={cfg.antennaHeightM}
              min={1}
              max={30}
              unit="m"
            />
          </>
        ) : tab === 'Giao thức' ? (
          <>
            <div className="field-grid">
              {!p2p && (
                <NumberField
                  label="HopLimit"
                  min={isMesher ? 1 : 0}
                  max={protocol === 'Meshtastic' ? 7 : phyr ? 64 : protocol === 'MeshCore' ? 63 : 255}
                  value={cfg.hopLimit}
                  change={(hopLimit) => change({ hopLimit })}
                />
              )}
              {!!retries && (
                <NumberField
                  label="Max Retries"
                  min={0}
                  max={phyr ? 3 : protocol === 'MeshCore' ? 2 : 10}
                  value={cfg.maxRetries}
                  change={(maxRetries) => change({ maxRetries })}
                />
              )}
              <NumberField
                label="Payload Size"
                unit="B"
                min={0}
                max={255}
                value={cfg.payloadBytes}
                change={(payloadBytes) => change({ payloadBytes })}
              />
              <NumberField
                label="Network ID"
                min={0}
                max={4294967295}
                value={cfg.networkId}
                change={(networkId) => change({ networkId })}
              />
            </div>
            {(phyr || isMesher) && (
              <>
                <h3>{phyr ? 'Zephyr · Thread pool' : 'FreeRTOS · Q_RP'}</h3>
                <div className="field-grid">
                  <NumberField
                    label="Queue Size"
                    min={0}
                    max={65535}
                    value={cfg.queueSize}
                    change={(queueSize) => change({ queueSize })}
                  />
                  <NumberField
                    label="Worker Count"
                    min={1}
                    max={64}
                    value={cfg.workers}
                    change={(workers) => change({ workers })}
                  />
                </div>
                <NumberField
                  label={phyr ? 'Xử lý Crypto / HMAC' : 'Xử lý Q_RP · gồm thời gian crypto giả định'}
                  unit="ms"
                  step={0.1}
                  min={0}
                  max={10000}
                  value={cfg.workMs}
                  change={(workMs) => change({ workMs })}
                />
              </>
            )}
            <small>Đổi cấu hình sẽ đặt lại mô phỏng. Payload dùng khi gửi theo số byte.</small>
          </>
        ) : (
          <Internal id={node.id} />
        )}
      </div>
      {tab !== 'Trạng thái' && (
        <button
          className="apply"
          aria-label="Apply to All Nodes"
          title="Sao chép thông số vô tuyến và giao thức, giữ vai trò và vị trí"
          onClick={() => {
            restart({ nodes: nodes.map((n) => ({ ...n, ...cfg })) })
            setApplied(revision + 1)
          }}
        >
          <CheckCheck size={17} />
          {applied === revision ? 'Đã áp dụng cho ' + nodes.length + ' node' : 'Áp dụng cho tất cả node'}
        </button>
      )}
      <div className="row inspector-power">
        <button className={on ? 'bad' : 'good'} onClick={() => setPower(node.id, !on)}>
          <Power size={16} />
          {on ? 'Tắt nguồn node' : 'Bật lại node'}
        </button>
        <button
          disabled={nodes.length <= 1}
          title="Xóa node đang chọn"
          aria-label={confirm ? 'Xác nhận xóa node' : 'Xóa node'}
          onClick={() => (confirm ? removeSelected() : setConfirm(true))}
        >
          <Trash2 size={15} />
          {confirm ? 'Xác nhận' : ''}
        </button>
      </div>
    </aside>
  )
}
