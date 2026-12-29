import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { Html, Line } from '@react-three/drei'
import * as T from 'three'
import type { SimNode } from '../../engine/sim'
import { useArena } from '../../store/arena'
import type { Terrain } from '../terrain/model'
import { aerial, arc } from '../space'
import { clock, useLive, type VisualEvent } from '../playback'
import { describeEvent, targetOf } from './events'
import { observedPath } from './trace'
import type { Side } from '../comparison/match'

// Sample in world metres. The RF solver still evaluates the full terrain profile.
const vertex = `
uniform sampler2D heights;
uniform vec2 extent;
uniform vec3 origin;
uniform float radius;
varying float visibility;
varying float facing;
varying float altitude;
float sampleHeight(vec2 p) {
  vec2 uv=p/extent+.5;
  return texture2D(heights,(uv*511.+.5)/512.).r;
}
void main(){
  vec3 dest=origin+position*radius;
  float shade=1.;
  for(int i=1;i<=48;i++){
    float f=float(i)/48.;
    vec3 p=mix(origin,dest,f);
    float h=sampleHeight(p.xz);
    shade=min(shade,smoothstep(-2.,5.,p.y-h));
  }
  visibility=shade;
  altitude=position.y;
  facing=abs(dot(normalize(cameraPosition-dest),position));
  gl_Position=projectionMatrix*viewMatrix*vec4(dest,1.);
}`
const fragment = `
uniform vec3 tint;
uniform float alpha,frequency,radius;
varying float visibility;
varying float facing;
varying float altitude;
void main(){
  float loss=32.44+20.*log(frequency*max(radius,.1)/1000.)/log(10.);
  float fade=clamp(1.-(loss-55.)/85.,.12,1.);
  float rim=pow(1.-facing,3.)+.75*exp(-abs(altitude)*44.);
  gl_FragColor=vec4(tint*(1.+rim),alpha*visibility*fade*(.25+rim*.9));
}`
function shadowTexture(t: Terrain) {
  const data = new Float32Array(512 * 512)
  for (let i = 0; i < data.length; i++) {
    const x = t.width * ((i % 512) / 511 - 0.5),
      z = t.depth * (Math.floor(i / 512) / 511 - 0.5)
    data[i] = t.getElevation(x * 0.999999, z * 0.999999)
  }
  const tex = new T.DataTexture(data, 512, 512, T.RedFormat, T.FloatType)
  tex.needsUpdate = true
  return tex
}
function colorOf(e: VisualEvent) {
  return e.kind === 'PATH'
    ? new T.Color(0.03, 2, 1.21)
    : e.kind === 'ROUTE_TABLE'
      ? new T.Color(1, 0.21, 2.8)
      : e.mode === 'FLOOD'
        ? new T.Color(2.2, 0.46, 0.025)
        : new T.Color(0.14, 0.83, 3.9)
}
function progress(e: VisualEvent) {
  return Math.min(1, Math.max(0, (clock.sim - e.atMs) / e.durationMs!))
}
function Wave({
  event,
  t,
  node,
  tex,
  overlay,
}: {
  event: VisualEvent
  t: Terrain
  node: SimNode
  tex: T.Texture
  overlay: boolean
}) {
  const material = useRef<T.ShaderMaterial>(null!)
  const frequency = useArena((s) => s.radio.frequencyMHz)
  const uniforms = useMemo(
    () => ({
      heights: { value: tex },
      extent: { value: new T.Vector2(t.width, t.depth) },
      origin: { value: aerial(t, node) },
      frequency: { value: event.frequencyMHz ?? frequency },
      radius: { value: 1 },
      tint: {
        value: overlay
          ? event.side === 'B'
            ? new T.Color(1.8, 0.22, 3)
            : new T.Color(0.08, 0.65, 3)
          : colorOf(event),
      },
      alpha: { value: 1 },
    }),
    [tex, t, node, frequency, event, overlay],
  )
  useFrame(() => {
    const f = progress(event)
    const live = material.current.uniforms
    live.radius!.value = Math.max(1, Math.hypot(t.width, t.depth) * f * 0.74)
    live.alpha!.value = (1 - 0.5 * f) * (f < 1 ? 1 : Math.max(0, 1 - (clock.view - event.born) / 160))
  })
  return (
    <mesh frustumCulled={false} renderOrder={4}>
      <sphereGeometry args={[1, 88, 48]} />
      <shaderMaterial
        ref={material}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        side={T.DoubleSide}
        forceSinglePass
        vertexShader={vertex}
        fragmentShader={fragment}
        blending={T.AdditiveBlending}
      />
    </mesh>
  )
}
function Beam({
  event,
  t,
  node,
  to,
  overlay,
}: {
  event: VisualEvent
  t: Terrain
  node: SimNode
  to: SimNode
  overlay: boolean
}) {
  const moving = useRef<T.Group>(null!)
  const second = overlay && event.side === 'B'
  const curve = useMemo(() => {
    const c = arc(t, node, to)
    if (second) c.v1.y += t.width * 0.074
    return c
  }, [node, to, t, second])
  const points = useMemo(() => curve.getPoints(40), [curve])
  useFrame(() => curve.getPoint(progress(event), moving.current.position))
  const color = overlay ? (second ? new T.Color(1.8, 0.22, 3) : new T.Color(0.08, 0.65, 3)) : colorOf(event)
  return (
    <>
      <Line
        points={points}
        lineWidth={8}
        color={color}
        dashed={second}
        dashSize={t.width * 0.018}
        gapSize={t.width * 0.009}
        transparent
        opacity={0.23}
        depthWrite={false}
      />
      <Line
        points={points}
        lineWidth={2.6}
        color={color}
        dashed={second}
        dashSize={t.width * 0.018}
        gapSize={t.width * 0.009}
        toneMapped={false}
      />
      <group ref={moving}>
        <mesh>
          <sphereGeometry args={[t.width * 0.006, 10, 8]} />
          <meshBasicMaterial color={color} toneMapped={false} />
        </mesh>
        <Html center zIndexRange={[18, 16]} style={{ pointerEvents: 'none' }}>
          <div className={'hop' + (event.kind === 'PATH' ? ' path' : '')}>
            {overlay ? event.side + ' · ' : ''}
            {event.kind === 'PATH' ? 'PATH · ' : ''}Hop {event.hop}
          </div>
        </Html>
      </group>
    </>
  )
}

function Badge({ event, t, node }: { event: VisualEvent; t: Terrain; node: SimNode }) {
  const sf = useArena((s) => s.radio.sf)
  const ref = useRef<T.Group>(null!)
  const blink = useRef<T.MeshBasicMaterial>(null!)
  const success = event.type === 'DELIVERED'
  const p = aerial(t, node)
  useFrame(() => {
    const f = (clock.view - event.born) / 1550
    ref.current.position.y = t.width * (0.007 + f * 0.054)
    blink.current.opacity = Math.max(0, 1 - f * 1.9) * (0.5 + 0.42 * Math.cos(25 * f))
  })
  return (
    <group position={p}>
      <mesh scale={t.width * 0.015}>
        <sphereGeometry args={[1, 12, 10]} />
        <meshBasicMaterial
          ref={blink}
          color={success ? new T.Color(0.06, 2, 0.5) : new T.Color(3, 0.01, 0.01)}
          transparent
          opacity={0.7}
          depthTest={false}
          depthWrite={false}
        />
      </mesh>
      <group ref={ref}>
        <Html center zIndexRange={[19, 17]} style={{ pointerEvents: 'none' }}>
          <div className={'badge' + (success ? ' success' : '')}>
            {success ? 'Đã nhận' : describeEvent(event, event.sf ?? sf)}
          </div>
        </Html>
      </group>
    </group>
  )
}
const isBadge = (e: VisualEvent) =>
  (!e.overheard && e.type.startsWith('RX_DROP_')) ||
  ['RETRY', 'QUEUE_DROP', 'WARNING', 'DELIVERED'].includes(e.type)
const active = (e: VisualEvent) =>
  e.type === 'TX_START'
    ? progress(e) < 1 || clock.view - e.born < 160
    : isBadge(e) && clock.view - e.born < 1550
function Trace({ t, event, nodes }: { t: Terrain; event: VisualEvent; nodes: SimNode[] }) {
  const path = useMemo(
    () =>
      observedPath(event)
        .map((id) => nodes.find((n) => n.id === id))
        .filter((n): n is SimNode => !!n),
    [event, nodes],
  )
  return (
    <>
      {path.map((node, i) => {
        const next = path[i + 1]
        const points = next ? arc(t, node, next).getPoints(48) : null
        const tint = event.type.startsWith('RX_DROP') && i === path.length - 1 ? '#ff5665' : '#ffe073'
        return (
          <group key={i}>
            {points && (
              <>
                <Line
                  points={points}
                  color="#ffad33"
                  lineWidth={11}
                  transparent
                  opacity={0.35}
                  depthTest={false}
                  depthWrite={false}
                  renderOrder={20}
                />
                <Line
                  points={points}
                  color={tint}
                  lineWidth={3}
                  transparent
                  depthTest={false}
                  depthWrite={false}
                  renderOrder={21}
                />
              </>
            )}
            <mesh position={aerial(t, node)} rotation={[-Math.PI / 2, 0, 0]} renderOrder={22}>
              <ringGeometry args={[t.width * 0.019, t.width * 0.024, 48]} />
              <meshBasicMaterial
                color={tint}
                transparent
                side={T.DoubleSide}
                depthTest={false}
                depthWrite={false}
              />
            </mesh>
          </group>
        )
      })}
    </>
  )
}
export function Packets({ t, side, overlay }: { t: Terrain; side: Side; overlay: boolean }) {
  const tex = useMemo(() => shadowTexture(t), [t])
  useEffect(() => () => tex.dispose(), [tex])
  const nodes = useArena((s) => s.nodes)
  const events = useLive((s) => (side === 'A' ? s.events : s.eventsB))
  const focus = useLive((s) => (side === 'A' ? s.focus : undefined))
  const [visible, setVisible] = useState<VisualEvent[]>([])
  useEffect(() => {
    const badges = new Set<number>()
    const aborted = new Set<string>()
    setVisible(
      events
        .slice()
        .reverse()
        .filter((e) => {
          const key = e.nodeId + '/' + e.messageId
          if (e.type === 'TX_ABORT') aborted.add(key)
          if (!active(e)) return false
          if (e.type === 'TX_START') return !aborted.has(key)
          if (badges.has(e.nodeId!)) return false
          badges.add(e.nodeId!)
          return true
        })
        .slice(0, 38),
    )
  }, [events])
  useFrame(() => {
    if (visible.some((e) => !active(e))) setVisible((list) => list.filter(active))
  })
  return (
    <>
      {focus && <Trace event={focus} t={t} nodes={nodes} />}
      {visible.map((event) => {
        const node = nodes.find((n) => n.id === event.nodeId)
        if (!node) return null
        const props = { event, t, node }
        if (isBadge(event)) return overlay ? null : <Badge key={event.index} {...props} />
        if (event.mode === 'FLOOD') return <Wave key={event.index} {...props} tex={tex} overlay={overlay} />
        const id = targetOf(event, nodes)
        const to = nodes.find((n) => n.id === id && n.alive !== false)
        return to ? <Beam key={event.index} {...props} to={to} overlay={overlay} /> : null
      })}
    </>
  )
}
