import { describe, expect, it } from 'vitest'
import { elevationFromGrid, propagation } from '../engine/rf/propagation'
import { Simulator } from '../engine/sim'
import { createTerrain, fromPixels } from '../scene/terrain/model'
import { describeEvent, impulseDb, targetOf } from '../scene/vfx/events'
import { surfaceFromGrid } from '../engine/rf/surface'
import { PerspectiveCamera, Vector3, Raycaster, Mesh } from 'three'
import { framing } from '../scene/terrain/framing'
import { groundGeometry } from '../scene/terrain/geometry'
import { changeProtocol, configFor, scene, edit } from '../store/arena'

describe('terrain shared with the worker', () => {
  it('samples the same two triangles as the indexed mesh including borders', () => {
    const hill = fromPixels(2, 2, new Uint8Array([0, 0, 0, 255]), 100, 80)
    expect(hill.getElevation(0, 0)).toBe(0)
    expect(hill.getElevation(25, 25)).toBeCloseTo(40)
    expect(hill.getElevation(50, 50)).toBe(80)
    expect(() => fromPixels(2, 2, new Uint8Array(2), 100, 80)).toThrow()
  })
  it.each(['valley', 'city', 'coast'] as const)('reconstructs %s in a cloned config', (key) => {
    const t = createTerrain(key)
    const { grid, buildings, foliage } = structuredClone(t.source)
    const sample = surfaceFromGrid(grid, buildings)
    const wet = elevationFromGrid(foliage)
    for (let i = -45; i <= 45; i++) {
      const x = (t.width * i) / 100,
        z = t.depth * Math.sin(i) * 0.49
      expect(sample(x, z)).toBe(t.getElevation(x, z))
      expect(wet(x, z)).toBeCloseTo(t.getFoliageFactor(x, z))
    }
    if (key === 'city') for (const b of buildings) expect(sample(b.x, b.z)).toBe(b.height)
    if (key === 'coast') expect(Math.max(...Array.from(foliage.elevationsM))).toBeGreaterThan(0.9)
  })
  it('blocks line of sight between valleys', () => {
    const { getElevation } = createTerrain('valley')
    const view = propagation({
      tx: { x: -660, z: 0, antennaHeightM: 10 },
      rx: { x: 660, z: 0, antennaHeightM: 10 },
      frequencyMHz: 921.4,
      getElevation,
    })
    expect(view.losClear).toBe(false)
    expect(view.diffractionDb).toBeGreaterThan(25)
  })
  it('applies wet clutter only along the actual path', () => {
    const measure = (density: number) => {
      const sim = new Simulator({
        protocol: 'LoRaP2P',
        seed: 7,
        sigmaDb: 0,
        weather: 'Storm',
        foliage: {
          originX: 0,
          originZ: 0,
          stepXM: 100,
          stepZM: 100,
          columns: 2,
          rows: 2,
          elevationsM: Array(4).fill(density),
        },
        nodes: [
          { id: 1, x: 0, z: 0, antennaHeightM: 2 },
          { id: 2, x: 100, z: 0, antennaHeightM: 2 },
        ],
      })
      sim.schedule(0, { type: 'SEND', from: 1, to: 2, text: 'test' })
      sim.runUntil(500)
      return sim.drain().find((e) => e.type === 'RX_SUCCESS')!.rssiDbm!
    }
    expect(measure(0) - measure(1)).toBeCloseTo(9)
  })
})
describe('visual event mapping', () => {
  it('uses the actual half-open noise impulse interval including overlapping flashes', () => {
    const flashes = [
      { atMs: 10, durationMs: 100, riseDb: 6 },
      { atMs: 50, durationMs: 35, riseDb: 9 },
    ]
    expect([9, 10, 50, 85, 110].map((ms) => impulseDb(ms, flashes))).toEqual([0, 6, 9, 6, 0])
  })
  const event = { protocol: 'MeshPhyr' as const, atMs: 200, type: 'TX_START' as const, dst: 6 }
  it('targets the first repeater by hash, then the destination and respects DV next hop', () => {
    const nodes = [{ id: 4, x: 1, z: 2, hash: 89, antennaHeightM: 3 }]
    expect(targetOf({ ...event, path: [89, 3] }, nodes)).toBe(4)
    expect(targetOf({ ...event, path: [99] }, nodes)).toBeUndefined()
    expect(targetOf({ ...event, path: [] }, nodes)).toBe(6)
    expect(targetOf({ ...event, protocol: 'LoRaMesher', nextHop: 5 }, nodes)).toBe(5)
  })
  it('shows measured SNR, actual SF threshold and attempt', () => {
    expect(describeEvent({ ...event, type: 'RX_DROP_SNR', snrDb: -19.23 }, 11)).toBe(
      'DROP: SNR -19.2 < -17.5 dB',
    )
    expect(describeEvent({ ...event, type: 'RETRY', attempt: 2 }, 7)).toBe('RETRY 2/3')
  })
})

describe('3D sandbox', () => {
  it('matches ground triangle raycasts away from the vertices', () => {
    const t = createTerrain('valley')
    const mesh = new Mesh(groundGeometry(t))
    for (const [x, z] of [
      [-64.3, 277.1],
      [345.7, 20.9],
      [-948.2, -700.6],
    ] as const) {
      const ray = new Raycaster(new Vector3(x, 1500, z), new Vector3(0, -1, 0))
      expect(ray.intersectObject(mesh)[0]!.point.y).toBeCloseTo(t.getElevation(x, z), 3)
    }
    mesh.geometry.dispose()
  })
  it.each([0.61, 1.7, 2.45])('keeps every peak in frame at aspect %f', (aspect) => {
    const t = scene().terrain
    const grid = t.source.grid
    const { position, target } = framing(t, aspect, false)
    const camera = new PerspectiveCamera(32, aspect, 1, 50000)
    camera.position.copy(position)
    camera.lookAt(target)
    camera.updateMatrixWorld()
    const p = new Vector3()
    let extent = 0
    for (let i = 0; i < grid.elevationsM.length; i++) {
      p.set(
        grid.originX + (i % grid.columns) * grid.stepXM,
        grid.elevationsM[i]!,
        grid.originZ + Math.floor(i / grid.columns) * grid.stepZM,
      ).project(camera)
      extent = Math.max(extent, Math.abs(p.x), Math.abs(p.y))
    }
    expect(extent).toBeLessThan(0.89)
  })
  it('learns a real hilltop route on the default map and follows it with DIRECT', () => {
    const sim = new Simulator(structuredClone(configFor(scene())))
    for (const ms of [0, 1500]) sim.schedule(ms, { type: 'SEND', from: 1, to: 5, text: 'Xin chào Mesh!' })
    sim.runUntil(3000)
    const events = sim.drain()
    const tx = events.filter((e) => e.nodeId === 1 && e.type === 'TX_START')
    expect(tx.map((e) => [e.mode, e.kind])).toEqual([
      ['FLOOD', 'AT_REQ'],
      ['DIRECT', 'PATH'],
      ['DIRECT', 'AT_REQ'],
    ])
    expect([3, 4]).toContain(targetOf(tx[2]!, scene().nodes))
    expect(events.filter((e) => e.type === 'DELIVERED')).toHaveLength(2)
  })
  it('keeps the relay locations when briefly switching through P2P', () => {
    const before = scene()
    try {
      changeProtocol('LoRaP2P')
      changeProtocol('MeshPhyr')
      expect(scene().nodes.map((n) => n.role)).toEqual(before.nodes.map((n) => n.role))
    } finally {
      edit(before)
    }
  })
})
