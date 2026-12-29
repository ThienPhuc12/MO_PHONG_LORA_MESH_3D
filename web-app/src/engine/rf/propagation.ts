import { finite, integer, positive } from './validation'

const LIGHT_SPEED_M_S = 299_792_458

export interface RadioSite {
  x: number
  z: number
  antennaHeightM: number
}

export interface ElevationGrid {
  interpolation?: 'bilinear' | 'triangular'
  originX: number
  originZ: number
  stepXM: number
  stepZM: number
  columns: number
  rows: number
  /** Row-major elevation samples, increasing x along a row and z between rows. */
  elevationsM: ArrayLike<number>
}

/** Adapt a projected DEM or DSM to the same callback used by analytic terrain. */
export function elevationFromGrid({
  originX, originZ, stepXM, stepZM, columns, rows, elevationsM, interpolation,
}: ElevationGrid) {
  finite('originX', originX)
  finite('originZ', originZ)
  positive('stepXM', stepXM)
  positive('stepZM', stepZM)
  integer('columns', columns, 2, Number.MAX_SAFE_INTEGER)
  integer('rows', rows, 2, Number.MAX_SAFE_INTEGER)
  if (elevationsM.length !== rows * columns) throw new RangeError('elevationsM.length')

  // Division by a rounded cell size can move a true edge one ULP outside
  // the raster (e.g. 2400 / (2400 / 7)). Never extrapolate off the DEM.
  const axis = (name: string, value: number, last: number) => {
    const margin = 4 * Number.EPSILON * last
    finite(name, value, -margin, last + margin)
    return value < margin ? 0 : value > last - margin ? last : value
  }
  return (x: number, z: number) => {
    const u = axis('grid x', (x - originX) / stepXM, columns - 1)
    const v = axis('grid z', (z - originZ) / stepZM, rows - 1)
    const col = Math.min(Math.floor(u), columns - 2)
    const row = Math.min(Math.floor(v), rows - 2)
    const offset = row * columns + col
    // Same NE–SW diagonal as the render mesh. Keep the legacy DEM default bilinear.
    if (interpolation === 'triangular') {
      const a = u - col, b = v - row
      const ne = elevationsM[offset + 1]!, sw = elevationsM[offset + columns]!
      return finite('grid elevation', a + b <= 1
        ? (1 - a - b) * elevationsM[offset]! + a * ne + b * sw
        : (a + b - 1) * elevationsM[offset + columns + 1]! + (1 - b) * ne + (1 - a) * sw)
    }
    const alongRow = (i: number) => elevationsM[i]! * (1 - (u - col)) + elevationsM[i + 1]! * (u - col)
    const height = alongRow(offset) * (1 - (v - row)) + alongRow(offset + columns) * (v - row)
    return finite('grid elevation', height)
  }
}

export interface TerrainPath {
  tx: RadioSite
  rx: RadioSite
  frequencyMHz: number
  /** Terrain or surface model in metres, in the same local frame as x and z. */
  getElevation: (x: number, z: number) => number
  sampleStepM?: number
  diffraction?: 'single' | 'bullington'
  /** Omit for flat geometry. Supply an effective radius to include refraction/curvature. */
  effectiveEarthRadiusM?: number
}

export interface ProfilePoint {
  x: number
  z: number
  distanceM: number
  elevationM: number
  earthBulgeM: number
  losM: number
  clearanceM: number
  fresnelM: number
  v: number | null
}

export function fsplDb(frequencyMHz: number, distanceKm: number) {
  positive('frequencyMHz', frequencyMHz)
  positive('distanceKm', distanceKm)
  return 32.44 + 20 * Math.log10(frequencyMHz) + 20 * Math.log10(distanceKm)
}

/** ITU-R P.526-16 eq. 31. Positive v means the obstacle rises above LOS. */
export function knifeEdgeLossDb(v: number) {
  finite('v', v)
  if (v <= -0.78) return 0
  const a = v - 0.1
  return 6.9 + 20 * Math.log10(Math.hypot(a, 1) + a)
}

function edgeAt(distanceM: number, heightAboveLosM: number, radiusM: number) {
  return { distanceM, heightAboveLosM, v: Math.SQRT2 * heightAboveLosM / radiusM }
}

function validateSite(site: RadioSite) {
  finite('x', site.x)
  finite('z', site.z)
  finite('antennaHeightM', site.antennaHeightM, 0)
}

/** Horizontal terrain profile for diffraction, slant antenna-to-antenna range for FSPL. */
export function propagation({
  tx, rx, frequencyMHz, getElevation, sampleStepM = 10, diffraction = 'single', effectiveEarthRadiusM,
}: TerrainPath) {
  validateSite(tx)
  validateSite(rx)
  positive('frequencyMHz', frequencyMHz)
  positive('sampleStepM', sampleStepM)
  if (diffraction !== 'single' && diffraction !== 'bullington') throw new RangeError('diffraction')
  const curvature = effectiveEarthRadiusM === undefined
    ? 0 : 1 / positive('effectiveEarthRadiusM', effectiveEarthRadiusM)
  const dx = rx.x - tx.x
  const dz = rx.z - tx.z
  const horizontalM = positive('horizontalM', Math.hypot(dx, dz))
  // Even segment count always samples the midpoint and keeps the requested maximum spacing.
  const segments = 2 * Math.max(1, Math.ceil(horizontalM / sampleStepM / 2))
  if (segments > 100_000) throw new RangeError('Too many profile samples')
  const terrain = (x: number, z: number) => finite('elevationM', getElevation(x, z))
  const groundTx = terrain(tx.x, tx.z)
  const groundRx = terrain(rx.x, rx.z)
  const txM = groundTx + tx.antennaHeightM
  const rxM = groundRx + rx.antennaHeightM
  const distanceM = Math.hypot(horizontalM, rxM - txM)
  const freeSpace = fsplDb(frequencyMHz, distanceM / 1000)
  const wavelengthM = LIGHT_SPEED_M_S / (frequencyMHz * 1e6)
  const radius = (d: number) => Math.sqrt(wavelengthM * d * (horizontalM - d) / horizontalM)

  const profile: ProfilePoint[] = []
  let dominant: ReturnType<typeof edgeAt> | undefined
  let txSlope = -Infinity
  let rxSlope = -Infinity
  let fresnelClear = true
  for (let i = 0; i <= segments; i++) {
    const u = i / segments
    const x = i === segments ? rx.x : tx.x + dx * u
    const z = i === segments ? rx.z : tx.z + dz * u
    const d1 = horizontalM * u
    const d2 = horizontalM - d1
    const elevationM = i === 0 ? groundTx : i === segments ? groundRx : terrain(x, z)
    const earthBulgeM = d1 * d2 * curvature / 2
    const losM = txM + (rxM - txM) * u
    const clearanceM = losM - elevationM - earthBulgeM
    const fresnelM = radius(d1)
    let v: number | null = null
    if (i > 0 && i < segments) {
      const edge = edgeAt(d1, -clearanceM, fresnelM)
      v = edge.v
      if (!dominant || v > dominant.v) dominant = edge
      // Slopes relative to the direct ray, so terminal elevations cancel.
      txSlope = Math.max(txSlope, -clearanceM / d1)
      rxSlope = Math.max(rxSlope, -clearanceM / d2)
      if (clearanceM < fresnelM) fresnelClear = false
    }
    profile.push({ x, z, distanceM: d1, elevationM, earthBulgeM, losM, clearanceM, fresnelM, v })
  }
  if (!dominant) throw new RangeError('No interior terrain sample')
  const losClear = dominant.v < 0
  let edge = dominant
  // P.526 §4.5.1. A tangent ray uses v=0 directly to avoid a 0/0 intersection.
  if (diffraction === 'bullington' && dominant.v > 0) {
    const db = horizontalM * rxSlope / (txSlope + rxSlope)
    edge = edgeAt(db, txSlope * db, radius(db))
  }
  const singleDb = knifeEdgeLossDb(edge.v)
  const diffractionDb = diffraction === 'bullington'
    ? singleDb + (1 - Math.exp(-singleDb / 6)) * (10 + 0.02 * horizontalM / 1000)
    : singleDb
  return {
    distanceM, horizontalM, wavelengthM, profile, edge, losClear, fresnelClear,
    fsplDb: freeSpace, diffractionDb, pathLossDb: freeSpace + diffractionDb,
  }
}
