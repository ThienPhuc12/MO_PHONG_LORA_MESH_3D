import type { SimInput, SimNode } from '../engine/sim'
import { createTerrain } from '../scene/terrain/model'
import { defaults, recoveryPlan, roles, type Arena } from './arena'

export type Scenario = 'valley' | 'burst' | 'recovery'
export function preset(key: Scenario, s: Arena) {
  const protocol = s.protocol
  const plan = key === 'recovery' ? recoveryPlan(protocol, s.comparison) : undefined
  const terrain = createTerrain('valley')
  let nodes: SimNode[] = defaults(terrain, protocol)
  const timeline: Arena['timeline'] = []
  const send: SimInput = { type: 'SEND', from: 1, to: 5, text: 'Xin chào Mesh!', wantAck: true }
  if (key === 'burst') {
    nodes = Array.from({ length: 30 }, (_, i) => ({
      id: i + 1,
      x: ((i % 6) - 2.5) * 351 + Math.sin(i * 2) * 65,
      z: (Math.floor(i / 6) - 2) * 313 + Math.cos(i) * 43,
      txDbm: 14,
      antennaHeightM: 14,
      gainDbi: 2,
      role: roles[protocol][+(i % 5 === 0)] ?? roles[protocol][0]!,
    }))
    timeline.push({
      at: 800,
      input: {
        type: 'BURST',
        from: nodes.filter((n) => n.id !== 5).map((n) => n.id),
        to: 5,
        payloadBytes: 20,
        wantAck: true,
      },
    })
  } else if (plan) {
    // Two terminals and two mountain relays only. A CLIENT in either valley
    // would otherwise also relay Meshtastic packets, changing the experiment.
    nodes = [nodes[0]!, nodes[4]!, nodes[2]!, nodes[3]!]
    timeline.push(...plan.timeline)
  } else {
    timeline.push({ at: 550, input: send })
  }
  return {
    nodes,
    presetNodes: nodes,
    recovery: !!plan,
    protocol,
    timeline,
    terrain,
    paused: false,
    weather: 'Clear' as const,
    selected: 1,
    target: 5,
    anchor: null,
    speed: plan?.speed ?? (key === 'valley' ? 0.2 : 1),
    tool: 'select' as const,
    panel: null,
    drawer: 'metrics' as const,
    camera: { op: 'reset' as const },
    savedRoles: Object.fromEntries(
      nodes
        .filter((n) => (key === 'burst' ? (n.id - 1) % 5 === 0 : n.id === 3 || n.id === 4))
        .map((n) => [n.id, 'Repeater' as const]),
    ),
    radio: { sf: 7, frequencyMHz: 921.4, bandwidthHz: 125000, codingRate: '4/5' as const },
  }
}
