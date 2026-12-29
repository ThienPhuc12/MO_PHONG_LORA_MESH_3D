import { useEffect, useRef, useState } from 'react'
import {
  Upload,
  X,
  CircleHelp,
  Send,
  MountainSnow,
  Waves,
  RadioTower,
  ChevronRight,
  Trash2,
  MapPinned,
} from 'lucide-react'
import { readDEM } from '../scene/terrain/image'
import { Profile } from '../scene/terrain/Profile'
import { changeMap, edit, nameOf, restart, useArena } from '../store/arena'
import { preset } from '../store/presets'
import { issue } from '../scene/playback'
import { Inspector } from './Inspector'
function DEM() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="dem"
      onSubmit={async (e) => {
        e.preventDefault()
        const d = new FormData(e.currentTarget)
        setBusy(true)
        try {
          const terrain = await readDEM(
            d.get('image') as File,
            Number(d.get('width')),
            Number(d.get('height')),
          )
          if (e.target instanceof HTMLFormElement && e.target.isConnected) changeMap(terrain)
        } catch {
          setError('Không đọc được ảnh. Hãy thử ảnh xám PNG, JPEG hoặc WebP.')
        } finally {
          setBusy(false)
        }
      }}
    >
      <p>Màu đen ứng với 0 m, màu trắng ứng với cao độ tối đa. Ảnh được xử lý trên máy này.</p>
      <input type="file" name="image" required accept="image/*" aria-label="Ảnh độ cao" />
      <label className="row">
        Chiều rộng (m)
        <input type="number" name="width" defaultValue="2400" min="100" max="20000" required />
      </label>
      <label className="row">
        Cao độ tối đa (m)
        <input type="number" name="height" defaultValue="500" min="1" max="9000" required />
      </label>
      {error && (
        <p className="bad" role="alert">
          {error}
        </p>
      )}
      <button className="primary" disabled={busy}>
        <Upload size={17} />
        {busy ? 'Đang dựng…' : 'Dựng địa hình'}
      </button>
    </form>
  )
}
function Guide() {
  return (
    <div className="guide">
      <p>
        <b>Quan sát</b> · Kéo nền để xoay, cuộn để thu phóng. Kéo nút chuột phải để dịch góc nhìn.
      </p>
      <p>
        <b>Thiết bị</b> · Chọn vai trò ở Dock rồi bấm lên địa hình. Dùng Gửi gói để chọn nguồn và đích. Kéo
        nhãn để di chuyển. Bấm trái hoặc phải vào node để tắt nguồn hoặc chỉnh LoRa.
      </p>
      <p>
        <b>Đo liên kết</b> · Bấm một đường nét đứt hoặc dùng công cụ LOS và chọn hai node. Nét đứt nối các
        node lân cận để đo, không biểu thị tuyến đã học.
      </p>
      <p>
        <b>Phát chậm</b> · Chọn 0.05× để theo dõi từng gói. Đổi bản đồ sẽ nạp lại bố cục. Đổi vị trí, chiều
        cao, vai trò, cấu hình hoặc giao thức sẽ đặt lại thời gian và tuyến đã học.
      </p>
      <p>Ba bản đồ dựng sẵn là địa hình tổng hợp. Hãy dùng ảnh độ cao để thử dữ liệu riêng.</p>
      <p>
        So sánh A/B mở phiên mới với hai Worker dùng chung thời gian, bản đồ, RF và lệnh. Chọn A ở thanh trên,
        B ở thanh bên dưới. Chia đôi đồng bộ góc máy. Chồng lớp vẽ A xanh liền và B tím đứt. Inspector và Gói
        tin theo A. Mở Đối chuẩn để xem biểu đồ và xuất cả hai nhật ký.
      </p>
      <p>
        Trong Gói tin, chọn một lần thu để xem đường truyền màu vàng. Path Loss đã gồm nhiễu xạ. Weather Loss
        gồm cả biến thiên ngẫu nhiên do che khuất.
      </p>
      <p>
        TX phụ trội đếm các lượt phát ngoài lần gửi dữ liệu đầu tiên. Điện lượng cộng dồn trên tất cả radio,
        ước tính theo dòng phát 118 mA, thu 5,3 mA và ngủ 0,001 mA.
      </p>
      <div className="keys">
        <span>FLOOD</span>
        <span>DIRECT</span>
        <span>PATH</span>
        <span>ROUTING</span>
      </div>
    </div>
  )
}

function SendPacket() {
  const { selected, nodes, target, comparison } = useArena()
  const [src, setSrc] = useState(selected)
  const [dest, setDest] = useState(
    target !== selected && target ? target : nodes.find((n) => n.id !== selected)!.id,
  )
  const [text, setText] = useState('')
  const [bytes, setBytes] = useState(nodes.find((n) => n.id === src)?.payloadBytes ?? 20)
  const source = nodes.find((n) => n.id === src)!
  return (
    <form
      className="send-form"
      onSubmit={(e) => {
        e.preventDefault()
        edit({
          selected: src,
          target: dest,
          paused: false,
          panel: comparison || window.innerWidth <= 950 ? null : 'node',
          drawer: comparison ? 'closed' : 'log',
        })
        const pair = { type: 'SEND' as const, from: src, to: dest, wantAck: true }
        issue(text ? { ...pair, text } : { ...pair, payloadBytes: bytes })
      }}
    >
      <div className="field-grid">
        <label className="field">
          Nguồn · Src
          <select
            value={src}
            onChange={(e) => {
              const id = +e.target.value
              if (dest === id) setDest(src)
              setSrc(id)
              setBytes(nodes.find((n) => n.id === id)?.payloadBytes ?? 20)
            }}
          >
            {nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {nameOf(n.id)}
                {n.alive === false ? ' · Tắt' : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Đích · Dest
          <select value={dest} onChange={(e) => setDest(+e.target.value)}>
            {nodes
              .filter((n) => n.id !== src)
              .map((n) => (
                <option key={n.id} value={n.id}>
                  {nameOf(n.id)}
                  {n.alive === false ? ' · Tắt' : ''}
                </option>
              ))}
          </select>
        </label>
      </div>
      <label className="field">
        Tin nhắn tùy chọn
        <input
          value={text}
          placeholder="Để trống để gửi theo số byte"
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <label className="field">
        Payload · byte
        <input
          type="number"
          min={0}
          max={255}
          value={text ? new TextEncoder().encode(text).length : bytes}
          disabled={!!text}
          required
          onChange={(e) => setBytes(+e.target.value)}
        />
      </label>
      {source.alive === false && <p>Nguồn đang tắt. Hãy chọn node đang hoạt động.</p>}
      <button className="primary" disabled={source.alive === false}>
        <Send size={17} />
        Gửi tin nhắn
      </button>
    </form>
  )
}
function Presets() {
  const state = useArena()
  return (
    <div className="presets">
      {(
        [
          ['valley', 'Vượt núi che khuất', 'Node 01 → 05 qua đỉnh núi · 0.2×', MountainSnow],
          ['burst', 'Bão gói tin 30 node', '29 nguồn phát đồng thời tới Node 05', Waves],
          [
            'recovery',
            'Đứt Repeater tự phục hồi',
            state.protocol === 'LoRaMesher' || state.comparison === 'LoRaMesher'
              ? 'TDMA · Tắt 03, gửi gói mới sau hội tụ · 5×'
              : state.protocol === 'LoRaP2P' && !state.comparison
                ? 'LoRa P2P · Đối chứng một chặng, không chuyển tiếp'
                : (state.comparison ? 'A/B' : state.protocol) + ' · Tắt 03 khi 04 đang hoạt động',
            RadioTower,
          ],
        ] as const
      ).map(([key, label, detail, Icon]) => (
        <button
          key={key}
          onClick={() =>
            restart({ ...preset(key, state), ...(state.comparison ? { drawer: 'closed' } : {}) })
          }
        >
          <Icon />
          <span>
            {label}
            <small>{detail}</small>
          </span>
          <ChevronRight size={16} />
        </button>
      ))}
      <small>Nạp kịch bản sẽ thay bố cục và bắt đầu một phiên mới.</small>
    </div>
  )
}
function Modal() {
  const panel = useArena((s) => s.panel)
  const ref = useRef<HTMLDialogElement>(null!)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const title =
    panel === 'dem'
      ? 'Nhập ảnh độ cao'
      : panel === 'send'
        ? 'Gửi gói tin'
        : panel === 'presets'
          ? 'Kịch bản mô phỏng'
          : panel === 'clear'
            ? 'Xóa tất cả node?'
            : 'Điều khiển mô phỏng'
  const Icon =
    panel === 'dem'
      ? Upload
      : panel === 'send'
        ? Send
        : panel === 'presets'
          ? MapPinned
          : panel === 'clear'
            ? Trash2
            : CircleHelp
  return (
    <dialog
      ref={ref}
      className="scrim"
      aria-label={panel === 'profile' ? 'Mặt cắt đường truyền' : title}
      onCancel={() => edit({ panel: null })}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) edit({ panel: null })
      }}
    >
      {panel === 'profile' ? (
        <Profile />
      ) : (
        <section className="modal plate">
          <div className="row">
            <Icon size={22} />
            <h2>{title}</h2>
            <button aria-label="Đóng" onClick={() => edit({ panel: null })}>
              <X size={18} />
            </button>
          </div>
          {panel === 'dem' ? (
            <DEM />
          ) : panel === 'send' ? (
            <SendPacket />
          ) : panel === 'presets' ? (
            <Presets />
          ) : panel === 'clear' ? (
            <>
              <p>Xóa các node và dữ liệu mô phỏng hiện tại. Địa hình vẫn được giữ lại.</p>
              <div className="row">
                <button onClick={() => edit({ panel: null })}>Hủy</button>
                <button
                  className="bad"
                  onClick={() =>
                    restart({
                      nodes: [],
                      selected: 0,
                      target: 0,
                      panel: null,
                      tool: 'select',
                      anchor: null,
                      savedRoles: {},
                    })
                  }
                >
                  Xóa tất cả node
                </button>
              </div>
            </>
          ) : (
            <Guide />
          )}
        </section>
      )}
    </dialog>
  )
}
export function Overlays() {
  const { panel, nodes, selected } = useArena()
  if (!panel) return null
  if (panel === 'node' || panel === 'radio') return nodes.length ? <Inspector key={selected} /> : null
  return <Modal key={panel} />
}
