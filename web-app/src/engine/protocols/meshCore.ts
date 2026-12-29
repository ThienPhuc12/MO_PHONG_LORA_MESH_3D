import { snrMinDb } from '../rf/receiver'
import { finite, integer } from '../rf/validation'
import type { Frame, Message } from '../sim/types'
import { packet, type ProtocolContext } from './common'
import { SourceRouting } from './sourceRouting'

// Unscoped TXT/PATH = header, path_len, dest/src hashes, MAC, padded AES blocks.
function datagram(plain: number, path: readonly number[]) {
  return 6 + path.length + 16 * Math.ceil(plain / 16)
}

export class MeshCoreProtocol extends SourceRouting {
  private readonly floodMax: number
  private readonly rxBase: number
  constructor(ctx: ProtocolContext) {
    super(ctx, 160)
    const opts = ctx.config.meshCore
    this.floodMax = Math.min(63, integer('floodMax', ctx.node.hopLimit ?? opts?.floodMax ?? 64, 0, 64))
    this.rxBase = finite('rxDelayBase', opts?.rxDelayBase ?? 0, 0)
  }

  private issue(f: Frame, delayMs = 0, onStart?: () => void) {
    this.ctx.transmit(f, {
      delayMs,
      onStart,
      priority: f.mode === 'DIRECT' ? 0 : f.hop,
      backoff: (ms) => (ms > 4000 ? 0 : (1 + Math.floor(this.ctx.random() * 3)) * 120),
    })
  }

  send(m: Message) {
    if (!this.isUnicast(m)) return
    if (m.payloadBytes > 160) {
      this.ctx.emit({ type: 'WARNING', reason: 'MAX_TEXT_LEN', messageId: m.messageId })
      return
    }
    this.request(m, 0, 0)
  }

  private request(m: Message, attempt: number, floods: number, firstTimeout?: number) {
    const route = this.routes.get(m.dst)?.path
    const path = route ?? []
    const bytes = datagram(5 + m.payloadBytes + (attempt > 3 ? 2 : 0), path)
    const f: Frame = {
      ...packet(m, bytes),
      path,
      hop: path.length,
      attempt,
      mode: route ? 'DIRECT' : 'FLOOD',
    }
    const air = Math.floor(this.ctx.airtime(bytes - path.length))
    const suggested = route ? 500 + (6 * air + 250) * (path.length + 1) : 500 + 16 * air
    // Companion firmware only signals timeout. The optional host applies send_msg_with_retry.
    const host = this.ctx.config.meshCore?.clientRetry !== false
    const timeout = firstTimeout ?? suggested * (host ? 1.2 : 1)
    const usedFloods = floods + (route ? 0 : 1)
    const retry = () => {
      if (attempt === 1 && route && this.routes.get(m.dst)?.path === route) {
        this.routes.delete(m.dst)
        this.ctx.emit({ type: 'ROUTE_EXPIRED', dst: m.dst, messageId: m.messageId })
      }
      this.ctx.emit({ type: 'RETRY', attempt: attempt + 1, messageId: m.messageId })
      this.request(m, attempt + 1, usedFloods, timeout)
    }
    this.issue(f, 0, () =>
      this.track(
        f,
        timeout,
        host && attempt < (this.ctx.node.maxRetries ?? 2) && usedFloods < 2 ? retry : undefined,
      ),
    )
  }

  receive(f: Frame, _sender: number, snrDb: number) {
    if (this.rxBase && f.mode === 'FLOOD' && this.ctx.node.role === 'Repeater') {
      const score = Math.min(1, Math.max(0, ((snrDb - snrMinDb(this.ctx.sf)) / 10) * (1 - f.bytes / 256)))
      const wait = Math.trunc((this.rxBase ** (0.85 - score) - 1) * Math.floor(this.ctx.airtime(f.bytes)))
      if (wait >= 50) return this.ctx.defer(Math.min(32000, wait), () => this.process(f))
    }
    this.process(f)
  }

  private process(f: Frame) {
    if (this.isDuplicate(f)) return
    if (f.dst !== this.id) {
      const next = this.relay(f, this.floodMax)
      if (!next) return
      const t = Math.floor(Math.floor(this.ctx.airtime(next.bytes)) * (f.mode === 'FLOOD' ? 0.5 : 0.3))
      this.issue(next, Math.floor(this.ctx.random() * (5 * t + 1)))
      return
    }
    if (f.kind === 'DATA') {
      this.deliver(f)
      const reply = { ...f, src: this.id, dst: f.src, payloadBytes: 0 }
      if (f.mode === 'FLOOD') {
        this.issue(
          {
            ...reply,
            kind: 'PATH',
            path: [],
            hop: 0,
            returnPath: f.path,
            bytes: datagram(2 + f.path.length + 6, []),
          },
          200,
        )
      } else {
        const route = this.routes.get(f.src)?.path
        const path = route ?? []
        this.issue(
          {
            ...reply,
            kind: 'ACK',
            mode: route ? 'DIRECT' : 'FLOOD',
            path,
            hop: path.length,
            bytes: 8 + path.length,
          },
          200,
        )
      }
    } else if (f.kind === 'ACK') {
      const route = this.routes.get(f.src)?.path
      if (this.confirmAttempt(f) && f.mode === 'FLOOD' && route) this.reciprocate(f, route, 3000)
    } else if (f.kind === 'PATH') {
      const path = f.returnPath!
      // onContactPathRecv stores a valid PATH even after the host stopped waiting.
      this.learnPath(f.src, path)
      if (f.mode === 'FLOOD') {
        this.confirmAttempt(f)
        this.reciprocate(f, path, 500)
      }
    }
  }

  private confirmAttempt(f: Frame) {
    // Host expected_ack is scoped to the current text attempt, unlike a MeshPhyr Tag.
    return this.pending.get(f.messageId)?.attempt === f.attempt && this.acknowledge(f)
  }

  private reciprocate(f: Frame, path: readonly number[], delayMs: number) {
    this.issue(
      {
        ...f,
        src: this.id,
        dst: f.src,
        kind: 'PATH',
        mode: 'DIRECT',
        path,
        hop: path.length,
        returnPath: f.path,
        bytes: datagram(2 + f.path.length + 4, path),
      },
      delayMs,
    )
  }
}
