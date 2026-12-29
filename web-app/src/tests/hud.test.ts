import { describe, expect, it } from 'vitest'
import { Simulator, type SimConfig } from '../engine/sim'
import { WorkerSession } from '../workers/session'
import { Metrics } from '../engine/sim/metrics'
import { preset } from '../store/presets'
import { configB, configFor, scene, replayState } from '../store/arena'

const nodes = [
  { id: 1, x: 0, z: 0, antennaHeightM: 10 },
  { id: 2, x: 100, z: 0, antennaHeightM: 10 },
]
const base: SimConfig = { protocol: 'LoRaP2P', seed: 1, nodes, telemetry: true, sigmaDb: 0 }
const send = { type: 'SEND' as const, from: 1, to: 2, payloadBytes: 20 }
describe('HUD data', () => {
  it('tracks physical losses, starts, deliveries and battery across batches', () => {
    const sim = new Simulator(base),
      metrics = new Metrics(nodes)
    sim.schedule(10, send)
    sim.runUntil(20)
    metrics.ingest(sim.drain())
    expect(metrics.at(20)).toMatchObject({ sent: 1, delivered: 0, pdr: 0, tx: 1, overhead: 0 })
    expect(metrics.at(20).toaMs).toBeCloseTo(10, 9)
    sim.runUntil(100)
    const trace = sim.drain()
    const rx = trace.find((e) => e.type === 'RX_SUCCESS')!
    expect(rx.diffractionDb).toBe(0)
    expect(rx.weatherLossDb).toBe(0)
    expect(rx.pathLossDb).toBeCloseTo(14 - rx.rssiDbm!)
    metrics.ingest(trace)
    expect(metrics.at(100)).toMatchObject({ delivered: 1, pdr: 100, tx: 1 })
    expect(metrics.at(100).latencyMs).toBeCloseTo(56.576)
    expect(metrics.at(100).mah).toBeCloseTo((118 * 56.576 + 5.3 * (200 - 56.576)) / 3600000, 9)
  })
  it.each([{ sf: 9 }, { frequencyMHz: 922 }, { bandwidthHz: 250000 }, { networkId: 1 }])(
    'filters incompatible node %o',
    (params) => {
      const sim = new Simulator({ ...base, nodes: [nodes[0]!, { ...nodes[1]!, ...params }] })
      sim.schedule(0, send)
      sim.runUntil(1000)
      expect(sim.drain().some((e) => e.type === 'DELIVERED')).toBe(false)
    },
  )
  it('honors per-node SF and coding rate and truncates an aborted TX', () => {
    const devs = nodes.map((n) => ({ ...n, sf: 11, codingRate: '4/8' as const }))
    const sim = new Simulator({ ...base, nodes: devs }),
      stats = new Metrics(devs)
    sim.schedule(0, send)
    sim.schedule(90, { type: 'KILL', nodeId: 1 })
    sim.runUntil(200)
    const events = sim.drain()
    expect(events.find((e) => e.type === 'TX_START')!.durationMs).toBeGreaterThan(500)
    stats.ingest(events)
    expect(stats.at(200).toaMs).toBe(90)
    expect(sim.inspect(1).state).toBe('SLEEP')
  })
  it('reads real Zbus and worker occupancy, dedup and routes', () => {
    const session = new WorkerSession({
      ...base,
      protocol: 'MeshPhyr',
      nodes: nodes.map((n) => ({ ...n, queueSize: 2, workers: 1, workMs: 10 })),
    })
    session.schedule(0, send)
    session.schedule(0, send)
    const result = session.advance(1, 256, 1)
    expect(result.snapshot!.queues.find((q) => q.name === 'THREAD_POOL')).toMatchObject({
      pending: 1,
      active: 1,
      capacity: 2,
      workers: 1,
    })
    expect(session.advance(20, 256, 1).snapshot!.state).toBe('TX')
    const dest = session.advance(1500, 256, 2).snapshot!
    expect(dest.dedup.length).toBeGreaterThan(0)
    expect(dest.routes.some((r) => r.dst === 1)).toBe(true)
  })
  it('keeps the actual chain at each RX even when the earlier events are gone', () => {
    const state = { ...scene(), ...preset('valley', scene()) }
    const sim = new Simulator(configFor(state))
    sim.schedule(0, state.timeline[0]!.input)
    sim.runUntil(1800)
    const events = sim.drain()
    const rx = events.find((e) => e.type === 'RX_SUCCESS' && e.nodeId === 5 && e.kind === 'PATH')!
    expect(rx.trace).toEqual([1, 3, 5])
    expect(events.find((e) => e.type === 'TX_START' && e.kind === 'AT_RESP')!.trace).toEqual([5])
  })
  it('keeps identical A/B settings when the selected protocols match', () => {
    const s = {
      ...scene(),
      comparison: scene().protocol,
      nodes: scene().nodes.map((n) => ({ ...n, workers: 1, maxRetries: 0, sf: 9 })),
    }
    expect(configB(s)).toEqual(configFor(s))
    expect(configFor(s).meshPhyr!.ackTimeoutMs).toBeGreaterThanOrEqual(3000)
  })
  it('automates the 30-node burst and recovery on the default terrain', () => {
    expect(preset('burst', scene()).nodes).toHaveLength(30)
    const s = { ...scene(), ...preset('recovery', scene()) }
    const [a, b] = s.nodes.slice(2)
    expect(Math.hypot(a!.x - b!.x, a!.z - b!.z)).toBeGreaterThan(150)
    const sim = new Simulator(configFor(s))
    for (const e of s.timeline) sim.schedule(e.at, e.input)
    sim.runUntil(22000)
    const events = sim.drain()
    expect(events.filter((e) => e.type === 'RETRY')).toHaveLength(3)
    expect(events.filter((e) => e.type === 'DELIVERED')).toHaveLength(2)
    expect(sim.route(1, 5)?.path).toEqual([4])
  })
  it('restores original power before replaying timed failures', () => {
    const s = { ...scene(), ...preset('recovery', scene()) }
    const final = { ...s, nodes: s.nodes.map((n) => ({ ...n, alive: n.id !== 3 })) }
    const replay = replayState(final)
    expect(replay.nodes[2]!.alive).not.toBe(false)
    expect(replay.nodes[3]!.alive).not.toBe(false)
    expect(replay.timeline).toEqual(s.timeline)
  })
  it('honors a custom retry budget without changing radio overhead accounting', () => {
    const s = { ...scene(), ...preset('recovery', scene()) }
    const sim = new Simulator(configFor({ ...s, nodes: s.nodes.map((n) => ({ ...n, maxRetries: 1 })) }))
    for (const e of s.timeline) sim.schedule(e.at, e.input)
    sim.runUntil(22000)
    const events = sim.drain()
    expect(events.filter((e) => e.type === 'RETRY')).toHaveLength(1)
    const stats = new Metrics(s.nodes)
    stats.ingest(events)
    const totals = stats.at(sim.nowMs)
    expect(totals).toMatchObject({ sent: 2, pdr: 100, overhead: totals.tx - 2 })
  })
  it('runs A and B on the same terrain with the same application inputs', () => {
    const s = { ...scene(), ...preset('valley', scene()), comparison: 'Meshtastic' as const }
    const result = [configFor(s), configB(s)].map((config) => {
      const session = new WorkerSession(config)
      for (const e of s.timeline) session.schedule(e.at, e.input)
      const stats = new Metrics(config.nodes)
      let done = false
      while (!done) {
        const batch = session.advance(12000, 5)
        stats.ingest(batch.events)
        done = batch.done
      }
      return stats.at(12000)
    })
    expect(result.map((r) => r.sent)).toEqual([1, 1])
    expect(result.map((r) => r.pdr)).toEqual([100, 100])
    expect(result[0]!.tx).not.toEqual(result[1]!.tx)
  })
})
