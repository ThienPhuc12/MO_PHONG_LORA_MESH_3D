import { describe, it, expect } from 'vitest'
import { PerspectiveCamera, Vector3 } from 'three'
import { scene, configFor, configB } from '../store/arena'
import { preset } from '../store/presets'
import { WorkerSession } from '../workers/session'
import { PairedRun, type Side, summarize, routesOf } from '../scene/comparison/match'
import { copyPose } from '../scene/comparison/cameras'
import { report, csv, json, replayReport } from '../scene/comparison/report'
function arena(same = false) {
  const s = {
    ...scene(),
    ...preset('valley', scene()),
    comparison: same ? ('MeshPhyr' as const) : ('Meshtastic' as const),
  }
  const configs = { A: configFor(s), B: configB(s) }
  const match = new PairedRun(configs, 'valley')
  const workers = { A: new WorkerSession(configs.A), B: new WorkerSession(configs.B) }
  const dispatch = (at: number, input: Parameters<WorkerSession['schedule']>[1]) =>
    match.schedule(at, input, (side, t, cmd) => workers[side].schedule(t, cmd))
  const drain = (side: Side, ms: number, limit: number) => {
    for (let i = 0; i < 10000; i++) {
      const batch = workers[side].advance(ms, limit, 1)
      const result = match.accept(side, batch)
      if (batch.done) return result
    }
    throw new Error('worker did not finish')
  }
  return { match, workers, dispatch, drain }
}
describe('paired arena', () => {
  it('preserves chosen technologies and relay placement when using P2P on side A', () => {
    const initial = { ...scene(), protocol: 'LoRaP2P' as const, comparison: 'MeshCore' as const }
    const recovery = { ...initial, ...preset('recovery', initial) }
    expect(configFor(recovery).protocol).toBe('LoRaP2P')
    expect(configB(recovery).nodes[2]?.role).toBe('Repeater')
    const burst = { ...initial, ...preset('burst', initial) }
    expect(
      configB(burst)
        .nodes.filter((n) => n.role === 'Repeater')
        .map((n) => n.id),
    ).toEqual([1, 6, 11, 16, 21, 26])
  })
  it('rejects mismatched worker horizons', () => {
    const { drain } = arena()
    drain('A', 250, 16)
    expect(() => drain('B', 251, 16)).toThrow()
  })
  it('uses the same initial sites, effective RF and seed, rejecting an unequal pair', () => {
    const { match } = arena()
    const { A, B } = match.configs
    expect(A.terrain).toBe(B.terrain)
    expect(A.seed).toBe(B.seed)
    expect(A.radio).toEqual(B.radio)
    expect(() => new PairedRun({ A, B: { ...B, seed: 43 } }, 'valley')).toThrow()
    expect(
      () =>
        new PairedRun({ A, B: { ...B, nodes: B.nodes.map((n) => ({ ...n, antennaHeightM: 3 })) } }, 'valley'),
    ).toThrow()
  })
  it('commits only a shared timestamp, even with different chunk sizes, arrivals and live inputs', () => {
    const { match, dispatch, drain } = arena(true)
    dispatch(0, { type: 'SEND', from: 1, to: 5, payloadBytes: 20 })
    dispatch(10.25, { type: 'WEATHER', condition: 'Storm' })
    dispatch(18.5, { type: 'LIGHTNING', durationMs: 230 })
    dispatch(272.875, { type: 'KILL', nodeId: 3 })
    expect(drain('B', 1000, 1)).toBeUndefined()
    expect(match.logs.B).toHaveLength(0)
    const result = drain('A', 1000, 128)!
    expect(result.A).toEqual(result.B)
    expect(match.logs.A).toEqual(match.logs.B)
    expect(match.logs.B.find((e) => e.type === 'NODE_STATE')?.atMs).toBe(272.875)
    expect(match.samples.map((s) => s.atMs)).toEqual([0, 250, 500, 750, 1000])
    expect(match.current!.A.meanMah).toBeCloseTo(result.A.mah / 6, 10)
    dispatch(1000, { type: 'REVIVE', nodeId: 3 })
    drain('A', 1000, 3)
    drain('B', 1000, 1)
    expect(match.samples).toHaveLength(5)
    expect(match.logs.A.at(-1)).toMatchObject({ alive: true })
  })
  it('does not compare latency with no deliveries and computes the winning direction from data', () => {
    const { drain } = arena()
    drain('A', 1000, 12)
    const sample = drain('B', 1000, 2)!
    expect(summarize(sample).find((m) => m.key === 'latencyMs')?.better).toBe(null)
    const rows = summarize({
      ...sample,
      A: { ...sample.A, pdr: 92, tx: 120 },
      B: { ...sample.B, pdr: 84, tx: 15 },
    })
    expect(rows.find((r) => r.key === 'pdr')).toMatchObject({ better: 'A', delta: 8 })
    expect(rows.find((r) => r.key === 'tx')).toMatchObject({ better: 'B', delta: 105 })
  })
  it('exports all events, the common schedule, terrain and measurement series independently of the 600-event HUD', () => {
    const { match, dispatch, drain } = arena()
    for (let i = 0; i < 52; i++)
      dispatch(i * 1200, { type: 'SEND', from: 1, to: 5, text: '=1,"Xin chào"\nabc' })
    drain('A', 65000, 32)
    drain('B', 65000, 128)
    const r = report(match)
    const parsed = JSON.parse(json(r))
    expect(parsed.events.B.length + parsed.events.A.length).toBeGreaterThan(600)
    expect(parsed.events.A.length).toBe(match.logs.A.length)
    expect(parsed.events.B.length).toBe(match.logs.B.length)
    expect(parsed.inputs).toHaveLength(52)
    expect(parsed.samples.at(-1).atMs).toBe(65000)
    expect(parsed.environment.terrain.elevationsM).toBeInstanceOf(Array)
    const data = csv(r)
    expect(data).toContain('rssiDbm')
    expect(data).toContain('RX_SUCCESS')
    expect(data).toContain('""Xin chào""')
    expect(data).not.toContain(',"=1,')
    expect(routesOf(match.logs.A).length).toBeGreaterThan(0)
  })
  it('mirrors both target and camera pose without sharing mutable vectors', () => {
    const rig = () => ({ object: new PerspectiveCamera(), target: new Vector3() })
    const a = rig(),
      b = rig()
    a.object.position.set(17, 26, 31)
    a.target.set(3, 5, 7)
    a.object.lookAt(a.target)
    copyPose(a, b)
    expect(b.object.position).toEqual(a.object.position)
    expect(b.object.quaternion.angleTo(a.object.quaternion)).toBeCloseTo(0)
    expect(b.target).toEqual(a.target)
    expect(b.target).not.toBe(a.target)
  })
  it('clears the previous successful path on a new failed send', () => {
    const { match, dispatch, drain } = arena()
    dispatch(0, { type: 'SEND', from: 1, to: 5, payloadBytes: 20 })
    dispatch(1500, { type: 'KILL', nodeId: 1 })
    dispatch(1600, { type: 'SEND', from: 1, to: 5, payloadBytes: 20 })
    drain('A', 2400, 4)
    drain('B', 2400, 27)
    expect(routesOf(match.logs.A)).toHaveLength(0)
  })
  it('replays an exported JSON with chronological edits at the exact paused timestamp', () => {
    const { match, dispatch, drain } = arena()
    dispatch(50, { type: 'SEND', from: 1, to: 5, payloadBytes: 20 })
    dispatch(2750, { type: 'WEATHER', condition: 'Storm' })
    drain('A', 50, 3)
    drain('B', 50, 1)
    dispatch(50, { type: 'KILL', nodeId: 1 })
    drain('A', 50, 1)
    drain('B', 50, 14)
    dispatch(50, { type: 'REVIVE', nodeId: 1 })
    dispatch(2717.35, { type: 'SEND', from: 1, to: 5, payloadBytes: 30 })
    dispatch(2800, { type: 'LIGHTNING', durationMs: 360 })
    drain('A', 4601.25, 5)
    drain('B', 4601.25, 3)
    const parsed = JSON.parse(json(report(match)))
    for (const side of ['A', 'B'] as const)
      expect(JSON.parse(JSON.stringify(replayReport(parsed, side)))).toEqual(parsed.events[side])
  })
})
