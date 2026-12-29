import { describe, it, expect } from 'vitest'
import { Simulator, type SimConfig, type SimEvent, type SimNode } from '../engine/sim'
import { configB, configFor, scene } from '../store/arena'
import { preset } from '../store/presets'
import { routesOf } from '../scene/comparison/match'

const a = { id: 10, x: 0, z: 0, antennaHeightM: 20 }
const b = { ...a, id: 20, x: 2000 }
const r = { ...a, id: 3, x: 1000, role: 'Repeater' as const }
const alt = { ...r, id: 4, z: 150 }
const msg = { type: 'SEND', from: 10, to: 20, payloadBytes: 7, wantAck: true } as const
function network(
  protocol: SimConfig['protocol'],
  nodes: SimNode[] = [a, r, b],
  options: Partial<SimConfig> = {},
) {
  return new Simulator({
    protocol,
    nodes,
    telemetry: true,
    seed: 72,
    sigmaDb: 0,
    radio: { sf: 7, bandwidthHz: 125000, txDbm: -30 },
    ...options,
  })
}
function advance(sim: Simulator, time: number) {
  expect(sim.runUntil(time)).toBe(true)
  return sim.drain()
}
const data = (events: SimEvent[], id: number) =>
  events.filter((e) => e.type === 'TX_START' && e.nodeId === id && ['DATA', 'AT_REQ'].includes(e.kind!))
const delivered = (events: SimEvent[]) => events.filter((e) => e.type === 'DELIVERED')
describe('Loss of power on the RF path', () => {
  it.each(['MeshPhyr', 'MeshCore', 'Meshtastic', 'LoRaMesher', 'LoRaP2P'] as const)(
    'runs the actual recovery preset with %s',
    (protocol) => {
      const initial = { ...scene(), protocol, comparison: null }
      const s = { ...initial, ...preset('recovery', initial) }
      expect(s.protocol).toBe(protocol)
      const sim = new Simulator(configFor(s))
      for (const e of s.timeline) sim.schedule(e.at, e.input)
      const cut = s.timeline.find((e) => e.input.type === 'KILL')!.at
      expect(s.timeline.some((e) => e.input.type === 'REVIVE')).toBe(false)
      expect(s.nodes.every((n) => n.alive !== false)).toBe(true)
      const before = advance(sim, cut - 1)
      const after = advance(sim, 85000)
      expect(data(after, 3)).toHaveLength(0)
      if (protocol === 'LoRaP2P') {
        expect(delivered([...before, ...after])).toHaveLength(0)
        expect(data(after, 4)).toHaveLength(0)
        return
      }
      expect(delivered(before)).toHaveLength(1)
      expect(delivered(after)).toHaveLength(1)
      expect(data(before, 3).length).toBeGreaterThan(0)
      expect(data(after, 4).length).toBeGreaterThan(0)
      if (protocol === 'LoRaMesher') {
        expect(data(after, 1).map((e) => e.nextHop)).toEqual([3, 4])
        expect(after.some((e) => e.type === 'RETRY')).toBe(false)
      } else {
        const retries = { MeshPhyr: 3, MeshCore: 1, Meshtastic: 3 }[protocol]
        expect(data(after, 1).map((e) => e.mode)).toEqual([...Array(retries + 1).fill('DIRECT'), 'FLOOD'])
        expect(after.some((e) => e.nodeId === 1 && e.dst === 5 && e.type === 'ROUTE_EXPIRED')).toBe(true)
      }
      const route = sim.route(1, 5)
      expect(route?.path?.[0] ?? route?.nextHop).toBe(4)
    },
  )
  it('uses the same clock and viable post-convergence probe when LoRaMesher is B', () => {
    const initial = { ...scene(), protocol: 'MeshPhyr' as const, comparison: 'LoRaMesher' as const }
    const s = { ...initial, ...preset('recovery', initial) }
    for (const config of [configFor(s), configB(s)]) {
      const sim = new Simulator(config)
      for (const e of s.timeline) sim.schedule(e.at, e.input)
      const e = advance(sim, 85000)
      expect(data(e, 1).at(-1)).toMatchObject({ mode: 'DIRECT' })
      expect(delivered(e)).toHaveLength(config.protocol === 'MeshPhyr' ? 3 : 2)
    }
  })
  it.each(['MeshPhyr', 'MeshCore'] as const)(
    'recovers %s with a second repeater already powered, no scripted revival',
    (protocol) => {
      const sim = network(protocol, [a, r, alt, b])
      sim.schedule(0, msg)
      advance(sim, 5000)
      const first = sim.route(10, 20)!.path![0]!
      sim.schedule(5100, { type: 'KILL', nodeId: first })
      sim.schedule(5200, msg)
      advance(sim, 5400)
      expect(sim.route(10, 20)?.path).toEqual([first])
      const e = advance(sim, 30000)
      const second = first === 3 ? 4 : 3
      expect(delivered(e)).toHaveLength(1)
      expect(sim.route(10, 20)?.path).toEqual([second])
      expect(sim.route(20, 10)?.path).toEqual([second])
      expect(data(e, first)).toHaveLength(0)
    },
  )
  it('loses a partially transmitted DIRECT frame, never resurrects that TX on reboot', () => {
    const sim = network('MeshPhyr')
    sim.schedule(0, msg)
    advance(sim, 3000)
    sim.schedule(3100, msg)
    const start = data(advance(sim, 3180), 3)[0]!
    expect(start.atMs + start.durationMs!).toBeGreaterThan(3180)
    sim.schedule(3180, { type: 'KILL', nodeId: 3 })
    sim.schedule(3181, { type: 'REVIVE', nodeId: 3 })
    const lost = advance(sim, 5000)
    expect(lost.some((e) => e.type === 'TX_ABORT' && e.nodeId === 3)).toBe(true)
    expect(delivered(lost)).toHaveLength(0)
    const recovered = advance(sim, 8500)
    expect(delivered(recovered)).toHaveLength(1)
    expect(data(recovered, 10)[0]).toMatchObject({ attempt: 1, time: 4, tag: start.tag, mode: 'DIRECT' })
  })
  it('does not invent an alternate or duplicate delivery after a lost return path in MeshPhyr', () => {
    const sim = network('MeshPhyr')
    sim.schedule(0, msg)
    advance(sim, 3000)
    sim.schedule(3100, { type: 'KILL', nodeId: 20 })
    sim.schedule(3200, { type: 'REVIVE', nodeId: 20 })
    sim.schedule(3300, msg)
    const e = advance(sim, 18000)
    expect(delivered(e)).toHaveLength(1)
    expect(data(e, 10).map((f) => [f.mode, f.time, f.path])).toEqual([
      ['DIRECT', 1, [3]],
      ['DIRECT', 4, [3]],
      ['DIRECT', 7, [3]],
      ['DIRECT', 10, [3]],
      ['FLOOD', 13, []],
    ])
    expect(sim.route(20, 10)?.path).toEqual([3])
    sim.schedule(18100, { type: 'KILL', nodeId: 3 })
    sim.schedule(18200, msg)
    const lost = advance(sim, 40000)
    expect(delivered(lost)).toHaveLength(0)
    expect(lost.filter((e) => e.type === 'TIMEOUT')).toHaveLength(1)
    expect(sim.route(10, 20)).toBeUndefined()
  })
  it('repairs the return route with DIRECT PATH 3 s after a MeshCore flood ACK', () => {
    const sim = network('MeshCore')
    sim.schedule(0, msg)
    advance(sim, 3000)
    sim.schedule(3100, { type: 'KILL', nodeId: 20 })
    sim.schedule(3200, { type: 'REVIVE', nodeId: 20 })
    sim.schedule(3300, msg)
    const e = advance(sim, 10000)
    const ack = e.find((e) => e.type === 'RX_SUCCESS' && e.kind === 'ACK' && e.nodeId === 10)!
    expect(ack.mode).toBe('FLOOD')
    expect(e.find((e) => e.type === 'TX_START' && e.kind === 'PATH' && e.nodeId === 10)).toMatchObject({
      atMs: ack.atMs + 3000,
      mode: 'DIRECT',
      path: [3],
      returnPath: [3],
    })
    expect(sim.route(20, 10)?.path).toEqual([3])
  })
  it('learns each eligible Meshtastic next hop and falls back locally after losing a downstream hop', () => {
    const sim = network('Meshtastic', [
      a,
      { ...r, role: 'ROUTER' },
      { ...alt, x: 2000, z: 0, role: 'ROUTER' },
      { ...b, x: 3000 },
    ])
    sim.schedule(0, msg)
    advance(sim, 4000)
    expect(sim.route(10, 20)?.nextHop).toBe(3)
    expect(sim.route(3, 20)?.nextHop).toBe(4)
    sim.schedule(4100, { type: 'KILL', nodeId: 4 })
    sim.schedule(4200, { ...msg, wantAck: false })
    const e = advance(sim, 26000)
    expect(data(e, 3).map((x) => x.mode)).toEqual(['DIRECT', 'DIRECT', 'FLOOD'])
    expect(sim.route(3, 20)).toBeUndefined()
    expect(delivered(e)).toHaveLength(0)
  })
  it('counts an overheard Meshtastic transmission only as implicit ACK, even when the destination is down', () => {
    const sim = network('Meshtastic', [a, { ...r, role: 'ROUTER' }, b])
    sim.schedule(0, msg)
    advance(sim, 3000)
    sim.schedule(3100, { type: 'KILL', nodeId: 20 })
    sim.schedule(3200, msg)
    const e = advance(sim, 32000)
    expect(e.filter((x) => x.type === 'IMPLICIT_ACK')).toHaveLength(1)
    expect(e.some((x) => x.type === 'ACKED' || x.type === 'DELIVERED')).toBe(false)
    expect(data(e, 10)).toHaveLength(1)
    expect(data(e, 3).map((x) => x.mode)).toEqual(['DIRECT', 'DIRECT', 'FLOOD'])
  })
  it('does not learn an ambiguous Meshtastic relay byte', () => {
    const sim = network('Meshtastic', [
      a,
      { ...r, role: 'ROUTER' },
      b,
      { ...alt, id: 259, role: 'CLIENT_MUTE' },
    ])
    sim.schedule(0, msg)
    const e = advance(sim, 4000)
    expect(delivered(e)).toHaveLength(1)
    expect(sim.route(10, 20)).toBeUndefined()
  })
  it('carries independent forward and reverse MeshPhyr paths, removing one hash and one byte per hop', () => {
    const sim = network('MeshPhyr', [a, r, { ...alt, x: 2000, z: 0 }, { ...b, x: 3000 }])
    sim.schedule(0, msg)
    const e = advance(sim, 4000)
    expect(sim.route(10, 20)?.path).toEqual([3, 4])
    expect(sim.route(20, 10)?.path).toEqual([4, 3])
    expect(e.find((x) => x.kind === 'PATH' && x.nodeId === 10 && x.type === 'TX_START')).toMatchObject({
      path: [3, 4],
      returnPath: [4, 3],
    })
    sim.schedule(4100, msg)
    const second = advance(sim, 9000)
    const tx = second.filter((x) => x.kind === 'AT_REQ' && x.type === 'TX_START')
    expect(tx.map((x) => [x.nodeId, x.path, x.hop, x.bytes])).toEqual([
      [10, [3, 4], 2, 27],
      [3, [4], 1, 26],
      [4, [], 0, 25],
    ])
    expect(second.filter((x) => x.type === 'ACKED')).toHaveLength(1)
  })
  it('withdraws LoRaMesher routes after ten missing control rounds, without an omniscient kill notification', () => {
    const sim = network('LoRaMesher', [a, r, b], { loRaMesher: { slotMs: 500 } })
    sim.schedule(10000, { type: 'KILL', nodeId: 3 })
    const first = advance(sim, 14000)
    expect(sim.route(10, 20)?.nextHop).toBe(3)
    const previous = first
      .filter((e) => e.kind === 'ROUTE_TABLE' && e.nodeId === 3 && e.type === 'TX_START')
      .at(-1)!
    advance(sim, previous.atMs + 9 * 3000 + 500)
    expect(sim.route(10, 20)?.nextHop).toBe(3)
    const e = advance(sim, previous.atMs + 11 * 3000)
    expect(e.some((e) => e.nodeId === 10 && e.type === 'ROUTE_EXPIRED' && e.dst === 20)).toBe(true)
    expect(sim.route(10, 3)).toBeUndefined()
    expect(sim.route(10, 20)).toBeUndefined()
    sim.schedule(44000, { type: 'REVIVE', nodeId: 3 })
    advance(sim, 62000)
    expect(sim.route(10, 20)?.nextHop).toBe(3)
  })
  it('does not paint an overhearer as the destination of a directed TDMA transmission', () => {
    const sim = network('LoRaMesher', [a, r, alt, b])
    sim.schedule(22000, msg)
    const events = advance(sim, 31000)
    const tx = data(events, 10)[0]!
    const first = events.filter(
      (e) => e.type === 'MESSAGE_START' || (e.type === 'RX_SUCCESS' && e.txId === tx.txId),
    )
    expect(first.filter((e) => e.type === 'RX_SUCCESS').every((e) => e.nextHop === tx.nextHop)).toBe(true)
    expect(first.some((e) => e.nodeId !== tx.nextHop && e.overheard)).toBe(true)
    expect(routesOf(first)).toEqual([{ from: 10, to: tx.nextHop, delivered: false }])
  })
})
