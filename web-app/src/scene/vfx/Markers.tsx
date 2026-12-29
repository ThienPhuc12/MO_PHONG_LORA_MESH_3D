import { useEffect, useMemo, useRef, useState } from 'react'
import { Line } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { RadioTower, Radio } from 'lucide-react'
import * as T from 'three'
import type { SimNode } from '../../engine/sim'
import {
  commitPosition,
  inspect,
  nameOf,
  relay,
  scene,
  selectNode,
  useArena,
  roleLabel,
} from '../../store/arena'
import { aerial, arc, neighbors } from '../space'
import { clock, useLive } from '../playback'
import { usePaneNodes } from '../comparison/SceneLayers'
import type { Side } from '../comparison/match'

function Smoke({ scale }: { scale: number }) {
  const cloud = useRef<T.InstancedMesh>(null!)
  const object = useMemo(() => new T.Object3D(), [])
  useFrame(() => {
    for (let i = 0; i < 12; i++) {
      const f = (clock.view / 2300 + i / 12) % 1
      object.position.set(f * 34 + Math.sin(i * 17) * 7, 10 + f * 114, Math.cos(i * 12) * 8)
      object.scale.setScalar(4 + Math.sin(f * Math.PI) * 12)
      object.updateMatrix()
      cloud.current.setMatrixAt(i, object.matrix)
    }
    cloud.current.instanceMatrix.needsUpdate = true
  })
  return (
    <instancedMesh scale={scale} ref={cloud} frustumCulled={false} args={[undefined, undefined, 12]}>
      <icosahedronGeometry args={[1, 1]} />
      <meshBasicMaterial color="#767f8b" transparent opacity={0.18} depthWrite={false} />
    </instancedMesh>
  )
}

export class LabelLayer {
  buttons = new Map<number, HTMLButtonElement>()
  compass: HTMLDivElement | null = null
  drag: { id: number; x: number; y: number; moved: boolean } | null = null
  start(id: number, x: number, y: number, button: number) {
    if (button === 2) selectNode(id, true)
    else if (button === 0) this.drag = { id, x, y, moved: false }
  }
}
export function Labels({ layer, side }: { layer: LabelLayer; side: Side }) {
  const { selected, panel, tool, protocol: primary, comparison } = useArena()
  const nodes = usePaneNodes(side)
  const protocol = side === 'B' && comparison ? comparison : primary
  return (
    <>
      {nodes.map((n) => {
        const Icon = relay(n) ? RadioTower : Radio
        const active = n.id === selected && (panel === 'node' || panel === 'radio' || tool === 'link')
        return (
          <button
            key={n.id}
            ref={(el) => {
              if (el) layer.buttons.set(n.id, el)
              else layer.buttons.delete(n.id)
            }}
            className={
              'marker' +
              (active ? ' chosen' : '') +
              (n.alive === false ? ' off' : relay(n) ? ' repeater' : '')
            }
            aria-label={
              (comparison ? side + ' · ' : '') + nameOf(n.id) + ' · ' + roleLabel(protocol, n.role!)
            }
            title={roleLabel(protocol, n.role!) + ' · Kéo để di chuyển'}
            onPointerDown={(e) => layer.start(n.id, e.clientX, e.clientY, e.button)}
            onContextMenu={(e) => {
              e.preventDefault()
              selectNode(n.id, true)
            }}
            onClick={(e) => {
              if (e.detail === 0) selectNode(n.id)
            }}
          >
            <Icon size={15} />
            <span>{nodes.length > 12 ? 'N' + n.id : nameOf(n.id)}</span>
          </button>
        )
      })}
    </>
  )
}
function Marker({ n }: { n: SimNode }) {
  const t = useArena((s) => s.terrain)
  const selected = useArena(
    (s) => s.selected === n.id && (s.panel === 'node' || s.panel === 'radio' || s.tool === 'link'),
  )
  const s = t.width / 2400,
    h = n.antennaHeightM,
    off = n.alive === false
  const color = off ? '#6d7983' : relay(n) ? '#ffb340' : '#36e6ff'
  const glow = new T.Color(color).multiplyScalar(off ? 1 : 2.3)
  return (
    <group position={[n.x, t.getElevation(n.x, n.z), n.z]} name={'node-' + n.id}>
      <group scale={s}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 1, 0]}>
          <ringGeometry args={[selected ? 38 : 24, selected ? 42 : 27, 48]} />
          <meshBasicMaterial
            color={glow}
            transparent
            opacity={0.9}
            depthTest={false}
            depthWrite={false}
            side={T.DoubleSide}
          />
        </mesh>
        <mesh position={[0, -3, 0]}>
          <cylinderGeometry args={[17, 20, 8, 16]} />
          <meshStandardMaterial color="#132737" />
        </mesh>
        <mesh position={[0, 1, 0]}>
          <cylinderGeometry args={[14, 14, 1, 16]} />
          <meshBasicMaterial color={glow} />
        </mesh>
      </group>
      <mesh position={[0, h / 2, 0]}>
        <cylinderGeometry args={[2 * s, 4 * s, h, 8]} />
        <meshBasicMaterial color={off ? '#555' : 'white'} />
      </mesh>
      <mesh position={[0, h, 0]} scale={s}>
        <sphereGeometry args={[8, 10, 8]} />
        <meshBasicMaterial color={glow} />
      </mesh>
      {off && <Smoke scale={s} />}
    </group>
  )
}

function Link({ a, b }: { a: SimNode; b: SimNode }) {
  const t = useArena((s) => s.terrain)
  const points = useMemo(() => arc(t, a, b).getPoints(48), [t, a, b])
  const [hover, setHover] = useState(false)
  const down = a.alive === false || b.alive === false
  return (
    <Line
      points={points}
      color={hover ? '#fff' : down ? '#687785' : '#8ceafc'}
      transparent
      opacity={hover ? 1 : 0.84}
      lineWidth={hover ? 2.8 : 1.6}
      dashed
      dashSize={t.width / 113}
      gapSize={t.width / 160}
      onPointerOver={(e) => {
        e.stopPropagation()
        setHover(true)
      }}
      onPointerOut={() => setHover(false)}
      onClick={(e) => {
        if (scene().tool !== 'select' || e.delta > 5) return
        e.stopPropagation()
        inspect(a.id, b.id)
      }}
    />
  )
}

export function Markers({ layer, side }: { layer: LabelLayer; side: Side }) {
  const { gl, camera, scene: world, raycaster, size } = useThree()
  const comparing = useArena((s) => !!s.comparison)
  const nodes = usePaneNodes(side),
    t = useArena((s) => s.terrain),
    tool = useArena((s) => s.tool)
  const links = useArena((s) => s.links)
  const tracing = useLive((s) => !!s.focus)
  const ghost = useRef<T.Group>(null!)
  const positions = useMemo(() => nodes.map((n) => ({ id: n.id, p: aerial(t, n) })), [nodes, t])
  const scratch = useMemo(() => new T.Vector3(), [])
  const lastView = useMemo(() => new T.Matrix4(), [])
  const currentView = useMemo(() => new T.Matrix4(), [])
  const dimensions = useMemo(() => new Map<number, { halfWidth: number; halfHeight: number }>(), [])
  useEffect(() => {
    lastView.elements[0] = NaN
    dimensions.clear()
  }, [lastView, dimensions, positions, size.width, size.height])
  useFrame(() => {
    currentView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    if (lastView.equals(currentView)) return
    if (layer.buttons.size === positions.length) lastView.copy(currentView)
    const placed: { x: number; y: number; halfWidth: number }[] = []
    const mobile = size.width < 550
    const top = comparing ? 36 : size.width <= 760 ? 126 : 80
    const row = window.innerWidth <= 760 || window.matchMedia('(pointer:coarse)').matches ? 46 : 32
    // Read label dimensions together, only after layout changes.
    for (const [id, el] of layer.buttons)
      if (!dimensions.has(id) && !el.hidden)
        dimensions.set(id, { halfWidth: el.offsetWidth / 2, halfHeight: el.offsetHeight / 2 })
    for (const { id, p } of positions) {
      const el = layer.buttons.get(id)
      if (!el) continue
      const projected = scratch.copy(p).project(camera)
      const x = Math.round(((1 + projected.x) * size.width) / 2)
      const y = Math.round(((1 - projected.y) * size.height) / 2)
      const { halfWidth, halfHeight } = dimensions.get(id) ?? { halfWidth: 45, halfHeight: row / 2 }
      const lift = halfHeight + (mobile ? 12 : 22)
      // Prefer a short stem. Search both above and below before displacing a label sideways.
      let px = x,
        py = y - lift
      search: for (let i = 0; i < 8; i++) {
        for (const dy of [-1, 1]) {
          const candidateY = y + dy * (lift + i * row)
          if (candidateY < top + halfHeight || candidateY > size.height - (comparing ? 4 : 88) - halfHeight)
            continue
          for (const dx of [0, -halfWidth, halfWidth, -2 * halfWidth, 2 * halfWidth]) {
            const candidateX = x + dx
            if (candidateX < halfWidth || candidateX > size.width - halfWidth) continue
            if (
              placed.some(
                (q) =>
                  Math.abs(candidateX - q.x) < q.halfWidth + halfWidth + 3 &&
                  Math.abs(candidateY - q.y) < row,
              )
            )
              continue
            px = candidateX
            py = candidateY
            break search
          }
        }
      }
      placed.push({ x: px, y: py, halfWidth })
      const transform = 'translate3d(' + px + 'px,' + py + 'px,0) translate(-50%,-50%)'
      if (el.style.transform !== transform) {
        el.style.transform = transform
        const down = py < y,
          sy = y - py + (down ? -halfHeight : halfHeight)
        el.style.setProperty('--stem', Math.hypot(x - px, sy) + 'px')
        el.style.setProperty('--origin', down ? '100%' : '0%')
        el.style.setProperty('--angle', Math.atan2(px - x, sy) + 'rad')
      }
      const hidden = projected.z > 1 || projected.z < -1
      if (el.hidden !== hidden) el.hidden = hidden
    }
    if (layer.compass)
      layer.compass.style.transform =
        'rotate(' + Math.atan2(camera.matrixWorld.elements[8]!, camera.matrixWorld.elements[10]!) + 'rad)'
  })
  useEffect(() => {
    const canvas = gl.domElement
    const pointer = new T.Vector2(),
      ray = new T.Raycaster(),
      pos = new T.Vector3()
    Object.assign(raycaster.params, { Line2: { threshold: 8 } })
    const hit = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      pointer.set(
        (2 * (e.clientX - rect.left)) / rect.width - 1,
        1 - (2 * (e.clientY - rect.top)) / rect.height,
      )
      if (Math.abs(pointer.x) > 1 || Math.abs(pointer.y) > 1) return
      ray.setFromCamera(pointer, camera)
      const surfaces = ['ground', 'roof'].map((name) => world.getObjectByName(name)).filter((v) => !!v)
      const point = ray.intersectObjects(surfaces, false)[0]?.point
      if (!point) return
      point.x = T.MathUtils.clamp(point.x, -t.width * 0.49999, t.width * 0.49999)
      point.z = T.MathUtils.clamp(point.z, -t.depth * 0.49999, t.depth * 0.49999)
      point.y = t.getElevation(point.x, point.z)
      return point
    }
    let placing = false
    const down = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      const s = scene()
      for (const n of s.nodes) {
        pos.set(n.x, t.getElevation(n.x, n.z) + n.antennaHeightM, n.z).project(camera)
        const dx = ((pos.x + 1) * rect.width) / 2 + rect.left - e.clientX
        const dy = ((1 - pos.y) * rect.height) / 2 + rect.top - e.clientY
        if (pos.z > 1 || pos.z < -1) continue
        if (Math.hypot(dx, dy) < 15) {
          e.stopImmediatePropagation()
          layer.start(n.id, e.clientX, e.clientY, e.button)
          return
        }
      }
      if ((s.tool === 'client' || s.tool === 'relay') && e.button === 0) {
        e.stopImmediatePropagation()
        placing = true
      }
    }
    const move = (e: PointerEvent) => {
      const d = layer.drag
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) d.moved = true
      const mode = scene().tool
      if (!d?.moved && mode !== 'client' && mode !== 'relay') return
      const point = hit(e)
      ghost.current.visible = !!point
      if (point) ghost.current.position.copy(point)
    }
    const up = (e: PointerEvent) => {
      const d = layer.drag
      if (d?.moved || placing) {
        const p = hit(e)
        if (p) commitPosition(p.x, p.z, d?.id)
      } else if (d) selectNode(d.id)
      layer.drag = null
      placing = false
      ghost.current.visible = false
    }
    const cancel = () => {
      layer.drag = null
      placing = false
      ghost.current.visible = false
    }
    canvas.addEventListener('pointerdown', down, true)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    return () => {
      canvas.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      layer.drag = null
    }
  }, [camera, gl, world, t, raycaster, layer])
  useEffect(() => {
    ghost.current.visible = false
  }, [tool])
  const pairs = useMemo(() => neighbors(nodes), [nodes])
  return (
    <>
      {nodes.map((n) => (
        <Marker key={n.id} n={n} />
      ))}
      {links && !tracing && pairs.map(([a, b]) => <Link key={a.id + '-' + b.id} a={a} b={b} />)}
      <group ref={ghost} visible={false} scale={t.width / 2400}>
        <mesh position={[0, 15, 0]}>
          <cylinderGeometry args={[8, 17, 30, 12]} />
          <meshBasicMaterial color={tool === 'relay' ? '#ffb340' : '#73fffa'} transparent opacity={0.75} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 2, 0]}>
          <ringGeometry args={[34, 41, 40]} />
          <meshBasicMaterial color="white" depthTest={false} transparent />
        </mesh>
      </group>
    </>
  )
}
