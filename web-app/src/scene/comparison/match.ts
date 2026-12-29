import type { SimInput, SimConfig, SimEvent } from '../../engine/sim'
import { Metrics, type Totals } from '../../engine/sim/metrics'
import type { EventBatch } from '../../workers/client'

export type Side = 'A' | 'B'
export const sides: Side[] = ['A', 'B']
export type Pair<T> = Record<Side, T>
type Reading = Totals & { meanMah: number }
export type Sample = Pair<Reading> & { atMs: number }
export const FLASH_SEED = 729,
  INTERVAL_MS = 250
const metrics = [
  ['pdr', 'PDR', '%', 1],
  ['latencyMs', 'Độ trễ trung bình', 'ms', 2],
  ['tx', 'Tổng lượt phát RF', 'lượt', 0],
  ['meanMah', 'Điện lượng mỗi node', 'mAh', 6],
] as const
export function summarize(sample: Sample) {
  return metrics.map(([key, name, unit, digits]) => {
    const A = sample.A[key],
      B = sample.B[key]
    const delta = A === null || B === null ? null : A - B
    const better =
      delta === null
        ? null
        : Math.abs(delta) < 1e-12
          ? ('tie' as const)
          : delta > 0 === (key === 'pdr')
            ? ('A' as const)
            : ('B' as const)
    return { key, name, unit, digits, A, B, delta, better }
  })
}
function sameExperiment(a: SimConfig, b: SimConfig) {
  const physical = (c: SimConfig) => [
    c.seed,
    c.weather,
    c.radio,
    c.sampleStepM,
    c.diffraction,
    c.effectiveEarthRadiusM,
    c.sigmaDb,
    c.clutter,
    c.nodes.map((n) => [
      n.id,
      n.x,
      n.z,
      n.antennaHeightM,
      n.txDbm,
      n.gainDbi,
      n.frequencyMHz,
      n.bandwidthHz,
      n.sf,
      n.codingRate,
      n.networkId,
      n.alive,
      n.hash,
      n.payloadBytes,
    ]),
  ]
  return (
    a.terrain === b.terrain &&
    a.buildings === b.buildings &&
    a.foliage === b.foliage &&
    JSON.stringify(physical(a)) === JSON.stringify(physical(b))
  )
}
export type Scheduled = {
  atMs: number
  input: SimInput
  order: number
  afterMs: number | null
  group: number
}
/** Only a pair of drained worker queues can move the public measurement horizon. */
export class PairedRun {
  readonly configs: Pair<SimConfig>
  readonly map: string
  readonly logs: Pair<SimEvent[]> = { A: [], B: [] }
  readonly samples: Sample[] = []
  readonly inputs: Scheduled[] = []
  readonly routes = { A: new ObservedRoutes(), B: new ObservedRoutes() }
  private group = 0
  private stagedInputs: Scheduled[] = []
  private staged: Pair<SimEvent[]> = { A: [], B: [] }
  private finished: Partial<Pair<number>> = {}
  private counters: Pair<Metrics>
  current?: Sample
  lastEvents: Pair<SimEvent[]> = { A: [], B: [] }
  constructor(configs: Pair<SimConfig>, map: string) {
    if (
      !sameExperiment(configs.A, configs.B) ||
      !configs.A.nodes.length ||
      !configs.A.telemetry ||
      !configs.B.telemetry
    )
      throw new Error('Cấu hình địa hình, RF hoặc seed A/B không trùng khớp.')
    this.configs = configs
    this.map = map
    this.counters = { A: new Metrics(configs.A.nodes), B: new Metrics(configs.B.nodes) }
  }
  schedule(atMs: number, input: SimInput, send: (side: Side, at: number, input: SimInput) => void) {
    if (!Number.isFinite(atMs) || atMs < (this.current?.atMs ?? 0)) throw new RangeError('atMs')
    this.stagedInputs.push({
      atMs,
      input,
      order: this.inputs.length + this.stagedInputs.length,
      afterMs: this.current?.atMs ?? null,
      group: this.group,
    })
    for (const side of sides) send(side, atMs, input)
  }
  accept(side: Side, batch: EventBatch) {
    if (this.finished[side] !== undefined) throw new Error('Worker đã hoàn tất mốc này.')
    this.staged[side].push(...batch.events)
    if (batch.done) this.finished[side] = batch.nowMs
    const { A, B } = this.finished
    if (A === undefined || B === undefined) return
    if (A !== B || A < (this.current?.atMs ?? 0)) throw new Error('Hai Worker lệch mốc thời gian.')
    this.finished = {}
    this.lastEvents = this.staged
    this.staged = { A: [], B: [] }
    this.inputs.push(...this.stagedInputs)
    if (this.stagedInputs.length) this.group++
    this.stagedInputs = []
    for (const s of sides)
      for (const event of this.lastEvents[s]) {
        this.logs[s].push(event)
        this.routes[s].add(event)
      }
    // Compute every sample using only events up to its own time, regardless of rendering FPS.
    const offset = { A: 0, B: 0 }
    const measure = (atMs: number): Sample => {
      const read = (s: Side) => {
        const events = this.lastEvents[s],
          start = offset[s]
        while (offset[s] < events.length && events[offset[s]]!.atMs <= atMs) offset[s]++
        if (offset[s] > start) this.counters[s].ingest(events.slice(start, offset[s]))
        const totals = this.counters[s].at(atMs)
        return { ...totals, meanMah: totals.mah / this.configs[s].nodes.length }
      }
      return { atMs, A: read('A'), B: read('B') }
    }
    // Live commands can also arrive at an already sampled timestamp, e.g. while paused.
    const prior = this.samples.at(-1)
    if (prior && sides.some((s) => this.lastEvents[s][0]?.atMs === prior.atMs))
      this.samples[this.samples.length - 1] = measure(prior.atMs)
    for (let t = this.samples.length * INTERVAL_MS; t <= A; t += INTERVAL_MS) this.samples.push(measure(t))
    this.current = this.samples.at(-1)?.atMs === A ? this.samples.at(-1)! : measure(A)
    return this.current
  }
}
export function series(run: PairedRun) {
  const end = run.current
  return end && run.samples.at(-1) !== end ? [...run.samples, end] : run.samples.slice()
}
/** Retain each observed receiver edge once for the most recent application send or burst. */
class ObservedRoutes {
  private started = -1
  private ids = new Set<number>()
  readonly edges = new Map<string, { from: number; to: number; delivered: boolean }>()
  add(e: SimEvent) {
    if (e.type === 'NODE_STATE' && e.alive === false) {
      for (const [key, edge] of this.edges)
        if (edge.from === e.nodeId || edge.to === e.nodeId) this.edges.delete(key)
      return
    }
    if (e.type === 'MESSAGE_START') {
      if (e.atMs !== this.started) {
        this.started = e.atMs
        this.ids.clear()
        this.edges.clear()
      }
      this.ids.add(e.messageId!)
    }
    if (
      e.type !== 'RX_SUCCESS' ||
      e.overheard ||
      !e.trace ||
      !this.ids.has(e.messageId!) ||
      !['DATA', 'AT_REQ'].includes(e.kind ?? '')
    )
      return
    for (let j = 1; j < e.trace.length; j++) {
      const from = e.trace[j - 1]!,
        to = e.trace[j]!,
        key = from + '/' + to
      if (!this.edges.has(key) || e.dst === e.nodeId)
        this.edges.set(key, { from, to, delivered: e.dst === e.nodeId })
    }
  }
}
export function routesOf(events: readonly SimEvent[]) {
  const routes = new ObservedRoutes()
  for (const e of events) routes.add(e)
  return [...routes.edges.values()]
}
