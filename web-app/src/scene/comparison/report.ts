import { DEFAULT_RADIO } from '../../engine/rf/loraAirTime'
import { resolveRadio } from '../../engine/sim/medium'
import type { SimConfig } from '../../engine/sim'
import { FLASH_SEED, INTERVAL_MS, series, sides, summarize, type PairedRun, type Side } from './match'
import { WorkerSession } from '../../workers/session'

function rawSettings(config: SimConfig) {
  const { terrain: _terrain, foliage: _foliage, buildings: _buildings, ...settings } = config
  return settings
}

function parameters(config: SimConfig) {
  const settings = rawSettings(config)
  const p = config.protocol,
    phyr = p === 'MeshPhyr',
    mesher = p === 'LoRaMesher'
  const radio = resolveRadio(config)
  const pool = config.meshPhyr
  const rp = config.loRaMesher?.queues?.Q_RP
  const meshLimit = config.meshtastic?.hopLimit ?? 3
  return {
    ...settings,
    radio,
    nodes: settings.nodes.map((n) => ({
      ...radio,
      gainDbi: 0,
      networkId: 0,
      alive: true,
      payloadBytes: 20,
      ...(phyr
        ? {
            queueSize: pool?.queueSize ?? 16,
            workers: pool?.workers ?? 3,
            workMs: pool?.workMs ?? 1,
            hopLimit: 64,
            maxRetries: 3,
          }
        : mesher
          ? {
              queueSize: rp?.capacity ?? 10,
              workers: 1,
              workMs: rp?.serviceMs ?? 2,
              hopLimit: config.loRaMesher?.maxHops ?? 5,
            }
          : p === 'MeshCore'
            ? { hopLimit: Math.min(63, config.meshCore?.floodMax ?? 64), maxRetries: 2 }
            : p === 'Meshtastic'
              ? { hopLimit: meshLimit > 7 ? 3 : meshLimit, maxRetries: 4 }
              : {}),
      ...Object.fromEntries(Object.entries(n).filter(([, v]) => v !== undefined)),
    })),
  }
}
export function report(run: PairedRun) {
  if (!run.current) throw new Error('Chưa có mẫu chung.')
  const { terrain, buildings, foliage } = run.configs.A
  return {
    schema: 'lora-mesh-arena/ab/1',
    atMs: run.current.atMs,
    environment: {
      map: run.map,
      terrain,
      buildings,
      foliage,
      seed: run.configs.A.seed,
      lightningSeed: FLASH_SEED,
      currentProfile: DEFAULT_RADIO,
      sampleIntervalMs: INTERVAL_MS,
    },
    parameters: { A: parameters(run.configs.A), B: parameters(run.configs.B) },
    engineInputs: { A: rawSettings(run.configs.A), B: rawSettings(run.configs.B) },
    method: {
      pdr: '100 × delivered / sent, includes in-flight sends',
      latencyMs: 'first delivery, delivered messages only',
      tx: 'all RF starts including control and retries',
      overhead: 'RF transmissions beyond first application TX',
      meanMah: 'cumulative charge / initial node count, constant currents, includes sleeping nodes',
      inputs:
        'schedule in order at atMs. Advance through afterMs before each new group. Inputs beyond the report horizon are pending.',
      trace: 'ordered node IDs, last RX hop uses peerId to nodeId. pathLossDb includes diffractionDb.',
    },
    inputs: run.inputs.slice().sort((a, b) => a.atMs - b.atMs || a.order - b.order),
    totals: run.current,
    summary: summarize(run.current),
    samples: series(run),
    events: { A: run.logs.A.slice(), B: run.logs.B.slice() },
  }
}
type Report = ReturnType<typeof report>
/** Replay a trusted report, respecting groups of commands issued after previous paused steps. */
export function replayReport(r: Report, side: Side) {
  const { terrain, buildings, foliage } = r.environment
  const sim = new WorkerSession({ ...r.engineInputs[side], terrain, buildings, foliage })
  const events: Report['events']['A'] = []
  const drain = (until: number) => {
    while (true) {
      const batch = sim.advance(until)
      events.push(...batch.events)
      if (batch.done) return
    }
  }
  let previous = -1
  for (const { group, afterMs, atMs, input } of [...r.inputs].sort((a, b) => a.order - b.order)) {
    if (group !== previous && afterMs != null) drain(afterMs)
    previous = group
    sim.schedule(atMs, input)
  }
  drain(r.atMs)
  return events
}
const arrayJson = (_: string, v: unknown) =>
  ArrayBuffer.isView(v) ? Array.from(v as unknown as ArrayLike<number>) : v
export const json = (r: Report) => JSON.stringify(r, arrayJson)
function field(v: unknown) {
  if (v == null) return ''
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  const text = typeof v === 'string' ? v : JSON.stringify(v, arrayJson)
  // Spreadsheet programs may evaluate formula-looking application messages.
  const safe = /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text
  return '"' + safe.replaceAll('"', '""') + '"'
}
export function csv(r: Report) {
  // One rectangular table. Keep raster rows separate to avoid oversized spreadsheet cells.
  type Row = Record<string, unknown>
  const names = new Set([
    'record',
    'side',
    'atMs',
    'protocol',
    'type',
    'messageId',
    'txId',
    'nodeId',
    'peerId',
    'src',
    'dst',
    'trace',
    'rssiDbm',
    'snrDb',
    'pathLossDb',
    'diffractionDb',
    'weatherLossDb',
  ])
  const rows: Row[] = []
  const add = (record: string, side: string, values: Row) => {
    for (const name of Object.keys(values)) names.add(name)
    rows.push({ record, side, ...values })
  }
  const { terrain, buildings, foliage, ...env } = r.environment
  add('session', '', { ...env, schema: r.schema, atMs: r.atMs, method: r.method })
  for (const [key, g] of [
    ['terrain', terrain],
    ['foliage', foliage],
  ] as const) {
    if (!g) continue
    const { elevationsM, ...grid } = g
    add('grid', '', { key, ...grid })
    const values = Array.from(elevationsM)
    for (let row = 0; row < g.rows; row++)
      add('raster', '', { key, row, values: values.slice(row * g.columns, (row + 1) * g.columns) })
  }
  for (const building of buildings ?? []) add('building', '', { ...building })
  for (const { input, ...meta } of r.inputs) add('input', '', { ...meta, ...input })
  for (const row of r.summary) add('summary', '', { ...row })
  for (const s of sides) {
    const { nodes, ...settings } = r.parameters[s]
    add('settings', s, { ...settings })
    for (const n of nodes) add('node', s, { ...n })
    for (const point of r.samples) add('sample', s, { atMs: point.atMs, ...point[s] })
    for (const e of r.events[s]) add('event', s, { ...e })
  }
  const header = [...names]
  return (
    '\ufeff' +
    [header.join(','), ...rows.map((row) => header.map((name) => field(row[name])).join(','))].join('\r\n')
  )
}
export function download(run: PairedRun, format: 'json' | 'csv') {
  const data = report(run)
  const blob = new Blob([format === 'json' ? json(data) : csv(data)], {
    type: format === 'json' ? 'application/json' : 'text/csv;charset=utf-8',
  })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download =
    'LoRa-' +
    data.parameters.A.protocol +
    '-vs-' +
    data.parameters.B.protocol +
    '-' +
    Math.floor(data.atMs) +
    'ms.' +
    format
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
