import { mulberry32 } from '../sim/random'
import { finite, positive } from './validation'

// Scenario defaults, deliberately separate from the ITU coefficients.
const presets = {
  Clear: { rainRateMmH: 0, wetLossDb: 0, sigmaDb: 2 },
  Rain: { rainRateMmH: 25, wetLossDb: 5, sigmaDb: 4 },
  Storm: { rainRateMmH: 100, wetLossDb: 9, sigmaDb: 7 },
}

export interface WeatherPath {
  condition: keyof typeof presets
  distanceM: number
  seed: number
  clutter?: 'open' | 'foliage' | 'urban'
  rainRateMmH?: number
  wetLossDb?: number
  sigmaDb?: number
}

/** An AS923-2 link realization. Reuse a seed for the same path and weather epoch. */
export function weatherModel(input: WeatherPath) {
  const { condition, distanceM, seed, clutter = 'open' } = input
  if (!Object.hasOwn(presets, condition)) throw new RangeError('condition')
  if (!['open', 'foliage', 'urban'].includes(clutter)) throw new RangeError('clutter')
  finite('distanceM', distanceM, 0)
  const defaults = presets[condition]
  const rainRate = finite('rainRateMmH', input.rainRateMmH ?? defaults.rainRateMmH, 0)
  const sigmaDb = finite('sigmaDb', input.sigmaDb ?? defaults.sigmaDb, 0)
  const wetLossDb = condition === 'Clear' || clutter === 'open'
    ? 0 : finite('wetLossDb', input.wetLossDb ?? defaults.wetLossDb, 3, 10)
  // 1 GHz horizontal polarization, nearest tabulated P.838-3 point.
  // This is a proxy below the 1 GHz validity limit, not a 921 MHz fit.
  const rainDbPerKm = 0.0000259 * rainRate ** 0.9691
  const rainLossDb = rainDbPerKm * distanceM / 1000
  const random = mulberry32(seed)
  const normal = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
  const shadowDb = sigmaDb === 0 ? 0 : sigmaDb * normal
  return { rainDbPerKm, rainLossDb, wetLossDb, sigmaDb, shadowDb,
    lossDb: rainLossDb + wetLossDb + shadowDb }
}

export function thermalNoiseFloorDbm(bandwidthHz: number, noiseFigureDb = 6) {
  positive('bandwidthHz', bandwidthHz)
  finite('noiseFigureDb', noiseFigureDb, 0)
  return -174 + 10 * Math.log10(bandwidthHz) + noiseFigureDb
}

export interface LightningStrike {
  startMs: number
  durationMs: number
  riseDb: number
}

export function lightningStrike(startMs: number, durationMs: number, seed: number): LightningStrike {
  finite('startMs', startMs)
  positive('durationMs', durationMs)
  const random = mulberry32(seed)
  return { startMs, durationMs, riseDb: 4 + 6 * random() }
}

/** Conservative peak over a half-open packet window. Overlapping impulses use the largest rise. */
export function noiseDuringPacketDbm(
  thermalDbm: number, startMs: number, endMs: number, strikes: readonly LightningStrike[],
) {
  finite('thermalDbm', thermalDbm)
  finite('startMs', startMs)
  finite('endMs', endMs)
  if (endMs <= startMs) throw new RangeError('packet window')
  let peakDb = 0
  for (const strike of strikes) {
    finite('strike.startMs', strike.startMs)
    positive('strike.durationMs', strike.durationMs)
    finite('strike.riseDb', strike.riseDb, 4, 10)
    if (startMs < strike.startMs + strike.durationMs && strike.startMs < endMs) {
      peakDb = Math.max(peakDb, strike.riseDb)
    }
  }
  return thermalDbm + peakDb
}
