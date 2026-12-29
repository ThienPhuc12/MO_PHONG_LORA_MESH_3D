import * as T from 'three'
import { noise, type Terrain } from './model'

function colorRamp(steps: [number, string][]) {
  const stops = steps.map(([h, color]) => ({ h, c: new T.Color(color) }))
  return (y: number) => {
    const i = stops.findIndex((s) => y < s.h)
    if (i <= 0) return stops[i === 0 ? 0 : stops.length - 1]!.c.clone()
    const a = stops[i - 1]!,
      b = stops[i]!
    return a.c.clone().lerp(b.c, (y - a.h) / (b.h - a.h))
  }
}
const alpine = colorRamp([
  [0, '#1eacc0'],
  [4, '#92c5a2'],
  [18, '#c1bf77'],
  [53, '#779e4c'],
  [100, '#428054'],
  [174, '#779450'],
  [245, '#a8a171'],
  [310, '#796f62'],
  [379, '#9c9e99'],
  [420, '#d3d6cb'],
  [474, '#f7fcff'],
])
const coastal = colorRamp([
  [0, '#179ab5'],
  [5, '#e8da99'],
  [20, '#9bb460'],
  [68, '#4b9353'],
  [140, '#296e50'],
  [250, '#789552'],
])

export function groundGeometry(t: Terrain) {
  const g = new T.BufferGeometry()
  const { columns: w, rows: h, stepXM, stepZM, elevationsM: y } = t.source.grid
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  const sample = (x: number, z: number) =>
    y[Math.max(0, Math.min(h - 1, z)) * w + Math.max(0, Math.min(w - 1, x))]!
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const o = j * w + i,
        x = i * stepXM - t.width / 2,
        z = j * stepZM - t.depth / 2,
        H = y[o]!
      positions.push(x, H, z)
      if (i < w - 1 && j < h - 1) indices.push(o, o + w, o + 1, o + 1, o + w, o + w + 1)
      if (t.key === 'city') {
        const road = i % 12 === 0 || j % 12 === 0
        new T.Color(road ? '#182633' : '#59716f').toArray(colors, 3 * o)
        continue
      }
      const slope =
        Math.hypot(
          (sample(i + 1, j) - sample(i - 1, j)) / stepXM,
          (sample(i, j + 1) - sample(i, j - 1)) / stepZM,
        ) / 2
      const tint = noise(i / 3, j / 3) * 0.55 + noise(i * 1.2, j * 1.2) * 0.45
      const level = t.key === 'custom' ? (H / Math.max(1, t.peak)) * 475 + 8 : H
      const c = (t.key === 'coast' ? coastal : alpine)(level + (level > 16 ? (tint - 0.5) * 67 : 0))
      if (level > 30) c.lerp(new T.Color('#69675e'), Math.max(0, Math.min(0.86, (slope - 0.58) * 0.84)))
      // Bake directional occlusion and small-scale variation into static vertices.
      let shade = 0
      for (let k = 1; k <= 32 && k <= i; k += k < 8 ? 1 : 3)
        shade = Math.max(shade, (sample(i - k, j + Math.round(k * 0.45)) - H) / (k * stepXM))
      c.multiplyScalar(
        (0.74 + 0.52 * tint) *
          (1 - 0.48 * T.MathUtils.smoothstep(shade, 0.6, 1.6)) *
          (1 - 0.27 * t.source.foliage.elevationsM[o]!),
      )
      colors.push(c.r, c.g, c.b)
    }
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}

export function edgeGeometry(t: Terrain) {
  const { columns: w, rows: h, stepXM, stepZM, elevationsM: y } = t.source.grid
  const pos: number[] = [],
    col: number[] = [],
    ix: number[] = [],
    border: number[] = []
  for (let x = 0; x < w - 1; x++) border.push(x)
  for (let z = 0; z < h - 1; z++) border.push(z * w + w - 1)
  for (let x = w - 1; x > 0; x--) border.push((h - 1) * w + x)
  for (let z = h - 1; z >= 0; z--) border.push(z * w)
  const base = t.width * 0.037
  for (let i = 0; i < border.length; i++) {
    const index = border[i]!,
      x = (index % w) * stepXM - t.width / 2,
      z = Math.floor(index / w) * stepZM - t.depth / 2
    const H = y[index]!,
      fraction = noise(x / 120, z / 120)
    const layers = [H, H * 0.92 - 3, H * 0.6 - 8, -base * (0.48 + fraction * 0.12), -base * 0.93, -base]
    layers.forEach((e, k) => {
      const offset = pos.length / 3
      pos.push(x, e, z)
      const c = new T.Color(['#5e674f', '#5b5143', '#423e38', '#272933', '#121d29', '#213448'][k]!)
      c.multiplyScalar(0.7 + 0.55 * fraction)
      col.push(c.r, c.g, c.b)
      if (i > 0 && k > 0) ix.push(offset - 7, offset - 1, offset, offset - 7, offset, offset - 6)
    })
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(col, 3))
  g.setIndex(ix)
  g.computeVertexNormals()
  return g
}
