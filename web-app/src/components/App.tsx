import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import {
  Activity,
  ChevronDown,
  CircleHelp,
  CloudLightning,
  CloudRainWind,
  Crosshair,
  Layers3,
  Minus,
  MountainSnow,
  MousePointer2,
  Network,
  Orbit,
  Pause,
  Play,
  Plus,
  Radio,
  RadioTower,
  RotateCcw,
  Sun,
  Unlink,
  X,
  Zap,
  Link2,
  Upload,
  Columns2,
  PanelRightOpen,
  Power,
  Send,
  Trash2,
  Waves,
  MapPinned,
  Router,
  RadioReceiver,
} from 'lucide-react'
import { protocols, type Protocol } from '../engine/protocols'
import { createTerrain, maps, type MapKey } from '../scene/terrain/model'
import {
  focusPacket,
  issue,
  setPower,
  setWeather,
  stepMillisecond,
  useLive,
  usePlayback,
} from '../scene/playback'
import {
  changeMap,
  changeProtocol,
  edit,
  nameOf,
  restart,
  replayState,
  roles,
  roleLabel,
  scene,
  useArena,
} from '../store/arena'
import { Overlays } from './Overlays'
import { Telemetry } from './Telemetry'
import { ArenaBar } from './comparison/ArenaBar'
const Dashboard = lazy(() => import('./comparison/Dashboard'))
const ArenaScene = lazy(() => import('../scene/ArenaScene'))

function Btn({
  label,
  children,
  active,
  action,
  disabled,
  cls,
}: {
  label: string
  children: ReactNode
  active?: boolean
  action: () => void
  disabled?: boolean
  cls?: string
}) {
  return (
    <button
      disabled={disabled}
      className={cls}
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={action}
    >
      {children}
    </button>
  )
}
function Header() {
  const { protocol, comparison, terrain, weather, speed, paused } = useArena()
  return (
    <header className="glass">
      <div className="brand">
        <Radio size={27} />
        <h1>
          LORA MESH <em>SIMULATION TP</em>
        </h1>
      </div>
      <i className="divider" />
      <label className="pick map">
        <MountainSnow size={18} />
        <span>{maps[terrain.key]}</span>
        <ChevronDown size={14} />
        <select
          aria-label="Bản đồ"
          value={terrain.key}
          onChange={(e) => {
            const key = e.target.value as MapKey
            if (key === 'custom') edit({ panel: 'dem' })
            else changeMap(createTerrain(key))
          }}
        >
          {Object.entries(maps).map(([key, label]) => (
            <option value={key} key={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {terrain.key === 'custom' && (
        <Btn label="Nhập ảnh khác" action={() => edit({ panel: 'dem' })}>
          <Upload />
        </Btn>
      )}
      <label className="pick tech">
        <Network size={17} />
        <span>
          {comparison ? 'A · ' : ''}
          {protocol === 'LoRaP2P' ? 'LoRa P2P' : protocol}
        </span>
        <ChevronDown size={14} />
        <select
          aria-label={comparison ? 'Công nghệ A' : 'Giao thức'}
          value={protocol}
          onChange={(e) => changeProtocol(e.target.value as Protocol)}
        >
          {protocols.map((p) => (
            <option value={p} key={p}>
              {p === 'LoRaP2P' ? 'LoRa P2P' : p}
            </option>
          ))}
        </select>
      </label>
      <div className="switch weather">
        {(
          [
            ['Clear', 'Nắng', Sun],
            ['Rain', 'Mưa', CloudRainWind],
            ['Storm', 'Bão', CloudLightning],
          ] as const
        ).map(([k, label, Icon]) => (
          <Btn key={k} label={label} active={weather === k} action={() => setWeather(k)}>
            <Icon size={17} />
            <span>{label}</span>
          </Btn>
        ))}
      </div>
      <div className="switch speeds">
        <Btn label={paused ? 'Tiếp tục' : 'Tạm dừng'} action={() => edit({ paused: !paused })} cls="play">
          {paused ? <Play size={16} fill="currentColor" /> : <Pause size={16} fill="currentColor" />}
        </Btn>
        {[0.05, 0.2, 1, 5].map((v) => (
          <Btn
            key={v}
            label={v + '×'}
            active={speed === v && !paused}
            action={() => edit({ speed: v, paused: false })}
          >
            {v}×
          </Btn>
        ))}
      </div>
      <Btn
        label="So sánh A/B"
        cls="compare"
        active={!!comparison}
        action={() =>
          restart({
            comparison: comparison ? null : protocol === 'Meshtastic' ? 'MeshPhyr' : 'Meshtastic',
            drawer: comparison ? 'metrics' : 'closed',
            panel: null,
            view: 'split',
            dashboard: false,
            previousLinks: comparison ? undefined : scene().links,
            links: comparison ? (scene().previousLinks ?? true) : false,
            ...replayState(),
          })
        }
      >
        <Columns2 size={17} />
        <span>So sánh </span>A/B
      </Btn>
    </header>
  )
}

function Dock() {
  const { tool, protocol, nodes, role, target, selected, comparison } = useArena()
  const n = nodes.find((n) => n.id === selected),
    off = n?.alive === false
  const senders = nodes.filter((node) => node.id !== target && node.alive !== false)
  const cancel = () => edit({ tool: 'select', role: undefined, anchor: null })
  return (
    <nav aria-label="Công cụ mô phỏng" className="dock glass">
      <Btn label="Chọn và di chuyển" action={cancel} active={tool === 'select'}>
        <MousePointer2 />
        <span>Chọn</span>
      </Btn>
      {roles[protocol].map((r, i) => {
        const Icon = [Radio, RadioTower, Router, RadioReceiver][i]!
        const label = roleLabel(protocol, r)
        const active = (tool === 'client' || tool === 'relay') && role === r
        return (
          <Btn
            key={r}
            label={'Thêm ' + label}
            active={active}
            action={() =>
              active
                ? cancel()
                : edit({
                    role: r,
                    tool: i === 0 || r === 'CLIENT_MUTE' || r === 'NODE_ONLY' ? 'client' : 'relay',
                    panel: null,
                    anchor: null,
                  })
            }
          >
            <Icon />
            <Plus className="add" size={12} />
            <span>{label}</span>
          </Btn>
        )
      })}
      <i className="divider" />
      <Btn
        cls="send"
        label="Gửi gói tin"
        disabled={nodes.length < 2}
        action={() => {
          cancel()
          edit({ panel: 'send' })
        }}
      >
        <Send />
        <span>Gửi gói</span>
      </Btn>
      <Btn
        label={'Stress Test · Burst tới ' + nameOf(target)}
        disabled={!senders.length || !target}
        action={() => {
          cancel()
          for (const sender of senders)
            issue({
              type: 'SEND',
              from: sender.id,
              to: target,
              payloadBytes: sender.payloadBytes ?? 20,
              wantAck: true,
            })
          edit({
            drawer: comparison ? 'closed' : 'metrics',
            paused: false,
            ...(comparison || window.innerWidth <= 950 ? { panel: null } : {}),
          })
        }}
      >
        <Waves />
        <span>Burst</span>
      </Btn>
      <Btn
        label={(off ? 'Bật lại ' : 'Tắt nguồn ') + nameOf(selected)}
        disabled={!n}
        action={() => setPower(selected, off)}
      >
        <Power className={off ? 'good' : 'bad'} />
        <span>{off ? 'Bật lại' : 'Tắt node'}</span>
      </Btn>
      <i className="divider" />
      <Btn
        label="Nạp kịch bản"
        action={() => {
          cancel()
          edit({ panel: 'presets' })
        }}
      >
        <MapPinned />
        <span>Kịch bản</span>
      </Btn>
      <Btn label="Xóa bản đồ" disabled={!n} action={() => edit({ panel: 'clear' })}>
        <Trash2 />
        <span>Xóa hết</span>
      </Btn>
    </nav>
  )
}
function Clock() {
  const time = useLive((s) => s.time),
    fps = useLive((s) => s.fps)
  const { nodes, paused, comparison } = useArena()
  return (
    <div className="clock">
      <div>
        <span className={'dot ' + (paused ? 'warm' : 'good')} />
        <time>
          {new Date(time).toISOString().slice(11, 19)}
          <span>.{String(Math.floor(time) % 1000).padStart(3, '0')}</span>
        </time>
        {paused && (
          <button className="step" onClick={stepMillisecond}>
            +1 ms
          </button>
        )}
      </div>
      <small>
        {comparison ? 'A · ' : ''}
        {nodes.filter((n) => n.alive !== false).length}/{nodes.length} node<span>·</span>
        {fps || '–'} FPS
      </small>
    </div>
  )
}
function Tools() {
  const { tool, protocol, role, anchor, panel, links, weather, nodes, selected } = useArena()
  return (
    <>
      <section className="left-top">
        <Clock />
        <div className="camera glass">
          <Btn label="Phóng to" action={() => edit({ camera: { op: 'in' } })}>
            <Plus />
          </Btn>
          <Btn label="Thu nhỏ" action={() => edit({ camera: { op: 'out' } })}>
            <Minus />
          </Btn>
          <Btn label="Nhìn từ trên xuống" action={() => edit({ camera: { op: 'top' } })}>
            <Layers3 />
          </Btn>
          <Btn label="Đặt lại góc nhìn" action={() => edit({ camera: { op: 'reset' } })}>
            <Crosshair />
          </Btn>
        </div>
        <div className="camera glass">
          <Btn
            label="Đo LOS & Fresnel"
            active={tool === 'link'}
            disabled={nodes.length < 2}
            action={() => edit({ tool: tool === 'link' ? 'select' : 'link', panel: null, anchor: null })}
          >
            <Activity />
          </Btn>
          <Btn label={links ? 'Ẩn liên kết' : 'Hiện liên kết'} action={() => edit({ links: !links })}>
            {links ? <Link2 /> : <Unlink />}
          </Btn>
          <Btn label="Đặt lại mô phỏng" action={() => restart(replayState())}>
            <RotateCcw />
          </Btn>
          <Btn label="Hướng dẫn" action={() => edit({ panel: 'help' })}>
            <CircleHelp />
          </Btn>
        </div>
        {weather === 'Storm' && (
          <button className="glass lightning" onClick={() => issue({ type: 'LIGHTNING', durationMs: 360 })}>
            <Zap size={16} />
            Tạo xung sét
          </button>
        )}
      </section>
      {tool !== 'select' && (
        <div className="hint glass">
          {tool === 'link'
            ? anchor
              ? 'Chọn node thứ hai'
              : 'Chọn node đầu tiên'
            : 'Đặt ' + roleLabel(protocol, role!) + ' trên bản đồ'}
          <Btn label="Hủy công cụ" action={() => edit({ tool: 'select', role: undefined, anchor: null })}>
            <X size={16} />
          </Btn>
        </div>
      )}
      {panel !== 'node' && panel !== 'radio' && !!nodes.length && (
        <button
          className="open-inspector glass"
          aria-label="Mở Inspector"
          onClick={() => edit({ panel: 'node' })}
        >
          <PanelRightOpen size={18} />
          {nameOf(selected)}
        </button>
      )}
      {!nodes.length && tool === 'select' && (
        <p className="hint glass">Chọn vai trò ở Dock để đặt node đầu tiên.</p>
      )}
      <div className="keys legend">
        <span>FLOOD</span>
        <span>DIRECT</span>
        <span>PATH</span>
        <span>ROUTING</span>
      </div>
    </>
  )
}
export function App() {
  usePlayback()
  const { panel, error, tool, nodes, drawer, comparison, view, dashboard } = useArena()
  useEffect(() => {
    if (matchMedia('(max-width: 950px)').matches) edit({ panel: null, drawer: 'closed' })
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (scene().dashboard) {
          edit({ dashboard: false })
          return
        }
        edit({ panel: null, tool: 'select', anchor: null, error: '' })
        focusPacket()
      }
      if (
        e.code === 'Space' &&
        !e.repeat &&
        !(e.target as HTMLElement).closest('input,button,select,textarea')
      ) {
        e.preventDefault()
        edit({ paused: !scene().paused })
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  const inspecting = (panel === 'node' || panel === 'radio') && nodes.length
  return (
    <main
      className={
        (comparison ? 'versus ' + view + ' ' : '') + (inspecting ? 'inspecting ' : '') + 'drawer-' + drawer
      }
    >
      <div className={'stage ' + tool}>
        <Suspense
          fallback={
            <p className="loading">
              <Orbit />
              Đang dựng địa hình…
            </p>
          }
        >
          <ArenaScene />
        </Suspense>
      </div>
      <Header />
      {comparison && <ArenaBar />}
      <Tools />
      <Dock />
      <Telemetry />
      <Overlays />
      {comparison && dashboard && (
        <Suspense fallback={<div className="loading plate">Đang mở biểu đồ…</div>}>
          <Dashboard />
        </Suspense>
      )}
      {error && (
        <div className="alert plate" role="alert">
          {error}
          <button aria-label="Đóng lỗi" onClick={() => edit({ error: '' })}>
            <X />
          </button>
        </div>
      )}
    </main>
  )
}
