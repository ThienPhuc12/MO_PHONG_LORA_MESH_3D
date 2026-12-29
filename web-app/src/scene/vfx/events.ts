import type { SimEvent, SimNode } from '../../engine/sim'
import { nodeHash } from '../../engine/protocols/common'
import { snrMinDb } from '../../engine/rf/receiver'

export function impulseDb(ms: number, events: readonly Pick<SimEvent, 'atMs' | 'durationMs' | 'riseDb'>[]) {
  return events.reduce(
    (peak, e) => (ms >= e.atMs && ms < e.atMs + e.durationMs! ? Math.max(peak, e.riseDb!) : peak),
    0,
  )
}

export function targetOf(e: SimEvent, nodes: readonly SimNode[]) {
  if (e.path?.length && (e.protocol === 'MeshPhyr' || e.protocol === 'MeshCore'))
    return nodes.find((n) => nodeHash(n) === e.path![0])?.id
  return e.nextHop ?? e.dst
}
export function describeEvent(e: SimEvent, sf: number) {
  switch (e.type) {
    case 'RX_DROP_SNR':
      return 'DROP: SNR ' + e.snrDb!.toFixed(1) + ' < ' + snrMinDb(e.sf ?? sf) + ' dB'
    case 'RX_DROP_COLLISION':
      return 'COLLISION'
    case 'RX_DROP_BUSY':
      return 'RX BUSY'
    case 'QUEUE_DROP':
      return 'QUEUE FULL'
    case 'ACKED':
      return 'Đã xác nhận'
    case 'IMPLICIT_ACK':
      return 'Đã nghe chuyển tiếp'
    case 'ROUTE_LEARNED': {
      const via = e.path?.length ? e.path.join(' → ') : e.nextHop
      return 'Tới N' + e.dst + (via == null ? ' trực tiếp' : ' qua ' + via)
    }
    case 'ROUTE_EXPIRED':
      return 'Bỏ tuyến tới N' + e.dst
    case 'TX_ABORT':
      return 'Ngắt phát do mất nguồn'
    case 'TIMEOUT':
      return 'Hết giờ chờ phản hồi'
    case 'RETRY':
      return (
        'RETRY ' +
        e.attempt +
        (e.maxRetries !== undefined
          ? '/' + e.maxRetries
          : e.protocol === 'MeshPhyr'
            ? '/3'
            : e.protocol === 'MeshCore'
              ? '/2'
              : '/4')
      )
    case 'LIGHTNING':
      return 'Sét  +' + e.riseDb!.toFixed(1) + ' dB'
    case 'TX_START':
      return [
        e.mode,
        e.kind === 'ROUTE_TABLE' ? 'ROUTING' : e.kind,
        e.bytes + ' B',
        e.durationMs!.toFixed(2) + ' ms',
      ].join(' · ')
    case 'DELIVERED':
      return 'Đã nhận ' + (e.text ?? e.payloadBytes + ' B')
    case 'RX_SUCCESS':
      return (e.overheard ? 'Nghe ngoài tuyến · SNR ' : 'RX · SNR ') + e.snrDb!.toFixed(1) + ' dB'
    case 'WARNING':
      return e.reason ?? 'Cảnh báo'
    case 'NODE_STATE':
      return e.alive ? 'Đã bật' : 'Tắt nguồn'
    case 'WEATHER':
      return e.condition!
    default:
      return e.type
  }
}
