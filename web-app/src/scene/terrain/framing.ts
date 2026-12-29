import * as T from 'three'
import type { Terrain } from './model'

// Tight perspective fit. Each vertex imposes two half-space constraints per screen axis.
export function framing(t: Terrain, aspect: number, top: boolean) {
  const direction = new T.Vector3().setFromSphericalCoords(1, top ? 0.012 : 0.95, top ? 0 : 0.3)
  const right = new T.Vector3().crossVectors(new T.Vector3(0, 1, 0), direction).normalize()
  const up = new T.Vector3().crossVectors(direction, right)
  const point = new T.Vector3()
  const ky = Math.tan((16 * Math.PI) / 180) * 0.875,
    kx = ky * aspect
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity
  const fit = (x: number, y: number, z: number) => {
    point.set(x, y, z)
    const dx = point.dot(right),
      dy = point.dot(up),
      dz = point.dot(direction)
    minX = Math.min(minX, dx - kx * dz)
    maxX = Math.max(maxX, dx + kx * dz)
    minY = Math.min(minY, dy - ky * dz)
    maxY = Math.max(maxY, dy + ky * dz)
  }
  const { grid, buildings } = t.source
  for (let j = 0; j < grid.rows; j++)
    for (let i = 0; i < grid.columns; i++)
      fit(
        grid.originX + i * grid.stepXM,
        grid.elevationsM[j * grid.columns + i]!,
        grid.originZ + j * grid.stepZM,
      )
  for (const b of buildings) fit(b.x, b.height, b.z)
  for (const x of [-t.width / 2, t.width / 2])
    for (const z of [-t.depth / 2, t.depth / 2]) fit(x, -t.width * 0.037, z)
  const distance = Math.max((maxX - minX) / (2 * kx), (maxY - minY) / (2 * ky))
  const target = right.multiplyScalar((maxX + minX) / 2).addScaledVector(up, (maxY + minY) / 2)
  return { target, position: target.clone().addScaledVector(direction, distance) }
}
