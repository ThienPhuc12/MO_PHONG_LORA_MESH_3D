import { History, nodeHash, ProtocolBase, type ProtocolContext } from './common'
import type { Frame, Message } from '../sim/types'
import { BROADCAST } from '../sim/types'

/** Shared one-byte source routes. The outer path changes at relays, the inner return path does not. */
export abstract class SourceRouting extends ProtocolBase {
  protected readonly pending = new Map<number, Frame>()
  private readonly seen: History
  protected override dedup() {
    return this.seen.entries()
  }

  constructor(ctx: ProtocolContext, capacity: number) {
    super(ctx)
    this.seen = new History(capacity)
  }

  accepts(frame: Frame) {
    if (frame.src === this.id) return false
    const repeater = this.ctx.node.role === 'Repeater'
    if (frame.mode === 'FLOOD') return repeater || frame.dst === this.id
    if (!frame.path.length) return frame.dst === this.id
    return repeater && frame.path[0] === nodeHash(this.ctx.node)
  }

  protected isDuplicate(f: Frame) {
    // Stable identity of the modeled payload. Relay mutations to the outer path do not change it.
    return this.seen.seen([f.src, f.messageId, f.kind, f.time ?? f.attempt].join('/'))
  }

  protected relay(f: Frame, maxPath: number) {
    const flood = f.mode === 'FLOOD'
    if (flood && f.path.length >= maxPath) return
    const path = flood ? [...f.path, nodeHash(this.ctx.node)] : f.path.slice(1)
    return { ...f, path, hop: path.length, bytes: f.bytes + (flood ? 1 : -1) }
  }

  protected isUnicast(m: Message) {
    if (m.dst !== BROADCAST) return true
    this.ctx.emit({ type: 'WARNING', reason: 'UNICAST_REQUIRED', messageId: m.messageId })
    return false
  }

  protected track(f: Frame, timeout: number, retry?: () => void) {
    this.pending.set(f.messageId, f)
    this.ctx.defer(timeout, () => {
      if (this.pending.get(f.messageId) !== f) return
      this.pending.delete(f.messageId)
      if (retry) retry()
      else this.ctx.emit({ type: 'TIMEOUT', messageId: f.messageId, dst: f.dst, tag: f.tag })
    })
  }

  protected acknowledge(f: Frame) {
    const pending = this.pending.get(f.messageId)
    if (!pending || pending.dst !== f.src || pending.tag !== f.tag) return false
    this.pending.delete(f.messageId)
    this.ctx.emit({ type: 'ACKED', messageId: f.messageId, peerId: f.src, tag: f.tag })
    return true
  }

  protected learnPath(dst: number, path: readonly number[]) {
    this.learn(dst, { path: path.slice(), hops: path.length + 1 })
  }
}
