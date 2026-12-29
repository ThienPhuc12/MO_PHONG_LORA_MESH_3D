import { finite, integer, positive } from '../rf/validation'
import { TaskQueue } from '../sim/tasks'
import { BROADCAST, type Frame, type Message, type VectorEntry } from '../sim/types'
import { History, packet, ProtocolBase, type ProtocolContext } from './common'
import { LinkQuality } from './linkQuality'

interface Queued {
  frame: Frame
  queuedAt: number
  readyAt: number
}

function cost(hops: number, quality: number) {
  return quality ? Math.min(65535, Math.floor((hops * 65536) / quality)) : 65535
}

function sfLimit(sf: number, bw: number) {
  const base = sf <= 8 ? 242 : sf === 9 ? 115 : 51
  return Math.min(255, base * (bw >= 499900 ? 4 : bw >= 249900 ? 2 : 1))
}

/** Pre-joined data/control slots. Routing state is learned exclusively from received vectors. */
export class LoRaMesherProtocol extends ProtocolBase {
  private readonly input: TaskQueue
  private readonly application: TaskQueue
  private readonly sendQueue: Queued[] = []
  private readonly spCapacity: number
  private readonly spService: number
  private readonly lastSeen = new Map<number, number>()
  private readonly inactive = new Map<number, { hops: number; rounds: number; last: number }>()
  private readonly links = new Map<number, LinkQuality>()
  private readonly seen = new History(32)
  private readonly maxHops: number
  private readonly maxPacket: number
  private readonly slot: number
  private readonly guard: number
  private readonly advertisePeriod: number
  private readonly routeTimeout: number
  private sequence = 0

  constructor(ctx: ProtocolContext) {
    super(ctx)
    const opts = ctx.config.loRaMesher
    const q = opts?.queues
    this.input = new TaskQueue(
      ctx,
      'Q_RP',
      ctx.node.queueSize ?? q?.Q_RP?.capacity ?? 10,
      ctx.node.workMs ?? q?.Q_RP?.serviceMs ?? 2,
      ctx.node.workers ?? 1,
    )
    this.application = new TaskQueue(ctx, 'Q_URP', q?.Q_URP?.capacity ?? 10, q?.Q_URP?.serviceMs ?? 1)
    this.spCapacity = integer('Q_SP capacity', q?.Q_SP?.capacity ?? 10, 0, 65535)
    this.spService = finite('Q_SP service', q?.Q_SP?.serviceMs ?? 1, 0)
    this.maxHops = integer('maxHops', ctx.node.hopLimit ?? opts?.maxHops ?? 5, 0, 255)
    this.routeTimeout = positive('routeTimeoutMs', opts?.routeTimeoutMs ?? 180000)
    this.maxPacket = integer(
      'maxPacketBytes',
      opts?.maxPacketBytes ?? sfLimit(ctx.sf, ctx.bandwidthHz),
      12,
      255,
    )
    this.guard = finite('guardMs', opts?.guardMs ?? 50, 0)
    const min = ctx.airtime(this.maxPacket) + this.guard
    this.slot = finite('slotMs', opts?.slotMs ?? Math.ceil((min + 50) / 50) * 50, min + 20)
    this.advertisePeriod =
      2 * ctx.config.nodes.length * this.slot * integer('advertiseEvery', opts?.advertiseEvery ?? 1, 1, 65535)
  }

  protected override dedup() {
    return this.seen.entries()
  }
  protected override queues() {
    return [
      this.input.snapshot(),
      this.application.snapshot(),
      {
        name: 'Q_SP' as const,
        active: 0,
        workers: 0,
        pending: this.sendQueue.length,
        capacity: this.spCapacity,
      },
    ]
  }
  override start() {
    const { index, config } = this.ctx
    const count = config.nodes.length
    const periodic = (offset: number, period: number, fn: () => void) => {
      const tick = () => {
        fn()
        this.ctx.defer(period, tick)
      }
      const now = this.ctx.now()
      const first = offset + Math.max(0, Math.ceil((now - offset) / period)) * period
      this.ctx.defer(first - now, tick)
    }
    periodic(0, this.advertisePeriod, () =>
      this.endRound(Math.floor(this.ctx.now() / this.advertisePeriod) - 1),
    )
    periodic(this.guard + index * this.slot, this.advertisePeriod, () => this.advertise())
    periodic(this.guard + (count + index) * this.slot, count * 2 * this.slot, () => {
      const entry = this.sendQueue[0]
      if (!entry || entry.readyAt > this.ctx.now()) return
      this.sendQueue.shift()
      this.ctx.emit({
        type: 'WORK_START',
        queue: 'Q_SP',
        messageId: entry.frame.messageId,
        waitMs: this.ctx.now() - entry.queuedAt,
      })
      this.ctx.transmit(entry.frame)
    })
  }

  private advertise() {
    const vector: VectorEntry[] = []
    const max = Math.min(24, Math.floor((this.maxPacket - 12) / 10))
    for (const [dst, route] of this.routes) {
      if (vector.length >= max) break
      vector.push({
        dst,
        hops: route.hops,
        nextHop: route.nextHop!,
        quality: route.quality!,
        receptionQuality: this.links.get(dst)?.advertised ?? 0,
      })
    }
    const message = { messageId: this.ctx.nextId(), src: this.id, dst: BROADCAST, payloadBytes: 0 }
    this.ctx.transmit({
      ...packet(message, 12 + vector.length * 10),
      kind: 'ROUTE_TABLE',
      vector,
      mode: 'FLOOD',
    })
  }

  private withdraw(dst: number) {
    const route = this.routes.get(dst)
    if (!route) return
    this.inactive.set(dst, { hops: route.hops, rounds: 0, last: -1 })
    this.routes.delete(dst)
    this.ctx.emit({ type: 'ROUTE_EXPIRED', dst, nextHop: route.nextHop })
  }

  private expire(dst: number) {
    if (this.ctx.now() - (this.lastSeen.get(dst) ?? this.ctx.now()) <= this.routeTimeout) return
    this.withdraw(dst)
    this.lastSeen.delete(dst)
    this.inactive.delete(dst)
    this.links.delete(dst)
  }

  private limitVia(via: number, q: number) {
    for (const route of this.routes.values()) {
      if (route.nextHop === via && route.hops > 1) route.quality = Math.min(route.quality!, q)
    }
  }

  // ScheduleRoutingMessageExpectations runs at the superframe boundary.
  // The RF channel is the only source of neighbor liveness, including after KILL.
  private endRound(round: number) {
    for (const dst of this.lastSeen.keys()) this.expire(dst)
    for (const [via, stats] of this.links) {
      const q = stats.close(round)
      const direct = this.routes.get(via)
      if (direct?.hops !== 1) continue
      if (stats.missed >= 10) {
        for (const [dst, route] of this.routes) if (route.nextHop === via) this.withdraw(dst)
      } else if (q !== undefined) {
        direct.quality = q
        this.limitVia(via, q)
      }
    }
  }

  private install(dst: number, nextHop: number, hops: number, quality: number) {
    this.inactive.delete(dst)
    const old = this.routes.get(dst)
    const route = { nextHop, hops, quality }
    if (old?.nextHop !== nextHop || old.hops !== hops) this.learn(dst, route)
    else this.routes.set(dst, route)
  }

  private update(sender: number, vector: readonly VectorEntry[], round: number) {
    const now = this.ctx.now()
    const stats = this.links.get(sender) ?? new LinkQuality(Math.trunc(0.3 * 256))
    this.links.set(sender, stats)
    const remote = vector.find((e) => e.dst === this.id)?.receptionQuality ?? 0
    const quality = stats.receive(round, remote)
    const direct = this.routes.get(sender)
    this.lastSeen.set(sender, now)
    if (
      !direct ||
      direct.hops === 1 ||
      (stats.trusted && cost(1, quality) <= cost(direct.hops, direct.quality!))
    )
      this.install(sender, sender, 1, quality)
    this.limitVia(sender, quality)

    // ProcessRoutingTableMessage retains one active route per destination.
    // An old discarded vector cannot become a backup without new RF evidence.
    for (const e of vector) {
      const { dst } = e
      const hops = e.hops + 1
      if (dst === 0 || dst === this.id || e.nextHop === this.id || hops > this.maxHops || hops > 255) continue
      this.lastSeen.set(dst, now)
      const q = Math.min(quality, e.quality)
      const old = this.routes.get(dst)
      if (old) {
        const delta = cost(hops, q) - cost(old.hops, old.quality!)
        if (delta > 0 || (delta === 0 && hops >= old.hops)) continue
      }
      const lost = this.inactive.get(dst)
      if (lost && hops > lost.hops) {
        if (lost.last === round) continue
        lost.rounds = lost.last === round - 1 ? lost.rounds + 1 : 1
        lost.last = round
        if (lost.rounds < 2) continue
      }
      this.install(dst, sender, hops, q)
    }
  }

  private enqueue(frame: Frame) {
    if (frame.bytes > this.maxPacket) {
      this.ctx.emit({
        type: 'WARNING',
        reason: frame.bytes > 255 ? 'MTU' : 'SLOT_LIMIT',
        bytes: frame.bytes,
        messageId: frame.messageId,
      })
      return
    }
    if (this.sendQueue.length >= this.spCapacity) {
      this.ctx.emit({ type: 'QUEUE_DROP', queue: 'Q_SP', messageId: frame.messageId })
      return
    }
    const queuedAt = this.ctx.now()
    const readyAt = Math.max(queuedAt, this.sendQueue.at(-1)?.readyAt ?? 0) + this.spService
    this.sendQueue.push({ frame, queuedAt, readyAt })
  }

  send(m: Message) {
    this.expire(m.dst)
    this.enqueue({
      ...packet(m, 10 + m.payloadBytes),
      hop: this.maxHops ? Math.min(255, this.maxHops * 2) : 10,
      seq: this.sequence++ & 255,
      mode: m.dst === BROADCAST ? 'FLOOD' : 'DIRECT',
      nextHop: this.routeTo(m.dst)?.nextHop ?? m.dst,
    })
  }

  accepts(f: Frame) {
    return f.src !== this.id
  }

  receive(f: Frame, sender: number) {
    const round = Math.floor(this.ctx.now() / this.advertisePeriod)
    this.input.submit(f.messageId, () => {
      if (f.kind === 'ROUTE_TABLE') return this.update(sender, f.vector!, round)
      if (f.nextHop !== this.id && f.dst !== BROADCAST) return
      if (this.seen.seen(f.src + '/' + f.seq)) return
      if (f.dst === this.id || f.dst === BROADCAST) {
        this.application.submit(f.messageId, () => this.deliver(f))
      }
      if (f.dst === this.id || f.hop <= 1) return
      this.expire(f.dst)
      const nextHop = f.dst === BROADCAST ? BROADCAST : this.routeTo(f.dst)?.nextHop
      if (nextHop !== undefined && nextHop !== f.src) this.enqueue({ ...f, nextHop, hop: f.hop - 1 })
    })
  }
}
