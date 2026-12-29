import { useEffect, useLayoutEffect, useMemo, useRef, type ComponentRef } from 'react'
import { Grid, MeshReflectorMaterial, useCubeCamera } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { mulberry32 } from '../../engine/sim/random'
import { edgeGeometry, groundGeometry } from './geometry'
import type { Terrain } from './model'

function pine() {
  const parts = [
    [9, 21, 10],
    [7.4, 18, 17],
    [5.5, 16, 23],
  ].map(([r, h, y]) => new T.ConeGeometry(r, h, 6).translate(0, y!, 0))
  const g = mergeGeometries(parts)
  parts.forEach((p) => p.dispose())
  return g
}
function Forest({ t }: { t: Terrain }) {
  const pines = useRef<T.InstancedMesh>(null!)
  const tree = useMemo(pine, [])
  useEffect(() => () => tree.dispose(), [tree])
  useLayoutEffect(() => {
    const random = mulberry32(435)
    const m = new T.Object3D(),
      c = new T.Color()
    let count = 0
    for (let i = 0; i < 11000; i++) {
      const x = (random() - 0.5) * (t.width - 20),
        z = (random() - 0.5) * (t.depth - 20)
      const f = t.getFoliageFactor(x, z)
      if (random() > f * 0.93) continue
      m.position.set(x, t.getElevation(x, z) - 3, z)
      m.scale.setScalar(0.55 + random() * 0.84)
      m.rotation.y = random() * 6
      m.updateMatrix()
      pines.current.setMatrixAt(count, m.matrix)
      pines.current.setColorAt(
        count++,
        c.setHSL(0.31 + random() * 0.12, 0.37 + random() * 0.22, 0.055 + random() * 0.105),
      )
    }
    pines.current.count = count
    pines.current.instanceMatrix.needsUpdate = true
    if (pines.current.instanceColor) pines.current.instanceColor.needsUpdate = true
    pines.current.computeBoundingSphere()
  }, [t])
  return (
    <instancedMesh ref={pines} args={[tree, undefined, 11000]}>
      <meshLambertMaterial flatShading />
    </instancedMesh>
  )
}

function Blocks({ t }: { t: Terrain }) {
  const ref = useRef<T.InstancedMesh>(null!)
  const { fbo, camera, update } = useCubeCamera({ resolution: 256, far: 3500 })
  const glass = useRef<T.MeshStandardMaterial>(null!)
  const reflection = useRef<T.WebGLRenderTarget | null>(null)
  useLayoutEffect(
    () => () => {
      reflection.current?.dispose()
      reflection.current = null
    },
    [t, fbo],
  )
  useFrame(({ gl }) => {
    if (reflection.current) return
    // Capture the neighbouring façades once with a matte material to avoid feedback.
    const mesh = ref.current
    const matte = new T.MeshLambertMaterial()
    // Own the filtered target. The renderer's dynamic cube-map cache has no
    // disposal hook for this one-shot render-target texture.
    const filter = new T.PMREMGenerator(gl)
    mesh.material = matte
    camera.position.set(0, 52, 0)
    try {
      update()
      reflection.current = filter.fromCubemap(fbo.texture)
      glass.current.envMap = reflection.current.texture
      glass.current.needsUpdate = true
    } finally {
      mesh.material = glass.current
      filter.dispose()
      matte.dispose()
    }
  })
  const blocks = t.source.buildings
  useLayoutEffect(() => {
    const tmp = new T.Object3D()
    blocks.forEach((b, i) => {
      tmp.position.set(b.x, b.height / 2, b.z)
      tmp.scale.set(b.width, b.height, b.depth)
      tmp.updateMatrix()
      ref.current.setMatrixAt(i, tmp.matrix)
      ref.current.setColorAt(i, new T.Color(['#9ab6c2', '#58889d', '#a9c2c9', '#547285', '#7a929f'][i % 5]!))
    })
    ref.current.instanceMatrix.needsUpdate = true
    ref.current.instanceColor!.needsUpdate = true
    ref.current.computeBoundingSphere()
  }, [blocks])
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, blocks.length]} name="roof">
      <boxGeometry />
      <meshStandardMaterial
        metalness={0.38}
        roughness={0.15}
        ref={glass}
        envMapIntensity={2.4}
        onBeforeCompile={(shader) => {
          shader.vertexShader =
            'varying vec3 vFacade;\n' +
            shader.vertexShader.replace(
              '#include <worldpos_vertex>',
              '#include <worldpos_vertex>\n vFacade=(instanceMatrix*vec4(position,1.)).xyz;',
            )
          shader.fragmentShader =
            'varying vec3 vFacade;\n' +
            shader.fragmentShader.replace(
              '#include <color_fragment>',
              `
          #include <color_fragment>
          if(abs(vNormal.y)<0.999 && abs(dot(normalize(vNormal), mat3(viewMatrix)*vec3(0.,1.,0.)))<.5) {
            vec2 tile=fract(vec2((vFacade.x+vFacade.z)/5.,vFacade.y/6.));
            diffuseColor.rgb*=.48+.65*step(.14,tile.x)*step(.23,tile.y);
          }`,
            )
        }}
      />
    </instancedMesh>
  )
}

function Water() {
  const material = useRef<ComponentRef<typeof MeshReflectorMaterial>>(null!)
  useLayoutEffect(() => {
    // Fiber disposes the material itself. Drei 10.7.9 creates these offscreen
    // render targets outside the scene graph. The first also owns the depth map.
    const { tDiffuse, tDiffuseBlur } = material.current
    return () => {
      tDiffuse?.renderTarget?.dispose()
      tDiffuseBlur?.renderTarget?.dispose()
    }
  }, [])
  return (
    <MeshReflectorMaterial
      ref={material}
      polygonOffset
      polygonOffsetFactor={-1}
      polygonOffsetUnits={-1}
      mirror={0.36}
      roughness={0.32}
      color="#20aaca"
      resolution={256}
      mixStrength={1.1}
      blur={[0, 0]}
    />
  )
}

export function Relief({ t }: { t: Terrain }) {
  const ground = useMemo(() => groundGeometry(t), [t])
  const edges = useMemo(() => edgeGeometry(t), [t])
  useEffect(
    () => () => {
      ground.dispose()
      edges.dispose()
    },
    [ground, edges],
  )
  const scale = t.width / 2400
  return (
    <>
      <Grid
        position={[0, -t.width * 0.038, 0]}
        infiniteGrid
        side={T.DoubleSide}
        cellSize={100 * scale}
        sectionSize={500 * scale}
        cellThickness={0.65}
        sectionThickness={1}
        cellColor="#344b64"
        sectionColor="#42617a"
        fadeDistance={t.width * 2.3}
        fadeStrength={1.6}
      />
      <mesh name="ground" geometry={ground}>
        <meshLambertMaterial vertexColors flatShading />
      </mesh>
      <mesh geometry={edges}>
        <meshLambertMaterial side={T.DoubleSide} vertexColors flatShading />
      </mesh>
      {t.key === 'city' ? (
        <Blocks t={t} />
      ) : (
        t.key !== 'custom' && (
          <>
            <Forest t={t} />
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[t.width, t.depth]} />
              <Water />
            </mesh>
          </>
        )
      )}
    </>
  )
}
