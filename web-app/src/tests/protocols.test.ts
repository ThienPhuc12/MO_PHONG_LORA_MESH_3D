import { describe, expect, it, vi } from 'vitest'
import { EventQueue } from '../engine/sim/eventQueue'
import { Simulator, type SimConfig, type SimEvent } from '../engine/sim'
import { ChannelUtilization, meshtasticDelayMs } from '../engine/protocols/meshtastic'
import { meshPhyrBytes } from '../engine/protocols/meshPhyr'
import { LinkQuality } from '../engine/protocols/linkQuality'
import { WorkerSession } from '../workers/session'
import { SimulationClient } from '../workers/client'

// 1 km links clear the SF7 sensitivity threshold. 2 km links fail by RF loss alone.
const a = { id: 10, x: 0, z: 0, antennaHeightM: 20 }
const b = { ...a, id: 20, x: 2000 }
const r0 = { ...a, id: 0, hash: 0, x: 1000, role: 'Repeater' as const }
const r1 = { ...r0, id: 1, hash: 1, z: 100, alive: false }
const base: SimConfig = {
  protocol: 'MeshPhyr', seed: 72, nodes: [a, r0, b],
  radio: { sf: 7, bandwidthHz: 125000, txDbm: -30 }, sigmaDb: 0,
  meshPhyr: { ackTimeoutMs: 1200 },
}
const send = { type: 'SEND', from: 10, to: 20, payloadBytes: 7 } as const
const tx = (events: SimEvent[]) => events.filter(e => e.type === 'TX_START')
const sent = (events: SimEvent[], nodeId: number) => tx(events).filter(e => e.nodeId === nodeId)
const run = (sim: Simulator, untilMs: number) => {
  expect(sim.runUntil(untilMs)).toBe(true)
  return sim.drain()
}
const single = (config: SimConfig, until = 8000) => {
  const sim = new Simulator(config)
  sim.schedule(0, send)
  return run(sim, until)
}

describe('discrete-event time and RF', () => {
  it('orders by fractional milliseconds, phase and stable insertion order', () => {
    const q = new EventQueue<string>()
    q.push(3, 'last')
    q.push(1.25, 'first', 1)
    q.push(1.25, 'earlier phase', 0)
    q.push(1.25, 'second', 1)
    expect(q.peek()?.atMs).toBe(1.25)
    expect(Array.from({ length: 4 }, () => q.pop()?.value))
      .toEqual(['earlier phase', 'first', 'second', 'last'])
    expect(q.pop()).toBeUndefined()
    expect(() => q.push(NaN, 'bad')).toThrow()
  })

  it('is byte-identical across A/B runs and event budgets', () => {
    const trace = (seed: number, budget: number) => {
      const sim = new Simulator({ ...base, seed, sigmaDb: 2 })
      sim.schedule(0.25, send)
      sim.schedule(500, { type: 'WEATHER', condition: 'Rain' })
      sim.schedule(501.5, { type: 'LIGHTNING', durationMs: 15 })
      const events: SimEvent[] = []
      while (!sim.runUntil(6000, budget)) events.push(...sim.drain())
      events.push(...sim.drain())
      expect(sim.nowMs).toBe(6000)
      expect(() => sim.schedule(5999, send)).toThrow()
      expect(events.every((e, i) => !i || events[i - 1]!.atMs <= e.atMs)).toBe(true)
      return JSON.stringify(events)
    }
    expect(trace(1, 1)).toEqual(trace(1, 2000))
    expect(trace(1, 9)).not.toEqual(trace(2, 9))
  })

  it('P2P never relays, accounts for fractional ToA, and reacts to mid-air noise', () => {
    const config = { ...base, protocol: 'LoRaP2P' as const }
    const out = single(config)
    expect(tx(out)).toHaveLength(1)
    expect(out.some(e => e.type === 'RX_DROP_SNR' && e.nodeId === 20)).toBe(true)
    const sim = new Simulator(config)
    sim.schedule(0, { ...send, to: 0, payloadBytes: 20 })
    sim.schedule(10, { type: 'WEATHER', condition: 'Storm' })
    sim.schedule(15, { type: 'LIGHTNING', durationMs: 1, riseDb: 7 })
    sim.schedule(80, { type: 'WEATHER', condition: 'Clear' })
    sim.schedule(100, { ...send, to: 0, payloadBytes: 20 })
    const events = run(sim, 300)
    expect(events.find(e => e.type === 'LIGHTNING')).toMatchObject({ atMs: 15, riseDb: 7 })
    expect(events.find(e => e.type === 'RX_DROP_SNR')!.atMs).toBeCloseTo(56.576, 8)
    expect(events.filter(e => e.type === 'DELIVERED').map(e => e.atMs)[0]).toBeCloseTo(156.576, 8)
  })

  it('uses real terrain obstruction and the RF capture rule for simultaneous bursts', () => {
    const config: SimConfig = { ...base, protocol: 'LoRaP2P' }
    const blocked = new Simulator(config, x => x === 500 ? 70 : 0)
    blocked.schedule(0, { ...send, to: 0 })
    expect(run(blocked, 500).some(e => e.type === 'RX_DROP_SNR')).toBe(true)
    for (const delta of [3, 7]) {
      const sim = new Simulator({ ...config, nodes: [{ ...a, txDbm: -30 + delta }, r0, b] })
      sim.schedule(0, { type: 'BURST', from: [10, 20], to: 0, payloadBytes: 20 })
      const events = run(sim, 200)
      expect(tx(events).map(e => e.atMs)).toEqual([0, 0])
      expect(events.filter(e => e.type === 'RX_DROP_COLLISION')).toHaveLength(delta === 7 ? 1 : 2)
      expect(events.filter(e => e.type === 'DELIVERED')).toHaveLength(delta === 7 ? 1 : 0)
    }
  })

  it('aborts transmission on death and never resurrects old events after reboot', () => {
    const sim = new Simulator({ ...base, protocol: 'LoRaP2P' })
    sim.schedule(0, { ...send, to: 0 })
    sim.schedule(10, { type: 'KILL', nodeId: 10 })
    sim.schedule(11, { type: 'REVIVE', nodeId: 10 })
    sim.schedule(20, { ...send, to: 0 })
    const events = run(sim, 400)
    expect(events.filter(e => e.type === 'NODE_STATE').map(e => e.alive)).toEqual([false, true])
    expect(events.filter(e => e.type === 'DELIVERED').map(e => e.messageId)).toEqual([2])
  })

  it('rejects malformed inputs without changing a live node or partly scheduling a burst', () => {
    const sim = new Simulator(base)
    // @ts-expect-error Untrusted Worker input must not default to KILL.
    expect(() => sim.schedule(0, { type: 'TYPO', nodeId: 0 })).toThrow()
    expect(() => sim.schedule(0, { ...send, type: 'BURST', from: [0, 1000] })).toThrow()
    expect(() => sim.schedule(0, { ...send, payloadBytes: -1 })).toThrow()
    expect(() => sim.schedule(0, { type: 'LIGHTNING', durationMs: -1 })).toThrow()
    expect(run(sim, 3000)).toEqual([])
  })
})

describe('MeshPhyr Seminar 1', () => {
  it('deduplicates two live repeaters and locks DIRECT to R0 before a failure', () => {
    const sim = new Simulator({ ...base, seed: 10, nodes: [a, r0, { ...r1, alive: true }, b] })
    sim.schedule(0, send)
    const initial = run(sim, 1500)
    expect(initial.filter(e => e.type === 'DELIVERED')).toHaveLength(1)
    expect(sent(initial, 10).filter(e => e.kind === 'PATH')).toHaveLength(1)
    expect(sim.route(10, 20)?.path).toEqual([0])
    expect(sim.route(20, 10)?.path).toEqual([0])
    sim.schedule(1500, send)
    const direct = run(sim, 3000)
    expect(direct.filter(e => e.nodeId === 1)).toHaveLength(0)
    expect(sent(direct, 0)).toHaveLength(2)
    sim.schedule(3000, { type: 'KILL', nodeId: 0 })
    sim.schedule(3001, send)
    const recovered = run(sim, 10500)
    expect(recovered.filter(e => e.type === 'RETRY')).toHaveLength(3)
    expect(sim.route(10, 20)?.path).toEqual([1])
    expect(sim.route(20, 10)?.path).toEqual([1])
  })

  it('records the two independently flooded directions without reversing one to invent the other', () => {
    const sim = new Simulator({ ...base, nodes: [a, r0, { ...r1, alive: true }, b] })
    sim.schedule(0, send)
    run(sim, 2000)
    expect(sim.route(10, 20)?.path).toEqual([1])
    expect(sim.route(20, 10)?.path).toEqual([0])
    sim.schedule(2000, send)
    const direct = run(sim, 3500)
    expect(sent(direct, 1).map(e => e.kind)).toEqual(['AT_REQ'])
    expect(sent(direct, 0).map(e => e.kind)).toEqual(['AT_RESP'])
  })

  it('floods and syncs both ways, addresses only the selected relay, retries exactly three times and relearns via R1', () => {
    const sim = new Simulator({ ...base, nodes: [a, r0, r1, b] })
    sim.schedule(0, send)
    const discovery = run(sim, 2000)
    expect(tx(discovery).map(e => [e.nodeId, e.kind, e.mode, e.path])).toEqual([
      [10, 'AT_REQ', 'FLOOD', []], [0, 'AT_REQ', 'FLOOD', [0]],
      [20, 'AT_RESP', 'FLOOD', []], [0, 'AT_RESP', 'FLOOD', [0]],
      [10, 'PATH', 'DIRECT', [0]], [0, 'PATH', 'DIRECT', []],
    ])
    expect(tx(discovery).slice(0, 2).map(e => e.bytes)).toEqual([25, 26])
    expect(tx(discovery)[2]).toMatchObject({ returnPath: [0], time: 2 })
    expect(sim.route(10, 20)?.path).toEqual([0])
    expect(sim.route(20, 10)?.path).toEqual([0])

    sim.schedule(2000, { type: 'REVIVE', nodeId: 1 })
    sim.schedule(2001, send)
    const direct = run(sim, 4000)
    expect(tx(direct).map(e => [e.nodeId, e.kind, e.hop])).toEqual([
      [10, 'AT_REQ', 1], [0, 'AT_REQ', 0], [20, 'AT_RESP', 1], [0, 'AT_RESP', 0],
    ])
    expect(direct.some(e => e.nodeId === 1 && ['RX_SUCCESS', 'WORK_START', 'TX_START'].includes(e.type))).toBe(false)

    sim.schedule(4010, { type: 'KILL', nodeId: 0 })
    sim.schedule(4020, send)
    const recovery = run(sim, 12000)
    const requests = sent(recovery, 10).filter(e => e.kind === 'AT_REQ')
    expect(requests.map(e => e.mode)).toEqual(['DIRECT', 'DIRECT', 'DIRECT', 'DIRECT', 'FLOOD'])
    expect(requests.map(e => e.time)).toEqual([1, 4, 7, 10, 13])
    expect(new Set(requests.map(e => e.tag)).size).toBe(1)
    expect(recovery.filter(e => e.type === 'RETRY').map(e => e.attempt)).toEqual([1, 2, 3])
    expect(requests[4]).toMatchObject({ attempt: 4, hop: 0, path: [] })
    expect(sent(recovery, 1).map(e => e.kind)).toEqual(['AT_REQ', 'AT_RESP', 'PATH'])
    expect(sim.route(10, 20)?.path).toEqual([1])
    expect(sim.route(20, 10)?.path).toEqual([1])
    expect(recovery.filter(e => e.type === 'ACKED')).toHaveLength(1)
  })

  it('keeps return-path order on an asymmetric length-two route and consumes each hash', () => {
    const nodes = [a, r0, { ...r0, id: 5, hash: 89, x: 2000 }, { ...b, x: 3000 }]
    const sim = new Simulator({ ...base, nodes })
    sim.schedule(0, send)
    run(sim, 2000)
    expect(sim.route(10, 20)?.path).toEqual([0, 89])
    expect(sim.route(20, 10)?.path).toEqual([89, 0])
    sim.schedule(2001, send)
    expect(tx(run(sim, 4000)).map(e => e.path)).toEqual([[0, 89], [89], [], [89, 0], [0], []])
  })

  it('counts encrypted overhead, flags ambiguous hashes, rejects impossible sizes and isolates networks', () => {
    expect(meshPhyrBytes(64, 180)).toBe(254)
    const sim = new Simulator({ ...base, nodes: [a, { ...r0, networkId: 19 }, { ...b, hash: 0 }] })
    sim.schedule(0, { ...send, payloadBytes: 238 })
    sim.schedule(2, { ...send, payloadBytes: 175 })
    sim.schedule(5, send)
    const events = run(sim, 3000)
    expect(events.filter(e => e.type === 'WARNING').map(e => e.reason))
      .toEqual(expect.arrayContaining(['HASH_COLLISION', 'MTU', 'ENCRYPTED_SIZE']))
    expect(tx(events)).toHaveLength(1)
    expect(events.some(e => e.type === 'DELIVERED')).toBe(false)
  })

  it('models finite Zbus and thread-pool queues with parallel workers', () => {
    const stress = (workers: number, zbusCapacity: number) => {
      const sim = new Simulator({ ...base, meshPhyr: {
        workers, zbusCapacity, queueSize: 1, zbusMs: 1, workMs: 20,
      } })
      sim.schedule(0, { type: 'BURST', from: [10, 10, 10, 10], to: 20, payloadBytes: 10 })
      return run(sim, 45)
    }
    const drops = (events: SimEvent[]) => events.filter(e => e.type === 'QUEUE_DROP').map(e => e.queue)
    expect(drops(stress(1, 8))).toEqual(['THREAD_POOL', 'THREAD_POOL'])
    expect(drops(stress(3, 8))).toEqual([])
    expect(drops(stress(3, 1))).toContain('ZBUS')
  })

  it('keeps recovery counters and the original DIRECT path independent for concurrent tags', () => {
    const sim = new Simulator(base)
    sim.schedule(0, send)
    sim.schedule(1000, { type: 'KILL', nodeId: 0 })
    sim.schedule(1500, send)
    sim.schedule(3000, send)
    const events = run(sim, 11000)
    for (const tag of [2, 3]) {
      const req = sent(events, 10).filter(e => e.tag === tag && e.kind === 'AT_REQ')
      expect(req.map(e => e.attempt)).toEqual([0, 1, 2, 3, 4])
      expect(req.map(e => e.path)).toEqual([[0], [0], [0], [0], []])
    }
  })
})

describe('Meshtastic managed flooding', () => {
  it('uses six 10-second airtime buckets and expires each separately', () => {
    const usage = new ChannelUtilization()
    usage.record(100, 600)
    usage.record(10000, 1200)
    expect(usage.percent(59999)).toBe(3)
    expect(usage.percent(60000)).toBe(2)
    expect(usage.percent(70000)).toBe(0)
  })
  const mesh: SimConfig = { ...base, protocol: 'Meshtastic', nodes: [a, { ...r0, role: 'CLIENT' }, b] }
  it('computes the firmware CW and privileges weak signals and routers', () => {
    expect(meshtasticDelayMs('CLIENT', -20, 44, 0.5)).toBe(20 * 44)
    expect(meshtasticDelayMs('CLIENT', 10, 44, 0.5)).toBe(144 * 44)
    expect(meshtasticDelayMs('ROUTER', 10, 44, 0.5)).toBe(8 * 44)
  })
  it.each(['CLIENT', 'CLIENT_MUTE', 'ROUTER', 'ROUTER_LATE'] as const)('role %s', role => {
    const events = single({ ...mesh, nodes: [a, { ...r0, role }, b] })
    const relays = sent(events, 0)
    expect(relays).toHaveLength(role === 'CLIENT_MUTE' ? 0 : 1)
    if (relays.length) expect(relays[0]).toMatchObject({ hop: 2, bytes: 23 })
    expect(events.filter(e => e.type === 'DELIVERED')).toHaveLength(relays.length)
  })
  it('respects a zero hop budget, cancels CLIENT on dupes but keeps ROUTER_LATE', () => {
    expect(tx(single({ ...mesh, meshtastic: { hopLimit: 0 } }))).toHaveLength(1)
    const flood = (role: 'CLIENT' | 'ROUTER_LATE') => single({ ...mesh,
      nodes: [a, { ...r0, role: 'ROUTER' }, { ...r1, alive: true, role }, b] }, 12000)
    const events = flood('CLIENT')
    expect(events.some(e => e.type === 'CANCEL' && e.nodeId === 1)).toBe(true)
    expect(sent(events, 1)).toHaveLength(0)
    expect(sent(flood('ROUTER_LATE'), 1)).toHaveLength(1)
    expect(events.filter(e => e.type === 'DELIVERED')).toHaveLength(1)
  })
  it('bounds reliable attempts and stops on ACK', () => {
    const sim = new Simulator(mesh)
    sim.schedule(0, { ...send, wantAck: true })
    expect(run(sim, 10000).some(e => e.type === 'ACKED')).toBe(true)
    const lost = new Simulator({ ...mesh, nodes: [a, b] })
    lost.schedule(0, { ...send, wantAck: true })
    expect(tx(run(lost, 60000))).toHaveLength(5)
  })
  it('accepts overheard broadcast as implicit ACK and reuses a learned unicast next hop', () => {
    const sim = new Simulator(mesh)
    sim.schedule(0, { ...send, wantAck: true, to: -1 })
    expect(run(sim, 8000).filter(e => e.type === 'ACKED')).toHaveLength(1)
    sim.schedule(8100, { ...send, wantAck: true })
    run(sim, 16000)
    expect(sim.route(10, 20)?.nextHop).toBe(0)
    // Require a destination ACK here. An unacknowledged directed relay has
    // its own bounded retry schedule, covered separately in recovery.test.ts.
    sim.schedule(16001, { ...send, wantAck: true })
    const direct = run(sim, 18000)
    expect(tx(direct)[0]).toMatchObject({ mode: 'DIRECT', nextHop: 0 })
    expect(direct.filter(e => e.type === 'ACKED')).toHaveLength(1)
    expect(tx(run(sim, 1900000))).toHaveLength(0)
    expect(sim.route(10, 20)).toBeUndefined()
  })
})

describe('MeshCore companion messages', () => {
  const mesh: SimConfig = { ...base, protocol: 'MeshCore' }
  it('only repeats through a repeater and learns both paths via PATH with ACK', () => {
    expect(tx(single({ ...mesh, nodes: [a, { ...r0, role: 'Companion' }, b] })).some(e => e.nodeId === 0)).toBe(false)
    const sim = new Simulator(mesh)
    sim.schedule(0, send)
    const first = run(sim, 4000)
    expect(tx(first).map(e => e.kind)).toEqual(['DATA', 'DATA', 'PATH', 'PATH', 'PATH', 'PATH'])
    expect(tx(first)[0]).toMatchObject({ mode: 'FLOOD', bytes: 22 })
    expect(sim.route(10, 20)?.path).toEqual([0])
    expect(sim.route(20, 10)?.path).toEqual([0])
    sim.schedule(4001, send)
    const direct = run(sim, 8000)
    expect(tx(direct).map(e => e.kind)).toEqual(['DATA', 'DATA', 'ACK', 'ACK'])
    expect(tx(direct).map(e => e.path)).toEqual([[0], [], [0], []])
    expect(tx(direct).length).toBeLessThan(tx(first).length)
    expect(tx(direct).every(e => e.mode === 'DIRECT')).toBe(true)
  })
  it('resets an unacknowledged path on attempt three and discovers a replacement', () => {
    const sim = new Simulator({ ...mesh, nodes: [a, r0, r1, b] })
    sim.schedule(0, send)
    run(sim, 4000)
    sim.schedule(4000, { type: 'KILL', nodeId: 0 })
    sim.schedule(4000, { type: 'REVIVE', nodeId: 1 })
    sim.schedule(4001, send)
    const events = run(sim, 15000)
    expect(sent(events, 10).filter(e => e.kind === 'DATA').map(e => e.mode)).toEqual(['DIRECT', 'DIRECT', 'FLOOD'])
    expect(sim.route(10, 20)?.path).toEqual([1])
  })
})

describe('LoRaMesher TDMA distance vector', () => {
  it('warms up with EWMA then tracks a 16-advertisement PDR window and remote bottleneck', () => {
    const stats = new LinkQuality()
    expect(stats.receive(0, 255)).toBe(64)
    stats.receive(1, 255)
    stats.receive(2, 255)
    expect(stats.local).toBe(189)
    for (let i = 3; i < 16; i++) stats.receive(i, 255)
    expect(stats.local).toBe(255)
    expect(stats.receive(16, 100)).toBe(123)
    stats.receive(18, 255)
    expect(stats.local).toBe(239)
    expect(stats.receive(19, 0)).toBe(1)
  })
  const mesh: SimConfig = { ...base, protocol: 'LoRaMesher' }
  it('learns before data, sends periodic advertisements, obeys TTL and delivers via all three queues', () => {
    const sim = new Simulator(mesh)
    expect(sim.route(10, 20)).toBeUndefined()
    const control = run(sim, 9000)
    expect(tx(control).filter(e => e.kind === 'ROUTE_TABLE').length).toBeGreaterThan(3)
    expect(tx(control).every(e => e.bytes! >= 12 && (e.bytes! - 12) % 10 === 0)).toBe(true)
    expect(sim.route(10, 20)).toMatchObject({ nextHop: 0, hops: 2 })
    sim.schedule(9001, send)
    const events = run(sim, 18000)
    const data = tx(events).filter(e => e.kind === 'DATA')
    expect(data.map(e => [e.nodeId, e.nextHop, e.hop, e.bytes])).toEqual([[10, 0, 10, 17], [0, 20, 9, 17]])
    expect(events.filter(e => e.type === 'DELIVERED')).toHaveLength(1)
    expect(events.filter(e => e.type === 'WORK_START').map(e => e.queue))
      .toEqual(expect.arrayContaining(['Q_RP', 'Q_SP', 'Q_URP']))
  })
  it.each(['Q_SP', 'Q_RP', 'Q_URP'] as const)('reports bounded FIFO overflow at %s', queue => {
    const sim = new Simulator({ ...mesh, nodes: [a, r0], loRaMesher: {
      queues: { [queue]: { capacity: 1, serviceMs: 30000 } },
    } })
    sim.schedule(100, { type: 'BURST', from: [10, 10, 10, 10], to: 0, payloadBytes: 5 })
    expect(run(sim, 21000).some(e => e.type === 'QUEUE_DROP' && e.queue === queue)).toBe(true)
  })
  it('expires stale routes, rejects oversize slot payloads and reconverges after reboot', () => {
    const sim = new Simulator({ ...mesh, loRaMesher: { routeTimeoutMs: 7000 } })
    sim.schedule(100, { ...send, payloadBytes: 233 })
    const events = run(sim, 9000)
    expect(events.some(e => e.reason === 'SLOT_LIMIT')).toBe(true)
    expect(sim.route(10, 20)?.nextHop).toBe(0)
    sim.schedule(9001, { type: 'KILL', nodeId: 0 })
    expect(run(sim, 20000).some(e => e.type === 'ROUTE_EXPIRED' && e.dst === 20)).toBe(true)
    expect(sim.route(10, 20)).toBeUndefined()
    sim.schedule(20000, { type: 'REVIVE', nodeId: 0 })
    run(sim, 34000)
    expect(sim.route(10, 20)?.hops).toBe(2)
  })
})

it('compares data floods versus learned routes, counting control packets separately', () => {
  const nodes = [a, { ...r0, role: 'CLIENT' as const }, b]
  const flood = single({ ...base, nodes, protocol: 'Meshtastic' })
  const core = new Simulator({ ...base, protocol: 'MeshCore' })
  const dv = new Simulator({ ...base, protocol: 'LoRaMesher' })
  for (const sim of [core, dv]) sim.schedule(9100, send)
  core.schedule(0, send)
  const discovery = run(core, 9000)
  const tables = run(dv, 9000)
  const direct = run(core, 18000)
  const proactive = run(dv, 18000)
  const countFlood = (events: SimEvent[]) => tx(events).filter(e => e.mode === 'FLOOD' && e.kind !== 'ROUTE_TABLE').length
  expect([flood, discovery, direct, proactive].map(countFlood)).toEqual([2, 4, 0, 0])
  expect(tx(tables).reduce((n, e) => n + e.durationMs!, 0)).toBeGreaterThan(0)
  expect(tx(proactive).filter(e => e.kind === 'DATA').map(e => e.nextHop)).toEqual([0, 20])
  for (const events of [flood, discovery, direct, proactive]) {
    expect(events.filter(e => e.type === 'DELIVERED')).toHaveLength(1)
  }
})

it('dispatches real worker commands, UTF-8 messages, reset and legacy layouts', async () => {
  const postMessage = vi.fn()
  const scope = { postMessage, onmessage: (_: { data: unknown }) => {} }
  vi.stubGlobal('self', scope)
  try {
    await import('../workers/sim.worker')
    const ask = (data: unknown) => {
      scope.onmessage({ data })
      return postMessage.mock.calls.at(-1)![0]
    }
    expect(ask({ count: 2, seed: 4 })).toHaveLength(2)
    expect(ask({ type: 'ADVANCE', untilMs: 0 }).type).toBe('ERROR')
    expect(ask({ type: 'INIT', config: base }).type).toBe('READY')
    const text = 'Thử 📡'
    expect(ask({ type: 'SCHEDULE', input: { type: 'SEND', from: 10, to: 20, text } }).type).toBe('SCHEDULED')
    const batch = ask({ type: 'ADVANCE', untilMs: 3000 })
    expect(batch.type).toBe('EVENTS')
    expect(batch.events.find((e: SimEvent) => e.type === 'DELIVERED')).toMatchObject({ text, payloadBytes: 10 })
    expect(ask({ type: 'RESET' }).type).toBe('RESET')
    expect(ask({ type: 'SCHEDULE', input: send }).type).toBe('ERROR')
  } finally {
    vi.unstubAllGlobals()
  }
})

it('streams bounded batches to a worker caller without changing the simulation trace', () => {
  const session = new WorkerSession(base)
  session.schedule(0, send)
  const all: SimEvent[] = []
  let more = true
  while (more) {
    const batch = session.advance(8000, 3)
    expect(batch.events.length).toBeLessThanOrEqual(3)
    all.push(...batch.events)
    more = !batch.done
  }
  expect(all).toEqual(single(base))
})

it('applies backpressure to animation ticks and passes live actions while a pull is outstanding', () => {
  const worker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: (_: { data: unknown }) => {} }
  const render = vi.fn()
  const client = new SimulationClient(base, render, vi.fn(), worker as unknown as Worker)
  expect(worker.postMessage).toHaveBeenCalledWith({ type: 'INIT', config: base })
  worker.onmessage({ data: { type: 'READY', nowMs: 0 } })
  client.tick(16)
  client.tick(32)
  client.tick(48)
  expect(worker.postMessage).toHaveBeenCalledTimes(2)
  client.schedule(send)
  expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'SCHEDULE', input: send, atMs: undefined })
  worker.onmessage({ data: { type: 'SCHEDULED', nowMs: 10 } })
  client.tick(64)
  expect(worker.postMessage).toHaveBeenCalledTimes(3)
  worker.onmessage({ data: { type: 'EVENTS', nowMs: 16, done: true, events: [] } })
  expect(render).toHaveBeenCalledOnce()
  client.tick(80)
  expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'ADVANCE', untilMs: 80 })
  client.dispose()
  expect(worker.terminate).toHaveBeenCalledOnce()
})
