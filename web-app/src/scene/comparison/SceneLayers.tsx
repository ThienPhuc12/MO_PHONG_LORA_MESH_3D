import { useMemo } from 'react'
import { Line } from '@react-three/drei'
import { useArena, configB, scene } from '../../store/arena'
import { useLive } from '../playback'
import { arc } from '../space'
import type { Side } from './match'

export function usePaneNodes(side: Side) {
  const nodes = useArena((s) => s.nodes),
    comparison = useArena((s) => s.comparison)
  return useMemo(
    () => (side === 'B' && comparison ? configB(scene()).nodes : nodes),
    [side, nodes, comparison],
  )
}

export function RouteLayer({ side, overlay }: { side: Side; overlay: boolean }) {
  const nodes = useArena((s) => s.nodes),
    terrain = useArena((s) => s.terrain)
  const events = useLive((s) => (side === 'A' ? s.events : s.eventsB))
  const run = useLive((s) => s.match)
  const focus = useLive((s) => !!s.focus)
  const edges = useMemo(() => {
    const lookup = new Map(nodes.map((n) => [n.id, n]))
    const all = run ? [...run.routes[side].edges.values()] : []
    return all
      .sort((a, b) => Number(b.delivered) - Number(a.delivered))
      .slice(0, 96)
      .flatMap((edge) => {
        const a = lookup.get(edge.from),
          b = lookup.get(edge.to)
        if (!a || !b || a.alive===false || b.alive===false) return []
        const curve = arc(terrain, a, b)
        // Separate coincident lanes visually. Endpoints and RF geometry remain untouched.
        if (overlay && side === 'B') curve.v1.y += terrain.width * 0.074
        return [{ ...edge, points: curve.getPoints(40) }]
      })
  }, [run, events, nodes, terrain, side, overlay])
  const second = side === 'B'
  return (
    <>
      {edges.map((e) => (
        <Line
          key={e.from + '/' + e.to}
          points={e.points}
          color={second ? '#ce8bff' : '#369eff'}
          lineWidth={e.delivered ? 3.5 : 1.8}
          dashed={second}
          dashSize={terrain.width * 0.018}
          gapSize={terrain.width * 0.009}
          transparent
          opacity={focus ? 0.26 : e.delivered ? 1 : 0.68}
          renderOrder={second ? 16 : 15}
          depthTest={false}
          depthWrite={false}
          toneMapped={false}
        />
      ))}
    </>
  )
}
