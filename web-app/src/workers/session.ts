import {
  Simulator,
  type DeviceSnapshot,
  type SimConfig,
  type SimEventStream,
  type SimInput,
} from '../engine/sim'

export type SimulationCommand =
  | { type: 'INIT'; config: SimConfig }
  | { type: 'SCHEDULE'; atMs?: number; input: SimInput }
  | { type: 'ADVANCE'; untilMs: number; limit?: number; inspectId?: number }
  | { type: 'RESET' }

export type SimulationReply =
  | { type: 'READY' | 'SCHEDULED' | 'RESET'; nowMs: number }
  | { type: 'EVENTS'; events: SimEventStream; nowMs: number; done: boolean; snapshot?: DeviceSnapshot }
  | { type: 'ERROR'; message: string; command?: SimulationCommand['type'] }

/** One pull per UI tick bounds structured-clone volume and lets live input interleave with replay. */
export class WorkerSession {
  private readonly sim: Simulator
  private backlog: SimEventStream = []
  private offset = 0
  private completedThrough = -1

  constructor(config: SimConfig) {
    this.sim = new Simulator(config)
  }
  get nowMs() {
    return this.sim.nowMs
  }

  schedule(atMs: number, input: SimInput) {
    this.sim.schedule(atMs, input)
    if (atMs <= this.completedThrough) this.completedThrough = -1
  }

  advance(untilMs: number, limit = 256, inspectId?: number) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 2048) throw new RangeError('limit')
    if (!Number.isFinite(untilMs) || untilMs < this.nowMs) throw new RangeError('untilMs')
    if (this.offset === this.backlog.length) {
      const done = this.sim.runUntil(untilMs, Math.min(limit, 256))
      this.completedThrough = done ? untilMs : -1
      this.backlog = this.sim.drain()
      this.offset = 0
    }
    const events = this.backlog.slice(this.offset, this.offset + limit)
    this.offset += events.length
    const done = this.completedThrough === untilMs && this.offset === this.backlog.length
    return {
      type: 'EVENTS' as const,
      events,
      nowMs: this.nowMs,
      done,
      ...(inspectId !== undefined ? { snapshot: this.sim.inspect(inspectId) } : {}),
    }
  }
}
