import type {
  DeviceSnapshot,
  EventDetail,
  Frame,
  Message,
  QueueUsage,
  Route,
  SimConfig,
  SimNode,
} from '../sim/types'

export interface TxOptions {
  delayMs?: number
  valid?: () => boolean
  onStart?: () => void
  /** Return a positive delay on a busy channel or zero to transmit anyway. */
  backoff?: (busyMs: number) => number
  priority?: number
}
export interface ProtocolContext {
  node: SimNode
  config: SimConfig
  index: number
  sf: number
  bandwidthHz: number
  now: () => number
  nextId: () => number
  random: () => number
  emit: (event: EventDetail) => void
  defer: (delayMs: number, action: () => void) => void
  transmit: (frame: Frame, options?: TxOptions) => void
  airtime: (bytes: number) => number
}
export interface ILoRaProtocol {
  inspect(): Pick<DeviceSnapshot, 'queues' | 'routes' | 'dedup'>
  start(): void
  send(message: Message): void
  accepts(frame: Frame): boolean
  observeAirtime?(durationMs: number): void
  receive(frame: Frame, sender: number, snrDb: number): void
  routeTo(dst: number): Route | undefined
}

export function nodeHash(node: SimNode) {
  return node.hash ?? node.id & 255
}

export function packet(message: Message, bytes: number): Frame {
  return { ...message, bytes, kind: 'DATA', mode: 'DIRECT', hop: 0, path: [], attempt: 0 }
}

/** Bounded history. A true result means the packet was already present. */
export class History {
  entries() {
    return [...this.keys]
  }
  private readonly keys = new Set<string>()
  constructor(private readonly capacity: number) {}
  seen(key: string) {
    if (this.keys.has(key)) return true
    if (this.keys.size >= this.capacity) this.keys.delete(this.keys.values().next().value!)
    this.keys.add(key)
    return false
  }
}

export abstract class ProtocolBase implements ILoRaProtocol {
  protected readonly id: number
  protected readonly routes = new Map<number, Route>()
  private readonly delivered = new History(512)

  constructor(protected readonly ctx: ProtocolContext) {
    this.id = ctx.node.id
  }
  start() {}
  abstract send(message: Message): void
  abstract accepts(frame: Frame): boolean
  abstract receive(frame: Frame, sender: number, snrDb: number): void
  routeTo(dst: number) {
    return this.routes.get(dst)
  }

  protected queues(): QueueUsage[] {
    return []
  }
  protected dedup() {
    return this.delivered.entries()
  }
  inspect() {
    const routes = [...this.routes].map(([dst, r]) => ({ dst, ...r, path: r.path?.slice() }))
    return { routes, queues: this.queues(), dedup: this.dedup() }
  }

  protected deliver(frame: Frame) {
    if (this.delivered.seen(String(frame.messageId))) return
    this.ctx.emit({
      type: 'DELIVERED',
      messageId: frame.messageId,
      src: frame.src,
      dst: frame.dst,
      payloadBytes: frame.payloadBytes,
      text: frame.text,
      tag: frame.tag,
    })
  }

  protected learn(dst: number, route: Route) {
    this.routes.set(dst, route)
    this.ctx.emit({
      type: 'ROUTE_LEARNED',
      dst,
      path: route.path,
      hop: route.hops,
      nextHop: route.nextHop,
      quality: route.quality,
    })
  }
}
