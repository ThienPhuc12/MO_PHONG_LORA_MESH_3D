import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { Bloom, EffectComposer } from '@react-three/postprocessing'
import type { OrbitControls as Orbit } from 'three-stdlib'
import * as T from 'three'
import { useArena } from '../store/arena'
import { LabelLayer, Labels, Markers } from './vfx/Markers'
import { Navigation } from 'lucide-react'
import { framing } from './terrain/framing'
import { Packets } from './vfx/Packets'
import { Relief } from './terrain/Relief'
import { Atmosphere } from './weather/Atmosphere'
import { useLive } from './playback'
import { OrbitSync } from './comparison/cameras'
import { RouteLayer } from './comparison/SceneLayers'
import type { Side } from './comparison/match'

type Pane = { side: Side; sync?: OrbitSync }
function Camera({ side, sync }: Pane) {
  const controls = useRef<Orbit>(null!)
  const { camera, size } = useThree()
  const t = useArena((s) => s.terrain)
  const action = useArena((s) => s.camera)
  const inspector = useArena((s) => s.panel === 'node' || s.panel === 'radio')
  const drawer = useArena((s) => s.drawer)
  const comparison = useArena((s) => !!s.comparison)
  const previous = useRef(action)
  const interactive = useRef(false)
  const unit = Math.max(t.width, t.depth, t.peak)
  useLayoutEffect(() => {
    interactive.current = false
    return sync?.attach(side, controls.current)
  }, [sync, side])
  useLayoutEffect(() => {
    const ctl = controls.current
    // Fit the unobstructed region while retaining a full-bleed, raycastable canvas.
    const mobile = size.width <= 760,
      tablet = size.width <= 950
    const left =
      comparison || mobile || (tablet && inspector)
        ? 0
        : drawer === 'closed'
          ? tablet
            ? 0
            : 48
          : drawer === 'log' || comparison
            ? 292
            : 214
    const right = comparison || mobile ? 0 : inspector ? 284 : tablet ? 0 : 48
    const top = comparison ? 32 : mobile ? 136 : 68
    const bottom = comparison
      ? 4
      : mobile && size.height > 660
        ? 88 + size.height * (inspector ? 0.51 : drawer !== 'closed' ? 0.45 : 0)
        : 84
    const width = Math.max(1, size.width - left - right),
      height = Math.max(120, size.height - top - bottom)
    if (camera instanceof T.PerspectiveCamera)
      camera.setViewOffset(width, height, -left, -top, size.width, size.height)
    if (previous.current === action && (interactive.current || sync?.manual)) return
    const op = previous.current === action ? 'reset' : action.op
    previous.current = action
    if (op === 'in' || op === 'out') {
      interactive.current = true
      const delta = camera.position.clone().sub(ctl.target)
      camera.position
        .copy(ctl.target)
        .add(
          delta.setLength(
            T.MathUtils.clamp(delta.length() * (op === 'in' ? 0.78 : 1.28), unit * 0.16, unit * 5),
          ),
        )
    } else {
      interactive.current = op === 'top'
      if (sync) sync.manual = op === 'top'
      const { position, target } = framing(t, width / height, op === 'top')
      ctl.target.copy(target)
      camera.position.copy(position)
      camera.near = unit * 0.002
      camera.far = unit * 16
      camera.updateProjectionMatrix()
    }
    ctl.update()
  }, [camera, action, t, size.width, size.height, unit, inspector, drawer, comparison, sync])
  return (
    <OrbitControls
      makeDefault
      ref={controls}
      onStart={() => {
        interactive.current = true
        if (sync) {
          sync.driver = side
          sync.manual = true
        }
      }}
      onChange={() => sync?.move(side)}
      onEnd={() => {
        if (sync) sync.driver = undefined
      }}
      minDistance={unit * 0.16}
      maxDistance={unit * 6}
      minPolarAngle={0.01}
      maxPolarAngle={1.4}
      enableDamping={!sync}
      dampingFactor={0.14}
    />
  )
}

function Performance() {
  const { setDpr } = useThree()
  const sample = useRef({ frames: 0, time: 0, ratio: Math.min(1.5, devicePixelRatio) })
  useFrame((_, dt) => {
    const m = sample.current
    m.time += dt
    m.frames++
    if (m.time >= 1.2) {
      const fps = Math.round(m.frames / m.time)
      useLive.setState({ fps })
      const next =
        fps < 46
          ? Math.max(0.72, m.ratio - 0.2)
          : fps >= 59
            ? Math.min(devicePixelRatio, 1.5, m.ratio + 0.08)
            : m.ratio
      if (next !== m.ratio) setDpr((m.ratio = next))
      m.frames = m.time = 0
    }
  })
  return null
}
// Only the optional QA build includes a live counter. Never retain an unmounted renderer.
const contexts = { created: 0, lost: 0 }
function ScenePane({ side, sync }: Pane) {
  const meter = useRef<HTMLOutputElement>(null)
  const t = useArena((s) => s.terrain)
  const comparison = useArena((s) => s.comparison)
  const overlay = !!comparison && !sync
  const primary = useArena((s) => s.protocol)
  const label = side === 'A' ? primary : comparison
  const [layer] = useState(() => new LabelLayer())
  const [gpu] = useState(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return !!gl
  })
  if (!gpu)
    return (
      <p className="loading" role="alert">
        Hãy bật WebGL 2 để sử dụng bản đồ 3D.
      </p>
    )
  return (
    <div className={'scene-pane pane-' + side} aria-label={comparison ? side + ' · ' + label : 'Bản đồ 3D'}>
      <Canvas
        onCreated={
          import.meta.env.MODE === 'qa'
            ? ({ gl }) => {
                contexts.created++
                gl.domElement.addEventListener(
                  'webglcontextlost',
                  () => {
                    contexts.lost++
                  },
                  { once: true },
                )
              }
            : undefined
        }
        dpr={[1, 1.5]}
        camera={{ manual: true, fov: 32, position: [1200, 2050, 3200], far: 40000, near: 4 }}
        gl={{ antialias: false, powerPreference: 'high-performance', toneMapping: T.NoToneMapping }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <Camera side={side} sync={sync} />
        <Atmosphere t={t} />
        <Relief t={t} />
        <Markers layer={layer} side={side} />
        <Packets t={t} side={side} overlay={overlay} />
        {comparison && <RouteLayer side={side} overlay={overlay} />}
        {overlay && (
          <>
            <Packets t={t} side="B" overlay />
            <RouteLayer side="B" overlay />
          </>
        )}
        <Performance />
        {import.meta.env.MODE === 'qa' && <RendererInfo meter={meter} />}
        <EffectComposer multisampling={0} enableNormalPass={false}>
          <Bloom
            luminanceThreshold={1.05}
            luminanceSmoothing={0.15}
            mipmapBlur
            intensity={0.65}
            radius={0.48}
            levels={5}
          />
        </EffectComposer>
      </Canvas>
      {import.meta.env.MODE === 'qa' && (
        <output
          ref={meter}
          style={{
            position: 'absolute',
            bottom: 4,
            left: '50%',
            transform: 'translateX(-50%)',
            color: 'white',
            background: '#111',
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
          }}
        />
      )}
      <Labels layer={layer} side={side} />
      {comparison && (
        <div className="pane-title">
          <span className={'side-' + side}>
            {side} · {label === 'LoRaP2P' ? 'LoRa P2P' : label}
          </span>
          {overlay && (
            <span className="side-B">B · {comparison === 'LoRaP2P' ? 'LoRa P2P' : comparison}</span>
          )}
        </div>
      )}
      <div
        className="compass"
        ref={(el) => {
          layer.compass = el
        }}
        aria-hidden="true"
      >
        <Navigation size={17} />
        <span>N</span>
      </div>
    </div>
  )
}
function RendererInfo({ meter }: { meter: React.RefObject<HTMLOutputElement | null> }) {
  const next = useRef(0)
  useFrame(({ gl, clock }) => {
    if (!meter.current || clock.elapsedTime < next.current) return
    next.current = clock.elapsedTime + 0.5
    const { memory, programs } = gl.info
    meter.current.value = `GPU · G ${memory.geometries} · T ${memory.textures} · P ${programs?.length} · GL ${contexts.created}/${contexts.lost}`
  })
  return null
}

export default function ArenaScene() {
  const split = useArena((s) => !!s.comparison && s.view === 'split')
  const sync = useMemo(() => (split ? new OrbitSync() : undefined), [split])
  // Keep renderer A mounted. Only B owns an additional context in split mode.
  return (
    <div className={split ? 'split-screen' : 'single-screen'}>
      <ScenePane side="A" sync={sync} />
      {sync && <ScenePane side="B" sync={sync} />}
    </div>
  )
}
