import { finite, integer } from '../rf/validation'
import { BROADCAST, type Frame, type Message, type Role } from '../sim/types'
import { packet, ProtocolBase, type ProtocolContext } from './common'

export class ChannelUtilization {
  private readonly buckets = new Map<number, number>()
  record(nowMs: number, durationMs: number) {
    const index = Math.floor(nowMs / 10000)
    for (const key of this.buckets.keys()) if (key <= index - 6) this.buckets.delete(key)
    this.buckets.set(index, (this.buckets.get(index) ?? 0) + durationMs)
  }
  percent(nowMs: number) {
    const index = Math.floor(nowMs / 10000)
    let sum = 0
    for (const [key, ms] of this.buckets) if (key > index - 6 && key <= index) sum += ms
    return sum / 600
  }
}

// Sub-GHz RadioInterface::getCWsize, getTxDelayMsecWeighted and ...WeightedWorst.
function windowSize(snrDb: number) {
  return 3 + Math.trunc(((Math.trunc(snrDb) + 20) * 5) / 30)
}
export function meshtasticDelayMs(role: Role, snrDb: number, slotMs: number, random: number) {
  const w = windowSize(snrDb)
  const slots = role === 'ROUTER' ? Math.floor(random * 2 * w) : 16 + Math.floor(random * 2 ** w)
  return slots * slotMs
}

interface RecordState {
  hop: number
  attempt: number
  pending: boolean
  late: boolean
  frame: Frame
  snr: number
  txHop?: number
  relayers: Set<number>
  answered: boolean
  retrying?: Frame
}

export class MeshtasticProtocol extends ProtocolBase {
  private readonly history = new Map<string, RecordState>()
  private readonly pending = new Map<number, Frame>()
  private readonly role: Role
  private readonly limit: number
  private readonly capacity: number
  private readonly slot: number
  private readonly usage = new ChannelUtilization()
  private readonly learnedAt = new Map<number, number>()

  constructor(ctx: ProtocolContext) {
    super(ctx)
    const opts = ctx.config.meshtastic
    const role = ctx.node.role
    this.role = role === 'CLIENT_MUTE' || role === 'ROUTER' || role === 'ROUTER_LATE' ? role : 'CLIENT'
    const limit = integer('hopLimit', ctx.node.hopLimit ?? opts?.hopLimit ?? 3, 0, 255)
    this.limit = limit > 7 ? 3 : limit
    this.capacity = Math.max(
      100,
      2 * integer('maxNodes', opts?.maxNodes ?? ctx.config.nodes.length, 1, 65535),
    )
    const cad = integer('cadSymbols', opts?.cadSymbols ?? 4, 1, 32)
    this.slot = Math.trunc((Math.max(2.25, cad + 0.5) * 2 ** ctx.sf * 1000) / ctx.bandwidthHz + 7.6)
    finite('utilizationPct', opts?.utilizationPct ?? 0, 0, 100)
  }

  observeAirtime(durationMs: number) {
    this.usage.record(this.ctx.now(), durationMs)
  }
  protected override dedup() {
    return [...this.history.keys()]
  }
  override inspect() {
    const view = super.inspect()
    return {
      ...view,
      routes: view.routes.filter(
        (r) => this.ctx.now() - (this.learnedAt.get(r.dst) ?? this.ctx.now()) < 1_800_000,
      ),
    }
  }
  private get cw() {
    const pct = this.ctx.config.meshtastic?.utilizationPct ?? this.usage.percent(this.ctx.now())
    return 3 + Math.trunc(pct / 20)
  }
  accepts(_frame: Frame) {
    return true
  }

  private localDelay() {
    return Math.floor(this.ctx.random() * 2 ** this.cw) * this.slot
  }

  send(m: Message) {
    const bytes = 16 + m.payloadBytes
    if (bytes > 255) return this.ctx.emit({ type: 'WARNING', reason: 'MTU', bytes, messageId: m.messageId })
    this.attempt({ ...packet(m, bytes), mode: 'FLOOD', hop: this.limit, hopStart: this.limit })
  }

  private attempt(base: Frame) {
    const total = base.dst === BROADCAST ? 3 : 1 + (this.ctx.node.maxRetries ?? 4)
    const lastAttempt = base.attempt === total - 1
    if (lastAttempt && base.attempt > 0) this.forget(base.dst, base.messageId)
    const nextHop = this.routeTo(base.dst)?.nextHop
    const f: Frame = { ...base, nextHop, mode: nextHop === undefined ? 'FLOOD' : 'DIRECT' }
    if (f.wantAck) this.pending.set(f.messageId, f)
    const wire = f.dst === BROADCAST ? { ...f, wantAck: false } : f
    this.ctx.transmit(wire, {
      delayMs: this.localDelay(),
      backoff: () => Math.max(this.slot, this.localDelay()),
      valid: () => !f.wantAck || this.pending.get(f.messageId) === f,
      onStart: () => {
        const state = this.remember(f, 0)
        state.txHop = f.hop
        if (!f.wantAck) return this.watchForward(f, state)
        const timeout = this.timeout(f)
        this.ctx.defer(timeout, () => {
          if (this.pending.get(f.messageId) !== f) return
          this.pending.delete(f.messageId)
          if (lastAttempt) return this.ctx.emit({ type: 'TIMEOUT', messageId: f.messageId })
          this.ctx.emit({ type: 'RETRY', messageId: f.messageId, attempt: f.attempt + 1 })
          this.attempt({ ...f, attempt: f.attempt + 1 })
        })
      },
    })
  }

  override routeTo(dst: number) {
    const learned = this.learnedAt.get(dst)
    if (learned !== undefined && this.ctx.now() - learned >= 1_800_000) this.forget(dst)
    return super.routeTo(dst)
  }

  private forget(dst: number, messageId?: number) {
    const nextHop = this.routes.get(dst)?.nextHop
    this.learnedAt.delete(dst)
    if (this.routes.delete(dst)) this.ctx.emit({ type: 'ROUTE_EXPIRED', messageId, dst, nextHop })
  }

  private timeout(f: Frame) {
    return 2 * this.ctx.airtime(f.bytes) + (2 ** this.cw + 16 + 32) * this.slot + 4500
  }

  private remember(frame: Frame, snr: number) {
    const key = frame.src + '/' + frame.messageId
    const old = this.history.get(key)
    if (old) {
      old.pending = false
      old.retrying = undefined
      this.history.delete(key)
    }
    if (this.history.size >= this.capacity) {
      const oldest = this.history.keys().next().value!
      this.history.get(oldest)!.retrying = undefined
      this.history.delete(oldest)
    }
    const record: RecordState = {
      frame,
      snr,
      hop: frame.hop,
      attempt: frame.attempt,
      pending: false,
      late: false,
      relayers: new Set(),
      answered: false,
    }
    this.history.set(key, record)
    return record
  }

  // NextHopRouter::sniffReceived and PacketHistory::checkRelayers. A reply is
  // evidence only for a participant who saw that neighbor forward the request,
  // or the sole local relayer hearing the destination itself.
  private sniffReply(f: Frame, sender: number) {
    const sent = this.history.get(f.dst + '/' + f.messageId)
    if (!sent || sent.frame.dst !== f.src || sent.answered) return
    sent.answered = true
    sent.pending = false
    sent.retrying = undefined
    if (f.dst === this.id) {
      this.pending.delete(f.messageId)
      this.ctx.emit({ type: 'ACKED', messageId: f.messageId, peerId: sender })
      if (this.routes.has(f.src)) this.learnedAt.set(f.src, this.ctx.now())
    }
    if (sent.txHop === undefined || !(sent.relayers.has(sender) || (sender === f.src && !sent.relayers.size)))
      return
    const low = (id: number) => id & 255 || 255
    if (this.ctx.config.nodes.filter((n) => low(n.id) === low(sender)).length !== 1) return
    this.learnedAt.set(f.src, this.ctx.now())
    if (this.routes.get(f.src)?.nextHop !== sender)
      this.learn(f.src, { nextHop: sender, hops: (f.hopStart ?? this.limit) - f.hop + 1 })
  }

  receive(f: Frame, sender: number, snrDb: number) {
    const key = f.src + '/' + f.messageId
    const old = this.history.get(key)
    if (old) {
      old.retrying = undefined
      if (old.txHop !== undefined && (old.txHop === f.hop || old.txHop === f.hop + 1)) {
        old.relayers.add(sender)
        if (old.relayers.size > 5) old.relayers.delete(old.relayers.values().next().value!)
      }
    }
    if (f.src === this.id) {
      // ReliableRouter cancels retries on overhearing our own packet, even for
      // unicast. This proves a relay transmission, never application delivery.
      if (this.pending.delete(f.messageId))
        this.ctx.emit({
          type: f.dst === BROADCAST ? 'ACKED' : 'IMPLICIT_ACK',
          messageId: f.messageId,
          peerId: sender,
        })
      return
    }
    if (f.kind === 'ACK') this.sniffReply(f, sender)
    const fallback =
      old?.frame.nextHop !== undefined &&
      old.frame.nextHop !== this.id &&
      f.mode === 'FLOOD' &&
      old.txHop === undefined &&
      !old.pending
    if (old && old.attempt >= f.attempt && old.hop >= f.hop && !fallback) {
      if (old.pending && old.frame.nextHop !== this.id && this.role === 'CLIENT') {
        old.pending = false
        this.ctx.emit({ type: 'CANCEL', messageId: f.messageId, reason: 'DUPLICATE' })
      } else if (old.pending && !old.late && this.role === 'ROUTER_LATE') {
        // clampToLateRebroadcastWindow moves the *queued original*, with its own SNR.
        old.pending = false
        const late = { ...old, pending: true, late: true }
        this.history.set(key, late)
        this.forward(old.frame, late, old.snr, (16 + 2 ** windowSize(old.snr)) * this.slot)
      }
      return
    }
    const state = this.remember(f, snrDb)
    if (f.dst === this.id) {
      if (f.kind === 'ACK') return
      this.deliver(f)
      if (f.wantAck) {
        const used = (f.hopStart ?? f.hop) - f.hop
        const hop = f.hopStart === 0 ? 0 : Math.max(used, Math.min(this.limit, used + 2))
        const nextHop = this.routeTo(f.src)?.nextHop
        const reply: Frame = {
          ...f,
          src: this.id,
          dst: f.src,
          kind: 'ACK',
          wantAck: false,
          mode: nextHop === undefined ? 'FLOOD' : 'DIRECT',
          nextHop,
          bytes: 16 + 7,
          payloadBytes: 7,
          hop,
          hopStart: hop,
        }
        this.ctx.transmit(reply, {
          delayMs: this.localDelay(),
          backoff: () => Math.max(this.slot, this.localDelay()),
          onStart: () => this.watchForward(reply, this.remember(reply, 0)),
        })
      }
      return
    }
    if (f.dst === BROADCAST) this.deliver(f)
    if (this.role === 'CLIENT_MUTE' || !f.hop || (f.nextHop !== undefined && f.nextHop !== this.id)) return
    state.pending = true
    this.forward(f, state, snrDb, meshtasticDelayMs(this.role, snrDb, this.slot, this.ctx.random()))
  }

  private forward(f: Frame, state: RecordState, snr: number, delayMs: number) {
    const nextHop = f.mode === 'DIRECT' ? this.routeTo(f.dst)?.nextHop : undefined
    const outgoing: Frame = {
      ...f,
      hop: f.hop - 1,
      nextHop,
      mode: nextHop === undefined ? 'FLOOD' : 'DIRECT',
    }
    this.ctx.transmit(outgoing, {
      delayMs,
      valid: () => state.pending,
      onStart: () => {
        state.pending = false
        state.txHop = outgoing.hop
        this.watchForward(outgoing, state)
      },
      backoff: () => Math.max(this.slot, meshtasticDelayMs(this.role, snr, this.slot, this.ctx.random())),
    })
  }

  // NUM_INTERMEDIATE_RETX counts the first send. An intermediate retry keeps
  // the packet id and hop budget. Only the last try removes the preference.
  private watchForward(f: Frame, state: RecordState, attempt = 0) {
    if (f.nextHop === undefined || (!f.hop && !f.wantAck)) return
    state.retrying = f
    this.ctx.defer(this.timeout(f), () => {
      if (state.retrying !== f || state.answered) return
      const last = attempt === 1
      if (last && this.routes.get(f.dst)?.nextHop === f.nextHop) this.forget(f.dst, f.messageId)
      const next: Frame = last ? { ...f, nextHop: undefined, mode: 'FLOOD' } : f
      this.ctx.transmit(next, {
        delayMs: this.localDelay(),
        valid: () => state.retrying === f,
        backoff: () => Math.max(this.slot, this.localDelay()),
        onStart: () => {
          state.retrying = undefined
          this.ctx.emit({ type: 'RETRY', messageId: f.messageId, attempt: attempt + 1, maxRetries: 2 })
          if (!last) this.watchForward(next, state, attempt + 1)
        },
      })
    })
  }
}
