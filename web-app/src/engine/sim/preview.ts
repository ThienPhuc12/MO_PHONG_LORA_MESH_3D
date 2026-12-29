export interface LayoutRequest {
  seed: number
  count: number
}

export interface PreviewNode {
  id: number
  u: number
  v: number
}

// A repeatable layout in a unit square. Coordinates are not distances in metres.
export function createLayout({ seed, count }: LayoutRequest): PreviewNode[] {
  if (!Number.isInteger(count) || count < 1 || count > 12) throw new RangeError('count')
  if (!Number.isSafeInteger(seed)) throw new RangeError('seed')
  let state = seed >>> 0
  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 0x100000000
  }
  const columns = Math.ceil(Math.sqrt(count * 1.25))
  const rows = Math.ceil(count / columns)
  return Array.from({ length: count }, (_, index) => {
    const row = Math.floor(index / columns)
    const inRow = Math.min(columns, count - row * columns)
    return {
      id: index + 1,
      u: (index % columns + 0.28 + random() * 0.44) / inRow,
      v: (row + 0.28 + random() * 0.44) / rows,
    }
  })
}
