import { create } from 'zustand'
import type { Protocol } from '../engine/protocols'
import type { SimNode, Role, Weather, SimConfig, SimInput } from '../engine/sim'
import { createTerrain, type Terrain } from '../scene/terrain/model'

export const roles: Record<Protocol, Role[]> = {
  MeshPhyr: ['Companion', 'Repeater'],
  MeshCore: ['Companion', 'Repeater'],
  Meshtastic: ['CLIENT', 'ROUTER', 'ROUTER_LATE', 'CLIENT_MUTE'],
  LoRaP2P: ['Companion'],
  LoRaMesher: ['AUTO', 'NETWORK_MANAGER', 'NODE_ONLY'],
}
export function relay(n: SimNode) {
  return ['Repeater', 'ROUTER', 'ROUTER_LATE', 'NETWORK_MANAGER'].includes(n.role!)
}
export function nameOf(id: number) {
  return 'Node ' + String(id).padStart(2, '0')
}
export type Tool = 'select' | 'client' | 'relay' | 'link'
export type Panel = 'node' | 'profile' | 'dem' | 'help' | 'radio' | 'send' | 'presets' | 'clear' | null
export type Radio = Required<
  Pick<NonNullable<SimConfig['radio']>, 'sf' | 'frequencyMHz' | 'bandwidthHz' | 'codingRate'>
> &
  Pick<NonNullable<SimConfig['radio']>, 'noiseFigureDb' | 'txDbm'>
export interface Arena {
  role?: Role
  comparison: Protocol | null
  previousLinks?: boolean
  view: 'split' | 'overlay'
  dashboard: boolean
  drawer: 'closed' | 'metrics' | 'log'
  timeline: { at: number; input: SimInput }[]
  recovery?: boolean
  presetNodes?: SimNode[]
  terrain: Terrain
  nodes: SimNode[]
  protocol: Protocol
  savedRoles: Record<number, Role>
  radio: Radio
  weather: Weather
  speed: number
  paused: boolean
  selected: number
  target: number
  tool: Tool
  panel: Panel
  links: boolean
  anchor: number | null
  revision: number
  error: string
  camera: { op: 'reset' | 'in' | 'out' | 'top' }
}

export function defaults(t: Terrain, p: Protocol) {
  return [
    [-0.34, 0.22],
    [-0.33, -0.26],
    [0, -0.13],
    [0.07, 0.28],
    [0.32, 0.15],
    [0.3, -0.31],
  ].map(([u, v], i) => {
    const isRelay = i === 2 || i === 3
    const node = {
      id: i + 1,
      antennaHeightM: isRelay ? 24 : 10,
      txDbm: 14,
      gainDbi: 2,
      role: roles[p][+isRelay] ?? roles[p][0]!,
      x: t.width * u!,
      z: t.depth * v!,
    }
    if (isRelay && t.key === 'valley') {
      // Place relays on the local crests for the starting scenario.
      let h = -1
      for (let x = -200; x < 210; x += 10)
        for (let z = v! * t.depth - 136; z < v! * t.depth + 120; z += 10) {
          const y = t.getElevation(x, z)
          if (y > h) {
            h = y
            node.x = x
            node.z = z
          }
        }
    }
    if (isRelay && t.key === 'city') {
      const rooftops = t.source.buildings.filter((b) => Math.hypot(b.x - node.x, b.z - node.z) < 130)
      const roof = rooftops.sort((a, b) => b.height - a.height)[0]
      if (roof) {
        node.x = roof.x
        node.z = roof.z
      }
    }
    return node
  })
}
const initial = createTerrain('valley')
export const useArena = create<Arena>(() => ({
  comparison: null,
  view: 'split',
  dashboard: false,
  drawer: 'metrics',
  timeline: [],
  terrain: initial,
  nodes: defaults(initial, 'MeshPhyr'),
  protocol: 'MeshPhyr',
  savedRoles: {},
  radio: { sf: 7, bandwidthHz: 125000, frequencyMHz: 921.4, codingRate: '4/5' },
  weather: 'Clear',
  speed: 1,
  paused: false,
  selected: 1,
  target: 5,
  tool: 'select',
  panel: 'node',
  links: true,
  anchor: null,
  revision: 0,
  error: '',
  camera: { op: 'reset' },
}))
export const edit = useArena.setState
export const scene = useArena.getState
export function recoveryPlan(protocol: Protocol, comparison: Protocol | null) {
  const tdma = protocol === 'LoRaMesher' || comparison === 'LoRaMesher'
  const input: SimInput = { type: 'SEND', from: 1, to: 5, text: 'Xin chào Mesh!', wantAck: true }
  // Same inputs for both sides. No route injection. Leave time to join the DV schedule
  // and send a new application probe after the failed DATA (which has no ACK).
  const timeline: Arena['timeline'] = [
    { at: tdma ? 12500 : 550, input },
    { at: tdma ? 20100 : 2200, input: { type: 'KILL', nodeId: 3 } },
    { at: tdma ? 20500 : 2600, input },
  ]
  if (tdma) timeline.push({ at: 66600, input })
  return { timeline, speed: tdma ? 5 : 1 }
}
export function restart(patch: Partial<Arena> = {}) {
  edit((s) => {
    const next = {
      timeline: [],
      presetNodes: undefined,
      recovery: false,
      ...patch,
      error: '',
      revision: s.revision + 1,
    }
    if (next.recovery) {
      const plan = recoveryPlan(
        next.protocol ?? s.protocol,
        next.comparison === undefined ? s.comparison : next.comparison,
      )
      if (plan.timeline.length !== next.timeline.length) return { ...next, ...plan }
    }
    return next
  })
}
export function replayState(s: Arena = scene()) {
  return {
    nodes: s.presetNodes ?? s.nodes,
    presetNodes: s.presetNodes,
    timeline: s.timeline,
    recovery: s.recovery,
  }
}
export function changeMap(terrain: Terrain) {
  restart({
    terrain,
    nodes: defaults(terrain, scene().protocol),
    selected: 1,
    target: 5,
    tool: 'select',
    savedRoles: { 3: 'Repeater', 4: 'Repeater' },
    panel: null,
    anchor: null,
    camera: { op: 'reset' },
  })
}
export function changeProtocol(protocol: Protocol) {
  const previous = scene()
  const savedRoles =
    protocol === 'LoRaP2P'
      ? Object.fromEntries(previous.nodes.map((n) => [n.id, n.role!]))
      : previous.savedRoles
  const replay = previous.presetNodes
  const nodes = (replay ?? previous.nodes).map((n) => {
    const old = previous.protocol === 'LoRaP2P' ? (savedRoles[n.id] ?? n.role!) : n.role!
    const role = roles[protocol].includes(old)
      ? old
      : (roles[protocol][+relay({ ...n, role: old })] ?? roles[protocol][0]!)
    return {
      ...n,
      role,
      hopLimit: undefined,
      maxRetries: undefined,
      queueSize: undefined,
      workers: undefined,
      workMs: undefined,
    }
  })
  restart({
    protocol,
    nodes,
    savedRoles,
    tool: 'select',
    anchor: null,
    ...(replay ? { timeline: previous.timeline, presetNodes: nodes, recovery: previous.recovery } : {}),
  })
}
export function inspect(a: number, b: number) {
  edit({ selected: a, target: b, panel: 'profile', anchor: null, tool: 'select' })
}
export function selectNode(id: number, force = false) {
  const s = scene()
  if (s.tool === 'link' && !force) {
    if (s.anchor === null || s.anchor === id)
      edit({
        anchor: id,
        selected: id,
        target: s.target === id ? (s.nodes.find((n) => n.id !== id)?.id ?? 0) : s.target,
      })
    else inspect(s.anchor, id)
    return
  }
  edit({
    selected: id,
    target: s.target === id ? (s.nodes.find((n) => n.id !== id)?.id ?? 0) : s.target,
    panel: 'node',
    tool: 'select',
    anchor: null,
  })
}
export function updateNode(id: number, patch: Partial<SimNode>, commit = true) {
  const nodes = scene().nodes.map((n) => (n.id === id ? { ...n, ...patch } : n))
  if (commit) restart({ nodes })
  else edit({ nodes })
}
export function commitPosition(x: number, z: number, id?: number) {
  const { nodes, tool, protocol } = scene()
  if (nodes.some((n) => n.id !== id && Math.hypot(n.x - x, n.z - z) < 0.5)) {
    edit({ error: 'Vị trí quá gần một node khác.' })
    return
  }
  if (id !== undefined) return updateNode(id, { x, z })
  if (tool !== 'client' && tool !== 'relay') return
  const next = Math.max(0, ...nodes.map((n) => n.id)) + 1
  const role = scene().role ?? roles[protocol][+(tool === 'relay')] ?? roles[protocol][0]!
  restart({
    nodes: [
      ...nodes,
      { id: next, role, x, z, antennaHeightM: tool === 'relay' ? 24 : 10, txDbm: 14, gainDbi: 2 },
    ],
  })
  selectNode(next, true)
  if (!scene().target) edit({ target: nodes[0]?.id ?? 0 })
}
export function removeSelected() {
  const s = scene()
  const nodes = s.nodes.filter((n) => n.id !== s.selected)
  if (!nodes.length) return
  const savedRoles = { ...s.savedRoles }
  delete savedRoles[s.selected]
  restart({ nodes, savedRoles, selected: nodes[0]!.id, target: nodes[1]?.id ?? 0, panel: null, anchor: null })
}
export function configFor(s: Arena): SimConfig {
  const t = s.terrain
  return {
    telemetry: true,
    nodes: s.nodes,
    protocol: s.protocol,
    radio: s.radio,
    weather: s.weather,
    seed: 42,
    terrain: t.source.grid,
    buildings: t.source.buildings,
    foliage: t.source.foliage,
    sampleStepM: t.sampleStepM,
    diffraction: 'bullington',
    meshCore: { clientRetry: true },
    meshPhyr: { ackTimeoutMs: Math.max(3000, ...s.nodes.map((n) => 500 * 2 ** ((n.sf ?? s.radio.sf) - 7))) },
  }
}
export function configB(s: Arena): SimConfig {
  const protocol = s.comparison!
  if (protocol === s.protocol) return configFor(s)
  const nodes = s.nodes.map((n) => {
    const role = s.protocol === 'LoRaP2P' ? (s.savedRoles[n.id] ?? n.role) : n.role
    return {
      ...n,
      role: roles[protocol][+relay({ ...n, role })] ?? roles[protocol][0]!,
      hopLimit: undefined,
      maxRetries: undefined,
      workers: undefined,
      workMs: undefined,
      queueSize: undefined,
    }
  })
  return { ...configFor(s), nodes, protocol }
}
export function roleLabel(p: Protocol, r: Role) {
  if (p === 'LoRaMesher') return r === 'AUTO' ? 'Node' : r === 'NETWORK_MANAGER' ? 'Gateway' : 'NODE_ONLY'
  if (p === 'MeshPhyr' && r === 'Companion') return 'Client'
  if (p === 'LoRaP2P') return 'Node'
  return r
}
