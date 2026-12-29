import { describe, expect, it } from 'vitest'
import { loraAirTime, radioEnergy } from '../engine/rf/loraAirTime'
import { elevationFromGrid, fsplDb, knifeEdgeLossDb, propagation } from '../engine/rf/propagation'
import {
  lightningStrike, noiseDuringPacketDbm, thermalNoiseFloorDbm, weatherModel,
} from '../engine/rf/weatherModel'
import { receivePackets, receivedPowerDbm, sensitivityDbm, snrMinDb } from '../engine/rf/receiver'
import { mulberry32 } from '../engine/sim/random'
import { surfaceFromGrid } from '../engine/rf/surface'

const modem = { sf: 7, bandwidthHz: 125_000, payloadBytes: 20 }

describe('Shared urban surface', () => {
  const grid = { originX: -100, originZ: -100, stepXM: 200, stepZM: 200, columns: 2, rows: 2,
    elevationsM: [0, 0, 0, 20], interpolation: 'triangular' as const }
  const block = { x: 0, z: 0, width: 50, depth: 60, height: 50 }
  it('includes the roof up to its footprint and checks both terrain triangles outside', () => {
    const surface = surfaceFromGrid(grid, [block])
    expect(surface(-25, -30)).toBe(50)
    expect(surface(25, 30)).toBe(50)
    expect(surface(-25.001, -30)).toBe(0)
    expect(surface(50, 50)).toBeCloseTo(10)
  })
  it('adds diffraction for the building on a clear street-level path', () => {
    const link = { tx: { x: -90, z: 0, antennaHeightM: 10 },
      rx: { x: 90, z: 0, antennaHeightM: 10 }, sampleStepM: 2, frequencyMHz: 921.4 }
    expect(propagation({ ...link, getElevation: surfaceFromGrid(grid) }).losClear).toBe(true)
    const blocked = propagation({ ...link, getElevation: surfaceFromGrid(grid, [block]) })
    expect(blocked.losClear).toBe(false)
    expect(blocked.diffractionDb).toBeGreaterThan(25)
  })
  it('rejects invalid footprints before indexing', () => {
    for (const width of [Infinity, 0, 1e10]) {
      expect(() => surfaceFromGrid(grid, [{ ...block, width }])).toThrow(RangeError)
    }
  })
})

describe('LoRa PHY airtime and power', () => {
  // SX1262, preamble 8, explicit, CRC, 4/5. Exact durations from the
  // calculator's symbol counts, independent of rounding in its display.
  it.each([
    [7, 125_000, 20, 0, 43, 55.25, 56.576, 56.57],
    [11, 250_000, 50, 0, 58, 70.25, 575.488, 575.48],
    [12, 125_000, 50, 1, 58, 70.25, 2301.952, 2300],
  ])('matches Semtech SF%i / %i Hz / %i B', (sf, bandwidthHz, payloadBytes, de, payload, total, ms, display) => {
    const result = loraAirTime({ sf, bandwidthHz, payloadBytes })
    expect(result.de).toBe(de)
    expect(result.payloadSymbols).toBe(payload)
    expect(result.totalSymbols).toBe(total)
    expect(result.timeOnAirMs).toBeCloseTo(ms, 9)
    expect(Math.abs(result.timeOnAirMs - display)).toBeLessThan(display === 2300 ? 10 : 0.01)
  })

  it('includes the preamble extension, even for an empty payload', () => {
    const packet = loraAirTime({ ...modem, preambleSymbols: 12, payloadBytes: 0, header: 'implicit', crc: false })
    expect(packet.symbolMs).toBeCloseTo(1.024, 10)
    expect(packet.preambleMs).toBeCloseTo(16.64, 10)
    expect(packet.payloadSymbols).toBe(8)
    expect(packet.timeOnAirMs).toBeCloseTo(24.832, 10)
  })

  it('sets DE at the inclusive 16 ms boundary', () => {
    expect(loraAirTime({ ...modem, sf: 11 }).de).toBe(1)
    expect(loraAirTime({ ...modem, sf: 12, bandwidthHz: 256_000 }).de).toBe(1)
    expect(loraAirTime({ ...modem, sf: 12, bandwidthHz: 256_001 }).de).toBe(0)
  })

  it('uses header and CRC bits before rounding up the coding blocks', () => {
    expect(loraAirTime({ ...modem, header: 'implicit' }).payloadSymbols).toBe(38)
    expect(loraAirTime({ ...modem, crc: false }).payloadSymbols).toBe(38)
    expect(loraAirTime({ ...modem, codingRate: '4/6' }).payloadSymbols).toBe(50)
    expect(loraAirTime({ ...modem, codingRate: '4/7' }).payloadSymbols).toBe(57)
    expect(loraAirTime({ ...modem, codingRate: '4/8' }).payloadSymbols).toBe(64)
    expect(loraAirTime({ ...modem, payloadBytes: 255 }).payloadSymbols).toBe(378)
  })

  it.each([{ sf: 6 }, { sf: 7.1 }, { bandwidthHz: 0 }, { payloadBytes: -1 },
    { payloadBytes: 256 }, { payloadBytes: 1.2 }, { preambleSymbols: -1 }])('rejects invalid PHY values %o', patch => {
    expect(() => loraAirTime({ ...modem, ...patch })).toThrow(RangeError)
  })

  it('integrates the three radio states in mJ and mAh', () => {
    const txMs = loraAirTime(modem).timeOnAirMs
    const e = radioEnergy({ txMs, rxMs: 1000, sleepMs: 3_600_000 })
    expect(e.txMj).toBeCloseTo(22.031, 2)
    expect(e.rxMj).toBeCloseTo(17.49, 9)
    expect(e.sleepMj).toBeCloseTo(11.88, 9)
    expect(e.totalMj).toBeCloseTo(e.txMj + e.rxMj + e.sleepMj, 9)
    expect(e.chargeMah).toBeCloseTo((118 * 56.576 + 5300 + 3600) / 3_600_000, 12)
    const custom = radioEnergy({ txMs: 1000 }, { voltageV: 2, txMa: 10 })
    expect(custom.totalMj).toBe(20)
    expect(() => radioEnergy({ rxMs: -1 })).toThrow(RangeError)
    expect(() => radioEnergy({}, { sleepMa: -1 })).toThrow(RangeError)
  })
})

const path = {
  frequencyMHz: 921.4,
  tx: { x: 0, z: 0, antennaHeightM: 20 },
  rx: { x: 1000, z: 0, antennaHeightM: 20 },
  sampleStepM: 10,
  getElevation: (_x: number, _z: number) => 0,
}
const ridge = { ...path, getElevation: (x: number) => x === 500 ? 70 : 0 }

describe('metric terrain profile and ITU-R diffraction', () => {
  it('uses MHz and km in logarithmic FSPL', () => {
    expect(fsplDb(921.4, 1)).toBeCloseTo(91.728964158, 8)
    expect(fsplDb(921.4, 10) - fsplDb(921.4, 1)).toBeCloseTo(20, 10)
    expect(fsplDb(1842.8, 1) - fsplDb(921.4, 1)).toBeCloseTo(6.02059991, 7)
    expect(() => fsplDb(0, 1)).toThrow(RangeError)
    expect(() => fsplDb(921.4, 0)).toThrow(RangeError)
  })

  it('samples both antenna bases, handles a diagonal slope and uses the 3D range for FSPL', () => {
    const link = propagation({
      ...path, rx: { x: 30, z: 40, antennaHeightM: 30 }, getElevation: (x, z) => x + z,
    })
    expect(link.horizontalM).toBe(50)
    expect(link.distanceM).toBeCloseTo(Math.hypot(50, 80), 10)
    expect(link.fsplDb).toBeCloseTo(fsplDb(921.4, link.distanceM / 1000), 9)
    expect(link.profile[0]).toMatchObject({ losM: 20, fresnelM: 0 })
    expect(link.profile.at(-1)).toMatchObject({ losM: 100, fresnelM: 0 })
    expect(link.profile.some(p => p.x === 15 && p.z === 20 && p.losM === 60)).toBe(true)
  })

  it('distinguishes clear LOS from an edge 50 m above LOS', () => {
    const clear = propagation(path)
    expect(clear.losClear).toBe(true)
    expect(clear.fresnelClear).toBe(true)
    expect(clear.diffractionDb).toBe(0)
    const blocked = propagation(ridge)
    expect(blocked.losClear).toBe(false)
    expect(blocked.profile[50]!.fresnelM).toBeCloseTo(9.01895566, 7)
    expect(blocked.profile[50]!.clearanceM).toBe(-50)
    expect(blocked.edge.distanceM).toBe(500)
    expect(blocked.edge.v).toBeCloseTo(7.840229044, 8)
    expect(blocked.diffractionDb).toBeCloseTo(30.73169625, 7)
    expect(blocked.pathLossDb - clear.pathLossDb).toBeCloseTo(30.73169625, 7)
    expect(propagation({ ...ridge, diffraction: 'bullington' }).diffractionDb).toBeCloseTo(40.69193312, 7)
  })

  it('detects partial Fresnel intrusion and handles the cutoff', () => {
    const partial = propagation({ ...path, getElevation: x => x === 500 ? 18 : 0 })
    expect(partial).toMatchObject({ losClear: true, fresnelClear: false })
    expect(partial.diffractionDb).toBeGreaterThan(0)
    expect(knifeEdgeLossDb(-0.78)).toBe(0)
    expect(knifeEdgeLossDb(0)).toBeCloseTo(6.03285, 4)
    expect(propagation({ ...path, diffraction: 'bullington' }).diffractionDb).toBe(0)
  })

  it('constructs a reciprocal Bullington point from two different horizons', () => {
    const hills = { ...path, getElevation: (x: number) => x === 200 || x === 800 ? 40 : 0,
      diffraction: 'bullington' as const }
    const link = propagation(hills)
    expect(link.edge.distanceM).toBeCloseTo(500, 8)
    expect(link.edge.heightAboveLosM).toBeCloseTo(50, 8)
    const reverse = propagation({ ...hills, tx: path.rx, rx: path.tx })
    expect(reverse.pathLossDb).toBeCloseTo(link.pathLossDb, 8)
  })

  it('includes midpoint even on a short path and supports an effective Earth radius', () => {
    const link = propagation({ ...path, sampleStepM: 2000, effectiveEarthRadiusM: 8_500_000 })
    expect(link.profile).toHaveLength(3)
    expect(link.profile[1]!.clearanceM).toBeCloseTo(19.985294118, 7)
  })

  it('rejects coincident ground positions, invalid elevations and sampling steps', () => {
    expect(() => propagation({ ...path, rx: path.tx })).toThrow(RangeError)
    expect(() => propagation({ ...path, getElevation: () => NaN })).toThrow(RangeError)
    expect(() => propagation({ ...path, sampleStepM: 0 })).toThrow(RangeError)
    expect(() => propagation({ ...path, sampleStepM: 1e-10 })).toThrow(RangeError)
  })
})

const weather = { condition: 'Storm' as const, distanceM: 1000, seed: 51 }
const strike = { startMs: 20, durationMs: 10, riseDb: 8 }

describe('AS923-2 weather and noise', () => {
  it('applies small direct rain loss by distance, and wet loss only through clutter', () => {
    const open = weatherModel(weather)
    expect(open.wetLossDb).toBe(0)
    expect(open.rainLossDb).toBeCloseTo(0.0022464656, 9)
    expect(weatherModel({ ...weather, distanceM: 2000 }).rainLossDb).toBeCloseTo(2 * open.rainLossDb)
    expect(weatherModel({ ...weather, rainRateMmH: 300 }).rainLossDb).toBeLessThan(0.05)
    const forest = weatherModel({ ...weather, clutter: 'foliage' })
    const city = weatherModel({ ...weather, condition: 'Rain', clutter: 'urban' })
    expect(city.wetLossDb).toBeGreaterThanOrEqual(3)
    expect(forest.wetLossDb).toBeGreaterThan(city.wetLossDb)
    expect(forest.wetLossDb).toBeLessThanOrEqual(10)
    expect(forest.lossDb).toBeCloseTo(open.lossDb + forest.wetLossDb, 8)
    expect(weatherModel({ ...weather, condition: 'Clear', clutter: 'foliage' }))
      .toMatchObject({ rainLossDb: 0, wetLossDb: 0, sigmaDb: 2 })
  })

  it('is repeatable for a seed and yields Gaussian shadowing in dB', () => {
    expect(weatherModel(weather)).toEqual(weatherModel(weather))
    expect(weatherModel(weather)).not.toEqual(weatherModel({ ...weather, seed: 52 }))
    const samples = Array.from({ length: 8192 }, (_, seed) => weatherModel({ ...weather, seed }).shadowDb)
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length
    const sd = Math.sqrt(samples.reduce((a, b) => a + (b - mean) ** 2, 0) / samples.length)
    expect(Math.abs(mean)).toBeLessThan(0.3)
    expect(sd).toBeGreaterThan(6.7)
    expect(sd).toBeLessThan(7.3)
    expect(weatherModel({ ...weather, sigmaDb: 0, wetLossDb: 3, clutter: 'urban' }).shadowDb).toBe(0)
  })

  it('raises thermal noise only during lightning, including partial packet overlap', () => {
    const noise = thermalNoiseFloorDbm(125_000)
    expect(noise).toBeCloseTo(-117.03089987, 8)
    expect(thermalNoiseFloorDbm(250_000, 7) - noise).toBeCloseTo(4.0103, 4)
    const generated = lightningStrike(42, 12, 5)
    expect(generated).toEqual(lightningStrike(42, 12, 5))
    expect(generated.riseDb).toBeGreaterThanOrEqual(4)
    expect(generated.riseDb).toBeLessThanOrEqual(10)
    expect(noiseDuringPacketDbm(noise, 0, 20, [strike])).toBe(noise)
    expect(noiseDuringPacketDbm(noise, 19, 21, [strike])).toBe(noise + 8)
    expect(noiseDuringPacketDbm(noise, 30, 40, [strike])).toBe(noise)
    expect(noiseDuringPacketDbm(noise, 19, 40, [strike, { ...strike, riseDb: 9 }])).toBe(noise + 9)
  })

  it('does not propagate invalid numbers', () => {
    expect(() => weatherModel({ ...weather, seed: 1.2 })).toThrow(RangeError)
    expect(() => weatherModel({ ...weather, rainRateMmH: -1 })).toThrow(RangeError)
    expect(() => thermalNoiseFloorDbm(-1)).toThrow(RangeError)
    expect(() => lightningStrike(0, 0, 42)).toThrow(RangeError)
    expect(() => noiseDuringPacketDbm(-120, 0, 1, [{ ...strike, riseDb: 20 }])).toThrow(RangeError)
  })
})

const packet = { sf: 7, frequencyMHz: 921.4, bandwidthHz: 125_000, startMs: 0, endMs: 50, rssiDbm: -100 }

describe('input from the simulator', () => {
  it('samples a metric elevation raster with bilinear interpolation and no extrapolation', () => {
    const grid = {
      originX: -100, originZ: 10, stepXM: 100, stepZM: 50,
      columns: 3, rows: 2, elevationsM: new Float32Array([0, 20, 10, 10, 40, 80]),
    }
    const getElevation = elevationFromGrid(grid)
    expect(getElevation(-100, 10)).toBe(0)
    expect(getElevation(100, 60)).toBe(80)
    expect(getElevation(-50, 35)).toBeCloseTo(17.5, 9)
    expect(getElevation(25, 60)).toBeCloseTo(50, 9)
    const link = propagation({ ...path, getElevation,
      tx: { ...path.tx, x: -100, z: 10 }, rx: { ...path.rx, x: 100, z: 60 } })
    expect(link.profile.at(-1)!.elevationM).toBe(80)
    expect(() => getElevation(101, 60)).toThrow(RangeError)
    expect(() => elevationFromGrid({ ...grid, columns: 4 })).toThrow(RangeError)
    expect(() => elevationFromGrid({ ...grid, stepXM: 0 })).toThrow(RangeError)
  })

  it('validates runtime options even if a worker message bypasses TypeScript', () => {
    // @ts-expect-error Invalid denominator
    expect(() => loraAirTime({ ...modem, codingRate: '4/9' })).toThrow(RangeError)
    // @ts-expect-error Unknown header
    expect(() => loraAirTime({ ...modem, header: 'auto' })).toThrow(RangeError)
    // @ts-expect-error A string must not be interpreted as a boolean
    expect(() => loraAirTime({ ...modem, crc: 'false' })).toThrow(RangeError)
    // @ts-expect-error Unknown diffraction mode
    expect(() => propagation({ ...path, diffraction: 'none' })).toThrow(RangeError)
    // @ts-expect-error Unknown weather
    expect(() => weatherModel({ ...weather, condition: 'Unknown' })).toThrow(RangeError)
    // @ts-expect-error Unknown clutter
    expect(() => weatherModel({ ...weather, clutter: 'Unknown' })).toThrow(RangeError)
  })

  it('keeps PRNG streams independent and deterministic across calls', () => {
    const a = mulberry32(1)
    const b = mulberry32(1)
    const first = a()
    expect(first).toBe(0.6270739405881613)
    const second = a()
    expect(second).not.toBe(first)
    expect([b(), b()]).toEqual([first, second])
  })
})

describe('LoRa reception at one receiver', () => {
  it('uses the complete demodulation table and the receiver noise figure', () => {
    expect([7, 8, 9, 10, 11, 12].map(snrMinDb)).toEqual([-7.5, -10, -12.5, -15, -17.5, -20])
    expect(sensitivityDbm(12, 125_000)).toBeCloseTo(-137.03089987, 8)
    expect(sensitivityDbm(7, 125_000, 7)).toBeCloseTo(-123.53089987, 8)
    expect(() => snrMinDb(13)).toThrow(RangeError)
  })

  it('decodes at the exact sensitivity boundary and distinguishes impulse noise', () => {
    const min = sensitivityDbm(7, 125_000)
    const weakest = { ...packet, rssiDbm: min }
    expect(receivePackets([weakest])[0]!.decoded).toBe(true)
    expect(receivePackets([{ ...packet, rssiDbm: min - 0.001 }])[0]!.reason).toBe('BELOW_SENSITIVITY')
    const result = receivePackets([weakest], { strikes: [strike] })[0]!
    expect(result.reason).toBe('LOW_SNR')
    expect(result.snrDb).toBeCloseTo(-15.5)
  })

  it.each([[7, true], [6, true], [5.999, false], [3, false], [0, false]] as const)(
    'capture at %f dB is %s for the stronger packet, independent of order', (delta, survives) => {
      const weak = { ...packet, startMs: 49, endMs: 90, rssiDbm: packet.rssiDbm - delta }
      const results = receivePackets([weak, packet])
      expect(results[0]).toMatchObject({ decoded: false, reason: 'COLLISION' })
      expect(results[1]).toMatchObject({ decoded: survives, reason: survives ? null : 'COLLISION' })
      expect(receivePackets([packet, weak])).toEqual([...results].reverse())
    })

  it.each([{ startMs: 50, endMs: 55 }, { frequencyMHz: 921.6 }, { sf: 8 }])(
    'does not collide on touching windows, another carrier or another SF %o', patch => {
      expect(receivePackets([packet, { ...packet, ...patch }]).every(p => p.decoded)).toBe(true)
    })

  it('considers every overlapping packet and validates windows', () => {
    const results = receivePackets([packet, { ...packet, rssiDbm: -93 }, { ...packet, rssiDbm: -94 }])
    expect(results.map(p => p.reason)).toEqual(['COLLISION', 'COLLISION', 'COLLISION'])
    expect(receivePackets([])).toEqual([])
    expect(() => receivePackets([{ ...packet, endMs: 0 }])).toThrow(RangeError)
    expect(() => receivePackets([{ ...packet, rssiDbm: NaN }])).toThrow(RangeError)
  })

  it('links ToA, path, rain, antenna gains and packet decisions end to end', () => {
    const { timeOnAirMs } = loraAirTime(modem)
    const input = [path, ridge].map(terrain => {
      const { distanceM, pathLossDb } = propagation(terrain)
      const { lossDb } = weatherModel({ ...weather, distanceM, sigmaDb: 0, clutter: 'foliage' })
      const rssiDbm = receivedPowerDbm({ txDbm: 0, txGainDbi: 2, rxGainDbi: 2,
        systemLossDb: 4, pathLossDb, weatherLossDb: lossDb })
      expect(rssiDbm).toBeCloseTo(-pathLossDb - lossDb)
      return { ...packet, endMs: timeOnAirMs, rssiDbm }
    })
    expect(input.map(p => receivePackets([p])[0]!.reason)).toEqual([null, 'BELOW_SENSITIVITY'])
  })
})
