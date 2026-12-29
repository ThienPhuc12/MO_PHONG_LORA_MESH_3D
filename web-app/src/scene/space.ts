import * as T from 'three'
import type { SimNode } from '../engine/sim'
import type { Terrain } from './terrain/model'

export function aerial(t: Terrain, n: SimNode) {
  return new T.Vector3(n.x, t.getElevation(n.x, n.z) + n.antennaHeightM, n.z)
}
export function arc(t: Terrain, a: SimNode, b: SimNode) {
  const from = aerial(t, a),
    to = aerial(t, b)
  const control = from.clone().lerp(to, 0.5)
  control.y += from.distanceTo(to) * 0.32
  return new T.QuadraticBezierCurve3(from, control, to)
}
// A sparse inspection overlay, independent of the protocol's learned routes.
export function neighbors(nodes: readonly SimNode[]) {
  const pairs: [SimNode, SimNode][] = []
  for (const a of nodes) {
    if (a.alive === false) continue
    const distance = (b: SimNode) => Math.hypot(a.x - b.x, a.z - b.z)
    const nearest = nodes
      .filter((b) => b !== a && b.alive !== false)
      .sort((b, c) => distance(b) - distance(c))
      .slice(0, 2)
    for (const b of nearest) if (!pairs.some(([x, y]) => x === b && y === a)) pairs.push([a, b])
  }
  return pairs
}
