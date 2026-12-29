import { elevationFromGrid, type ElevationGrid } from './propagation'
import { finite, positive } from './validation'

export interface Building {
  x: number
  z: number
  width: number
  depth: number
  height: number
}

/** Axis-aligned roof footprints in metres. Bucket by ground cell to avoid scanning the entire city. */
export function surfaceFromGrid(grid: ElevationGrid, blocks: readonly Building[] = []) {
  const ground = elevationFromGrid(grid)
  if (!blocks.length) return ground
  const buckets = new Map<string, Building[]>()
  const cell = (x: number) => Math.floor(x / 64)
  for (const b of blocks) {
    finite('building x', b.x, -1e9, 1e9)
    finite('building z', b.z, -1e9, 1e9)
    finite('roof elevation', b.height)
    positive('building width', b.width)
    positive('building depth', b.depth)
    if ((b.width / 64 + 2) * (b.depth / 64 + 2) > 100000) throw new RangeError('building footprint')
    for (let x = cell(b.x - b.width / 2); x <= cell(b.x + b.width / 2); x++)
      for (let z = cell(b.z - b.depth / 2); z <= cell(b.z + b.depth / 2); z++) {
        const key = x + '/' + z
        if (!buckets.has(key)) buckets.set(key, [])
        buckets.get(key)!.push(b)
      }
  }
  return (x: number, z: number) => {
    let y = ground(x, z)
    for (const b of buckets.get(cell(x) + '/' + cell(z)) ?? [])
      if (Math.abs(x - b.x) <= b.width / 2 && Math.abs(z - b.z) <= b.depth / 2) y = Math.max(y, b.height)
    return y
  }
}
