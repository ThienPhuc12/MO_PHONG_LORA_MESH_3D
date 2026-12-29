import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { Line } from '@react-three/drei'
import * as T from 'three'
import { mulberry32 } from '../../engine/sim/random'
import { useArena } from '../../store/arena'
import { clock, useLive, type VisualEvent } from '../playback'
import type { Terrain } from '../terrain/model'

const rainVertex = `
attribute vec3 origin;
uniform float uTime, wind;
void main() {
  float speed = .88 + .36 * origin.x;
  vec3 p = origin;
  p.y = fract(origin.y-uTime*speed);
  p.x = fract(p.x+(origin.y-p.y)*wind);
  p = (p-vec3(.5,0.,.5))*vec3(1.65,.51,1.65);
  p += vec3(position.x*.00068-position.y*wind*.045,position.y*.014,0.);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
}`
const fogVertex = `
varying vec3 v;
void main() {
  v=position;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`
const fragment = `
varying vec3 v;
uniform float intensity,uTime;
float rnd(vec3 p) { p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z); }
float fog(vec3 p) {
  vec3 a=floor(p), d=fract(p); d=d*d*(3.-2.*d);
  return mix(mix(mix(rnd(a),rnd(a+vec3(1,0,0)),d.x),mix(rnd(a+vec3(0,1,0)),rnd(a+vec3(1,1,0)),d.x),d.y),
    mix(mix(rnd(a+vec3(0,0,1)),rnd(a+vec3(1,0,1)),d.x),mix(rnd(a+vec3(0,1,1)),rnd(a+vec3(1,1,1)),d.x),d.y), d.z);
}
void main(){
  vec3 p=v*vec3(7.,14.,7.)-vec3(uTime*.19,0.,uTime*.06);
  float mask=1.-smoothstep(.32,.79,length(v.xz));
  float d=fog(p)*.75+.25*fog(p*2.);
  gl_FragColor=vec4(.38,.48,.59,mask*intensity*smoothstep(.16,.9,d)*.136);
}`

function mistLayers() {
  const g = new T.BufferGeometry(),
    points: number[] = []
  for (let i = 0; i < 9; i++) {
    const y = 0.009 + i * 0.023
    points.push(-0.8, y, -0.8, -0.8, y, 0.8, 0.8, y, -0.8, 0.8, y, -0.8, -0.8, y, 0.8, 0.8, y, 0.8)
  }
  g.setAttribute('position', new T.Float32BufferAttribute(points, 3))
  return g
}
function drops() {
  const g = new T.InstancedBufferGeometry()
  const base = new T.PlaneGeometry(1, 1)
  g.setIndex(base.index)
  g.setAttribute('position', base.getAttribute('position'))
  const rand = mulberry32(43)
  g.setAttribute(
    'origin',
    new T.InstancedBufferAttribute(
      Float32Array.from({ length: 27000 }, () => rand()),
      3,
    ),
  )
  g.instanceCount = 9000
  return g
}

function Lightning({ event, t }: { event: VisualEvent; t: Terrain }) {
  const ref = useRef<T.Group>(null!),
    flash = useRef<T.PointLight>(null!)
  const { bolt, branch } = useMemo(() => {
    const rand = mulberry32(Math.floor(event.atMs * 1000) ^ 987)
    const x = (rand() - 0.5) * t.width * 0.72,
      z = (rand() - 0.5) * t.depth * 0.76,
      y = t.getElevation(x, z)
    const bolt = Array.from(
      { length: 23 },
      (_, i) =>
        new T.Vector3(
          x + (i ? rand() - 0.5 : 0) * t.width * 0.036 + i * 4,
          y + i * t.width * 0.022,
          z + (i ? rand() - 0.5 : 0) * t.width * 0.03,
        ),
    )
    const branch = Array.from({ length: 9 }, (_, i) =>
      bolt[13]!
        .clone()
        .add(new T.Vector3(i * t.width * 0.012, (i ? -i + rand() : 0) * t.width * 0.013, i * 4)),
    )
    return { bolt, branch }
  }, [event, t])
  useFrame(() => {
    const progress = (clock.sim - event.atMs) / event.durationMs!
    ref.current.visible = progress >= 0 && progress < 1
    flash.current.intensity = ref.current.visible ? t.width ** 2 * 1.35 * (1 - progress) : 0
  })
  return (
    <group ref={ref}>
      <Line points={bolt} color={new T.Color(4, 6, 9)} lineWidth={3.1} toneMapped={false} />
      <Line points={branch} color={new T.Color(2, 3, 6)} lineWidth={1.6} toneMapped={false} />
      <pointLight ref={flash} position={bolt[4]} color="#c8dcff" distance={t.width} />
    </group>
  )
}

const clear = new T.Color('#0d1826'),
  storm = new T.Color('#040911'),
  flashColor = new T.Color('#859cc1')
export function Atmosphere({ t }: { t: Terrain }) {
  const weather = useArena((s) => s.weather)
  const strikes = useLive((s) => s.strikes)
  const [motion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)'))
  const [reduced, setReduced] = useState(motion.matches)
  useEffect(() => {
    const update = () => setReduced(motion.matches)
    motion.addEventListener('change', update)
    return () => motion.removeEventListener('change', update)
  }, [motion])
  const event = reduced ? undefined : strikes.at(-1)
  const rainMaterial = useRef<T.ShaderMaterial>(null!),
    fogMaterial = useRef<T.ShaderMaterial>(null!)
  const sun = useRef<T.DirectionalLight>(null!),
    sky = useRef<T.HemisphereLight>(null!)
  const background = useRef<T.Color>(null!),
    fog = useRef<T.FogExp2>(null!)
  const rain = useMemo(drops, []),
    mist = useMemo(mistLayers, [])
  useEffect(
    () => () => {
      rain.dispose()
      mist.dispose()
    },
    [rain, mist],
  )
  const group = useRef<T.Group>(null!)
  const u = useMemo(() => ({ uTime: { value: 0 }, wind: { value: 0 }, intensity: { value: 0 } }), [])
  useFrame((_, dt) => {
    const strength = (u.intensity.value = T.MathUtils.damp(
      u.intensity.value,
      weather === 'Storm' ? 1 : weather === 'Rain' ? 0.58 : 0,
      2.7,
      dt,
    ))
    group.current.visible = strength > 0.003
    rainMaterial.current.uniforms.wind!.value = 0.058 + strength * 0.19
    rainMaterial.current.uniforms.uTime!.value = reduced ? 0 : clock.view * 0.001
    fogMaterial.current.uniforms.uTime!.value = reduced ? 0 : clock.view * 0.001
    fogMaterial.current.uniforms.intensity!.value = strength
    rain.instanceCount = Math.ceil(strength * (reduced ? 700 : 9000))
    const flash = event ? Math.max(0, 1 - (clock.sim - event.atMs) / event.durationMs!) : 0
    background.current
      .copy(clear)
      .lerp(storm, strength)
      .lerp(flashColor, flash * 0.68)
    fog.current.density = (0.012 + 0.22 * strength) / t.width
    sun.current.intensity = 2.16 - 1.8 * strength
    sky.current.intensity = 1.76 - 0.88 * strength + flash * 1.6
  })
  return (
    <>
      <color attach="background" ref={background} args={['#0d1826']} />
      <fogExp2 attach="fog" ref={fog} args={['#718aa3', 0]} />
      <hemisphereLight ref={sky} color="#e1f4ff" groundColor="#787382" />
      <directionalLight ref={sun} color="#fff2cf" position={[-1450, 1760, 740]} />
      <group scale={t.width} ref={group}>
        <mesh geometry={mist} frustumCulled={false} renderOrder={2}>
          <shaderMaterial
            ref={fogMaterial}
            uniforms={u}
            vertexShader={fogVertex}
            fragmentShader={fragment}
            transparent
            depthWrite={false}
            side={T.DoubleSide}
            forceSinglePass
          />
        </mesh>
        <mesh geometry={rain} frustumCulled={false} renderOrder={3}>
          <shaderMaterial
            ref={rainMaterial}
            uniforms={u}
            vertexShader={rainVertex}
            transparent
            depthWrite={false}
            side={T.DoubleSide}
            forceSinglePass
            fragmentShader="void main(){gl_FragColor=vec4(.45,.68,.92,.35);}"
          />
        </mesh>
      </group>
      {!reduced && strikes.map((e) => <Lightning key={e.index} t={t} event={e} />)}
    </>
  )
}
