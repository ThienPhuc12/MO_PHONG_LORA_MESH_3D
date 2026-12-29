import { elevationFromGrid, type ElevationGrid } from '../../engine/rf/propagation'
import { surfaceFromGrid, type Building } from '../../engine/rf/surface'
import { mulberry32 } from '../../engine/sim/random'

export const maps = {
  valley: 'Thung lũng & Đồi núi',
  city: 'Đô thị dày đặc',
  coast: 'Lưu vực sông & Ven biển',
  custom: 'Heightmap tùy chỉnh',
}
export type MapKey = keyof typeof maps
export type Terrain = ReturnType<typeof assemble>
const clamp = (n: number) => Math.min(1, Math.max(0, n))
const smooth = (u: number) => clamp(u) ** 2 * (3 - 2 * clamp(u))
function hash(x: number, z: number) {
  let n = Math.imul(x, 198491317) ^ Math.imul(z, 6542989)
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}
export function noise(x: number, z: number) {
  const a = Math.floor(x),
    b = Math.floor(z)
  const s = smooth(x - a),
    t = smooth(z - b)
  return (
    (hash(a, b) * (1 - s) + hash(a + 1, b) * s) * (1 - t) +
    (hash(a, b + 1) * (1 - s) + hash(a + 1, b + 1) * s) * t
  )
}
function assemble(
  key: MapKey,
  width: number,
  depth: number,
  columns: number,
  rows: number,
  heights: Float32Array,
  density: Float32Array,
  buildings: Building[] = [],
) {
  const grid: ElevationGrid = {
    originX: -width / 2,
    originZ: -depth / 2,
    columns,
    rows,
    stepXM: width / (columns - 1),
    stepZM: depth / (rows - 1),
    interpolation: 'triangular',
    elevationsM: heights,
  }
  const foliage = { ...grid, elevationsM: density }
  let peak = 0
  for (const h of heights) peak = Math.max(peak, h)
  for (const b of buildings) peak = Math.max(peak, b.height)
  return {
    key,
    width,
    depth,
    peak,
    source: { grid, foliage, buildings },
    getElevation: surfaceFromGrid(grid, buildings),
    getFoliageFactor: elevationFromGrid(foliage),
    sampleStepM:
      key === 'city'
        ? 2
        : Math.max(1, Math.hypot(width, depth) / 80000, Math.min(grid.stepXM, grid.stepZM) / 2),
  }
}

export function createTerrain(key: Exclude<MapKey, 'custom'>) {
  const city = key === 'city',
    coast = key === 'coast'
  const width = city ? 1440 : 2400,
    depth = city ? 1080 : 1680
  const columns = city ? 193 : 257,
    rows = city ? 145 : 181
  const heights = new Float32Array(columns * rows),
    density = new Float32Array(columns * rows)
  const buildings: Building[] = []
  if (city) {
    const rand = mulberry32(983)
    for (let i = -8; i < 8; i++)
      for (let j = -6; j < 6; j++) {
        const x = i * 90 + 45,
          z = j * 90 + 45
        const centrality = Math.exp(-((x / 470) ** 2 + (z / 400) ** 2))
        if (rand() < 0.13) continue
        const split = rand() > 0.46
        for (let k = 0; k < (split ? 2 : 1); k++)
          buildings.push({
            x: x + (split ? (k ? 17 : -17) : 0),
            z: z + rand() * 10 - 5,
            width: split ? 27 : 44 + rand() * 24,
            depth: 35 + rand() * 30,
            height: 18 + Math.floor((rand() ** 2 * (50 + 200 * centrality)) / 4) * 4,
          })
      }
  }
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < columns; col++) {
      const idx = row * columns + col
      const x = width * (col / (columns - 1) - 0.5),
        z = depth * (row / (rows - 1) - 0.5)
      if (city) {
        density[idx] = col % 12 === 0 || row % 12 === 0 ? 0 : 1
        continue
      }
      const ridge = (s: number) => 1 - Math.abs(2 * noise((x + 730) / s, (z + 822) / s) - 1)
      const detail = ridge(155) * 0.24 + ridge(76) * 0.11 + ridge(39) * 0.055 + ridge(19) * 0.025
      const wind =
        x + 100 * Math.sin(z * 0.006) + 65 * Math.sin(z * 0.002) + 45 * (noise(x / 180, z / 130) - 0.5)
      let h: number
      if (coast) {
        const shore = 360 + 110 * Math.sin(x / 235) + 75 * Math.sin(x / 94) - z + 90 * detail
        const river = Math.abs(x - 190 * Math.sin(z / 160) + 230) - 65 - Math.max(0, z + 100) * 0.48
        h = Math.max(0, Math.min(shore, river)) ** 0.84 * (0.25 + ridge(520) * 0.35 + detail)
      } else {
        const divide = Math.exp(-((wind / 365) ** 2))
        const rim = Math.max(0.59 * smooth((Math.abs(x) - 720) / 450), 0.56 * smooth((-z - 410) / 480))
        const spine = 0.6 + 0.3 * ridge(350) + 0.1 * Math.cos(z / 90)
        const valley = 25 + 42 * noise(x / 314, z / 273) + 42 * detail
        const river = Math.abs(x + 665 + 75 * Math.sin(z / 173) + 32 * Math.cos(z / 85) + 25 * detail)
        const bank = smooth((river - 24) / 135)
        h =
          (valley + (divide * spine + rim) * (295 + 405 * detail + 103 * ridge(276))) *
          bank *
          (1 - 0.36 * smooth((z - 580) / 280))
      }
      heights[idx] = h
      density[idx] =
        smooth((h - 1) / 18) *
        (1 - smooth((h - 130) / 140)) *
        clamp((noise(x / 153, z / 148) + 0.4 * noise(x / 52, z / 52) - 0.31) * (coast ? 2.6 : 1.45))
    }
  return assemble(key, width, depth, columns, rows, heights, density, buildings)
}

export function fromPixels(
  columns: number,
  rows: number,
  gray: Uint8Array,
  width: number,
  maxM: number,
  depth = (width * (rows - 1)) / (columns - 1),
) {
  if (
    columns < 2 ||
    rows < 2 ||
    gray.length !== columns * rows ||
    !(width > 0 && maxM > 0) ||
    !(depth > 0) ||
    !Number.isFinite(width + maxM + depth)
  )
    throw new RangeError('DEM')
  return assemble(
    'custom',
    width,
    depth,
    columns,
    rows,
    Float32Array.from(gray, (value) => (maxM * value) / 255),
    new Float32Array(gray.length),
  )
}
