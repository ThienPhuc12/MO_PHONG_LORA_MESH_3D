import { finite, integer, positive } from '../rf/validation'
import { TaskQueue } from '../sim/tasks'
import type { Frame, Message } from '../sim/types'
import { packet, type ProtocolContext } from './common'
import { SourceRouting } from './sourceRouting'

/** Header 1 + network 4 + hop 1 + path + dest/source 2 + MAC 2 + ciphertext. */
export function meshPhyrBytes(pathBytes: number, encryptedBytes: number) {
  return 10 + pathBytes + encryptedBytes
}

export class MeshPhyrProtocol extends SourceRouting {
  private readonly bus: TaskQueue
  private readonly pool: TaskQueue
  private readonly timeout: number
  private readonly jitter: number
  private readonly responseBytes: number

  constructor(ctx: ProtocolContext) {
    const opts = ctx.config.meshPhyr ?? {}
    super(ctx, integer('dedupCapacity', opts.dedupCapacity ?? 256, 1, 65535))
    this.bus = new TaskQueue(ctx, 'ZBUS', opts.zbusCapacity ?? 16, opts.zbusMs ?? 0.2)
    this.pool = new TaskQueue(
      ctx,
      'THREAD_POOL',
      ctx.node.queueSize ?? opts.queueSize ?? 16,
      ctx.node.workMs ?? opts.workMs ?? 1,
      ctx.node.workers ?? opts.workers ?? 3,
    )
    this.timeout = positive('ackTimeoutMs', opts.ackTimeoutMs ?? 3000)
    this.jitter = finite('floodJitterMs', opts.floodJitterMs ?? 100, 0)
    this.responseBytes = integer('responseBytes', opts.responseBytes ?? 1, 0, 175)
  }

  protected override queues() {
    return [this.bus.snapshot(), this.pool.snapshot()]
  }
  private publish(messageId: number, subscriber: () => void) {
    this.bus.submit(messageId, () => this.pool.submit(messageId, subscriber))
  }

  send(m: Message) {
    if (!this.isUnicast(m)) return
    this.publish(m.messageId, () => this.request(m, 0, this.routes.get(m.dst)?.path))
  }

  private request(m: Message, attempt: number, known: readonly number[] | undefined) {
    const path = known ?? []
    const f: Frame = {
      ...packet(m, meshPhyrBytes(path.length, 8 + m.payloadBytes)),
      kind: 'AT_REQ',
      mode: known ? 'DIRECT' : 'FLOOD',
      path,
      hop: path.length,
      attempt,
      tag: m.messageId >>> 0,
      time: 1 + 3 * attempt,
    }
    this.issue(f, false, () => {
      const retry = () =>
        this.publish(m.messageId, () => {
          const next = attempt + 1
          const budget = Math.min(3, this.ctx.node.maxRetries ?? 3)
          const exhausted = next > budget
          if (exhausted) {
            // Another tag may have learned a newer route while this transaction was waiting.
            if (this.routes.get(m.dst)?.path === known) {
              this.routes.delete(m.dst)
              this.ctx.emit({ type: 'ROUTE_EXPIRED', dst: m.dst, messageId: m.messageId, attempt: next })
            }
          } else
            this.ctx.emit({
              type: 'RETRY',
              maxRetries: budget,
              messageId: m.messageId,
              tag: f.tag,
              time: f.time! + 3,
              attempt: next,
            })
          this.request(m, next, exhausted ? undefined : known)
        })
      this.track(f, this.timeout, f.mode === 'DIRECT' ? retry : undefined)
    })
  }

  private issue(f: Frame, relay = false, onStart?: () => void) {
    if (f.bytes > 255 || f.bytes - 10 - f.path.length > 180) {
      this.ctx.emit({
        type: 'WARNING',
        messageId: f.messageId,
        bytes: f.bytes,
        reason: f.bytes > 255 ? 'MTU' : 'ENCRYPTED_SIZE',
      })
      return
    }
    const delayMs = relay && f.mode === 'FLOOD' ? this.ctx.random() * this.jitter : 0
    this.ctx.transmit(f, { delayMs, onStart, backoff: () => 1 + this.ctx.random() * 20 })
  }

  receive(f: Frame) {
    this.publish(f.messageId, () => {
      if (this.isDuplicate(f)) return
      if (f.dst !== this.id) {
        const next = this.relay(f, Math.min(64, this.ctx.node.hopLimit ?? 64))
        if (next) this.issue(next, true)
        else this.ctx.emit({ type: 'WARNING', reason: 'PATH_FULL', messageId: f.messageId })
        return
      }
      if (f.kind === 'AT_REQ') {
        this.deliver(f)
        // The response starts a new outer path, distinct from the recorded request route.
        const back = f.mode === 'DIRECT' ? this.routes.get(f.src)?.path : undefined
        if (f.mode === 'DIRECT' && !back) return
        const path = back ?? []
        this.issue({
          ...f,
          src: this.id,
          dst: f.src,
          kind: 'AT_RESP',
          time: f.time! + 1,
          payloadBytes: this.responseBytes,
          path,
          hop: path.length,
          returnPath: f.path,
          bytes: meshPhyrBytes(path.length, 8 + 1 + f.path.length + this.responseBytes),
        })
      } else if (f.kind === 'AT_RESP' && this.acknowledge(f) && f.mode === 'FLOOD') {
        const path = f.returnPath!
        this.learnPath(f.src, path)
        this.issue({
          ...f,
          src: this.id,
          dst: f.src,
          kind: 'PATH',
          mode: 'DIRECT',
          time: f.time! + 1,
          path,
          hop: path.length,
          returnPath: f.path,
          payloadBytes: 0,
          bytes: meshPhyrBytes(path.length, 8 + 1 + f.path.length),
        })
      } else if (f.kind === 'PATH') {
        this.learnPath(f.src, f.returnPath!)
      }
    })
  }
}
