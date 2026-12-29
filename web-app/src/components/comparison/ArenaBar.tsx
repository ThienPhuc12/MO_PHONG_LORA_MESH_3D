import { ChartNoAxesCombined, ChevronDown, Columns2, Layers, LockKeyhole } from 'lucide-react'
import { protocols, type Protocol } from '../../engine/protocols'
import { edit, restart, replayState, useArena } from '../../store/arena'
import { focusPacket, useLive } from '../../scene/playback'
import type { Side } from '../../scene/comparison/match'
export const labelOf = (p: Protocol) => (p === 'LoRaP2P' ? 'LoRa P2P' : p)

function Score({ side }: { side: Side }) {
  const stats = useLive((s) => s.sample?.[side])
  return (
    <div className={'score side-' + side}>
      <b>{side}</b>
      <span>
        PDR <strong>{stats?.pdr == null ? '—' : stats.pdr.toFixed(1) + '%'}</strong>
      </span>
      <span>
        TX <strong>{stats?.tx ?? 0}</strong>
      </span>
    </div>
  )
}
export function ArenaBar() {
  const { comparison, view, nodes } = useArena()
  if (!comparison) return null
  return (
    <>
      <div className="arena-bar glass" role="group" aria-label="A/B Arena">
        <label className="pick second-pick">
          <b>B</b>
          {labelOf(comparison)}
          <ChevronDown size={15} />
          <select
            aria-label="Công nghệ B"
            value={comparison}
            onChange={(e) => restart({ ...replayState(), comparison: e.target.value as Protocol })}
          >
            {protocols.map((p) => (
              <option key={p} value={p}>
                {labelOf(p)}
              </option>
            ))}
          </select>
        </label>
        <div className="switch modes">
          {(
            [
              ['split', 'Chia đôi', 'Synced Split-Screen', Columns2],
              ['overlay', 'Chồng lớp', 'Ghost Overlay', Layers],
            ] as const
          ).map(([id, label, title, Icon]) => (
            <button
              key={id}
              title={title}
              aria-label={label}
              aria-pressed={view === id}
              onClick={() => {
                focusPacket()
                edit({ view: id, panel: null, drawer: 'closed', camera: { op: 'reset' } })
              }}
            >
              <Icon size={16} />
              <span>{label}</span>
            </button>
          ))}
        </div>
        <button
          className="summary-trigger"
          disabled={!nodes.length}
          onClick={() => edit({ dashboard: true })}
          title="Match Summary · Xuất JSON / CSV"
        >
          <ChartNoAxesCombined size={17} />
          <span>Đối chuẩn</span>
        </button>
      </div>
      <div className="arena-score" aria-label="Kết quả nhanh">
        <Score side="A" />
        <span className="lock" title="Dùng cùng tham số RF và thời gian mô phỏng">
          <LockKeyhole size={13} />
          RF chung
        </span>
        <Score side="B" />
      </div>
    </>
  )
}
