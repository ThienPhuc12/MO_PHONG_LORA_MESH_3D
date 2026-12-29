import { describe, expect, it } from 'vitest'
import { protocols } from '../engine/protocols'
import { Simulator, type SimConfig } from '../engine/sim'
import { Metrics } from '../engine/sim/metrics'
import { mulberry32 } from '../engine/sim/random'
import { createTerrain, fromPixels } from '../scene/terrain/model'
import { groundGeometry } from '../scene/terrain/geometry'
import { configFor, scene } from '../store/arena'
import { WorkerSession } from '../workers/session'
import { PairedRun } from '../scene/comparison/match'
import { report } from '../scene/comparison/report'

describe('production RF provenance', () => {
  it('exports the effective global RF and queue settings with per-node overrides', () => {
    const config: SimConfig = {
      protocol: 'MeshPhyr',
      seed: 21,
      telemetry: true,
      nodes: [
        { id: 1, x: 0, z: 0, antennaHeightM: 2 },
        { id: 2, x: 100, z: 0, antennaHeightM: 2, txDbm: 6, workers: 2 },
      ],
      radio: { txDbm: 9, noiseFigureDb: 8 },
      meshPhyr: { workers: 4, queueSize: 7, workMs: 2 },
    }
    const pair = new PairedRun({ A: config, B: config }, 'flat')
    for (const side of ['A', 'B'] as const) pair.accept(side, new WorkerSession(config).advance(0))
    const data = report(pair)
    expect(data.parameters.A.nodes[0]).toMatchObject({
      txDbm: 9,
      noiseFigureDb: 8,
      workers: 4,
      queueSize: 7,
      workMs: 2,
    })
    expect(data.parameters.B.nodes[1]).toMatchObject({ txDbm: 6, workers: 2 })
  })
  it.each(protocols)('%s responds to power and link loss before PDR is computed', (protocol) => {
    const nodes = [1, 2].map((id) => ({ id, x: (id - 1) * 1000, z: 0, antennaHeightM: 30 }))
    const run = (txDbm: number, systemLossDb = 0) => {
      const config: SimConfig = {
        nodes,
        protocol,
        seed: 21,
        sigmaDb: 0,
        telemetry: true,
        radio: { txDbm, systemLossDb, frequencyMHz: 921.4, bandwidthHz: 125000, sf: 7 },
      }
      const metrics = new Metrics(nodes)
      const sim = new Simulator(config)
      expect(metrics.at(0).pdr).toBeNull()
      // Give proactive routing time to advertise before requesting a unicast.
      sim.schedule(7000, { type: 'SEND', from: 1, to: 2, payloadBytes: 10 })
      expect(sim.runUntil(20000)).toBe(true)
      const events = sim.drain()
      const rx = events.find((e) => e.peerId === 1 && e.nodeId === 2 && e.rssiDbm !== undefined)!
      expect(rx.rssiDbm).toBeCloseTo(txDbm - systemLossDb - 32.44 - 20 * Math.log10(921.4), 10)
      expect(rx.snrDb).toBeCloseTo(rx.rssiDbm! + 174 - 10 * Math.log10(125000) - 6, 10)
      metrics.ingest(events)
      const totals = metrics.at(sim.nowMs)
      const sent = events.filter((e) => e.type === 'MESSAGE_START')
      const delivered = new Set(events.filter((e) => e.type === 'DELIVERED').map((e) => e.messageId))
      expect(sent).toHaveLength(1)
      expect(totals.pdr).toBe((100 * sent.filter((e) => delivered.has(e.messageId)).length) / sent.length)
      return { rx, pdr: totals.pdr }
    }
    const base = run(8)
    const stronger = run(14)
    expect(stronger.rx.rssiDbm! - base.rx.rssiDbm!).toBeCloseTo(6, 10)
    expect(base.pdr).toBe(100)
    const blocked = run(8, 55)
    expect(blocked.rx.type).toBe('RX_DROP_SNR')
    expect(blocked.pdr).toBe(0)
  })
})
describe('scene and worker use the same elevation in metres', () => {
  it('includes the outermost DEM sample even if dividing by the cell size rounds up', () => {
    const gray = new Uint8Array(8 * 8)
    gray[63] = 255
    const t = fromPixels(8, 8, gray, 2400, 750)
    expect(t.getElevation(1200, 1200)).toBe(750)
    expect(() => t.getElevation(1200.000001, 1200)).toThrow(RangeError)
  })
  it.each(['valley', 'city', 'coast', 'custom'] as const)(
    '%s includes mesh vertices, roofs, boundaries and off-grid points',
    (key) => {
      const random = mulberry32(43)
      const terrain =
        key === 'custom'
          ? fromPixels(
              43,
              37,
              Uint8Array.from({ length: 43 * 37 }, () => random() * 256),
              1234.5,
              387,
              903.5,
            )
          : createTerrain(key)
      const geometry = groundGeometry(terrain)
      try {
        const vertices = geometry.getAttribute('position')
        const { grid, buildings } = terrain.source
        let largestVertexError = 0
        const samples = new Map<string, { x: number; z: number }>()
        const add = (x: number, z: number) => samples.set([x, z].join('/'), { x, z })
        for (let i = 0; i < vertices.count; i++) {
          largestVertexError = Math.max(largestVertexError, Math.abs(vertices.getY(i) - grid.elevationsM[i]!))
          if (i % 47 === 0) add(vertices.getX(i), vertices.getZ(i))
        }
        expect(largestVertexError).toBe(0)
        for (const x of [-terrain.width / 2, 0, terrain.width / 2])
          for (const z of [-terrain.depth / 2, 0, terrain.depth / 2]) add(x, z)
        for (const b of buildings) {
          add(b.x, b.z)
          add(b.x - b.width / 2, b.z + b.depth / 2)
          add(b.x + b.width / 2 + 1e-6, b.z)
        }
        for (let i = 0; i < 1000; i++) add((random() - 0.5) * terrain.width, (random() - 0.5) * terrain.depth)
        const nodes = Array.from(samples.values(), (p, id) => ({ ...p, id, antennaHeightM: 2, alive: false }))
        const config = configFor({ ...scene(), terrain, nodes, protocol: 'LoRaP2P' })
        const session = new WorkerSession(structuredClone(config))
        let largestError = 0
        for (const n of nodes) {
          const value = session.advance(0, 256, n.id).snapshot!.elevationM!
          largestError = Math.max(largestError, Math.abs(value - terrain.getElevation(n.x, n.z)))
        }
        expect(largestError).toBe(0)
      } finally {
        geometry.dispose()
      }
    },
  )
})
