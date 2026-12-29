import { radioEnergy } from '../rf/loraAirTime'
import type { SimNode, SimEvent } from './types'

/** Cumulative metrics are independent of the UI log's retention window. */
export class Metrics {
  private pending = new Map<number, number>()
  private ends = new Map<number, number>()
  private asleep = new Map<number, number>()
  private offMs = 0
  private scheduledMs = 0
  private sent = 0
  private delivered = 0
  private delay = 0
  private tx = 0
  private overhead = 0
  private collisions = 0
  constructor(private readonly nodes: readonly SimNode[]) {
    for (const n of nodes) if (n.alive === false) this.asleep.set(n.id, 0)
  }
  ingest(events: readonly SimEvent[]) {
    for (const e of events) {
      const id = e.nodeId!,
        m = e.messageId!
      switch (e.type) {
        case 'MESSAGE_START':
          this.pending.set(m, e.atMs)
          this.sent++
          break
        case 'DELIVERED': {
          const start = this.pending.get(m)
          if (start === undefined) break
          this.delay += e.atMs - start
          this.delivered++
          this.pending.delete(m)
          break
        }
        case 'TX_START':
          this.tx++
          if (e.nodeId !== e.src || e.attempt || (e.kind !== 'DATA' && e.kind !== 'AT_REQ')) this.overhead++
          this.scheduledMs += e.durationMs!
          this.ends.set(id, e.atMs + e.durationMs!)
          break
        case 'TX_ABORT':
          this.scheduledMs -= Math.max(0, (this.ends.get(id) ?? e.atMs) - e.atMs)
          this.ends.delete(id)
          break
        case 'RX_DROP_COLLISION':
          this.collisions++
          break
        case 'NODE_STATE':
          if (!e.alive) this.asleep.set(id, e.atMs)
          else if (this.asleep.has(id)) {
            this.offMs += e.atMs - this.asleep.get(id)!
            this.asleep.delete(id)
          }
      }
    }
  }
  at(now: number) {
    let txMs = this.scheduledMs,
      sleepMs = this.offMs
    for (const end of this.ends.values()) txMs -= Math.max(0, end - now)
    for (const off of this.asleep.values()) sleepMs += now - off
    txMs = Math.max(0, txMs)
    const rxMs = Math.max(0, this.nodes.length * now - sleepMs - txMs)
    return {
      sent: this.sent,
      delivered: this.delivered,
      pdr: this.sent ? (100 * this.delivered) / this.sent : null,
      latencyMs: this.delivered ? this.delay / this.delivered : null,
      tx: this.tx,
      overhead: this.overhead,
      toaMs: txMs,
      collisions: this.collisions,
      mah: radioEnergy({ txMs, rxMs, sleepMs }).chargeMah,
    }
  }
}
export type Totals = ReturnType<Metrics['at']>
