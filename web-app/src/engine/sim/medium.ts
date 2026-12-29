import { loraAirTime } from '../rf/loraAirTime'
import { elevationFromGrid, propagation } from '../rf/propagation'
import { surfaceFromGrid } from '../rf/surface'
import { receivedPowerDbm, receivePackets, sensitivityDbm, type Arrival } from '../rf/receiver'
import { lightningStrike, weatherModel, type LightningStrike } from '../rf/weatherModel'
import { finite, integer, positive } from '../rf/validation'
import type { EventDetail, Frame, SimConfig, SimNode, Weather } from './types'

interface LinkReading extends Arrival {
  pathLossDb: number
  diffractionDb: number
  weatherLossDb: number
}
export type Reading = ReturnType<typeof receivePackets<LinkReading>>[number]
interface Flight {
  sender: SimNode
  frame: Frame
  startMs: number
  endMs: number
  readings: Map<number, Reading | 'busy'>
  listeners: Set<number>
}
interface AirHost {
  now: () => number
  emit: (event: EventDetail) => void
  endAt: (atMs: number, finish: () => void) => void
  receive: (id: number, frame: Frame, sender: number, result: Reading | 'busy') => void
}

const channels = [921.4, 921.6, 921.2, 922.8, 922, 922.2, 922.4]

/** The engine and the exported measurement sheet resolve the same fallback values. */
export function resolveRadio(config: SimConfig) {
  const channel = integer('channel', config.meshPhyr?.channel ?? 0, 0, 6)
  const r = config.radio
  return {
    sf: r?.sf ?? 7,
    bandwidthHz: r?.bandwidthHz ?? 125000,
    frequencyMHz: r?.frequencyMHz ?? channels[channel]!,
    codingRate: r?.codingRate ?? '4/5',
    preambleSymbols: r?.preambleSymbols ?? 8,
    crc: r?.crc ?? true,
    header: r?.header ?? 'explicit',
    txDbm: r?.txDbm ?? 14,
    noiseFigureDb: r?.noiseFigureDb ?? 6,
    systemLossDb: r?.systemLossDb ?? 0,
  } satisfies Required<NonNullable<SimConfig['radio']>>
}

/** Independent, order-insensitive link seeds keep A/B weather independent of traffic. */
function linkSeed(seed: number, a: number, b: number, epoch: number) {
  return (
    seed ^
    Math.imul(Math.min(a, b), 0x9e3779b1) ^
    Math.imul(Math.max(a, b), 0x85ebca6b) ^
    Math.imul(epoch, 0xc2b2ae35)
  )
}

export class RadioMedium {
  private readonly active = new Map<number, Flight>()
  private readonly online = new Set<number>()
  private readonly paths = new Map<
    string,
    { distanceM: number; pathLossDb: number; diffractionDb: number; exposure?: number }
  >()
  private readonly foliage?: (x: number, z: number) => number
  readonly getElevation: (x: number, z: number) => number
  private readonly strikes: LightningStrike[] = []
  private previousMs = 0
  private epoch = 0
  private flash = 0
  private transmissionId = 0
  private weather: Weather
  private readonly radio: ReturnType<typeof resolveRadio>
  readonly sf: number
  readonly bandwidthHz: number
  readonly frequencyMHz: number

  constructor(
    private readonly config: SimConfig,
    private readonly host: AirHost,
    getElevation?: (x: number, z: number) => number,
  ) {
    this.getElevation =
      getElevation ?? (config.terrain ? surfaceFromGrid(config.terrain, config.buildings) : () => 0)
    if (config.foliage) this.foliage = elevationFromGrid(config.foliage)
    this.weather = config.weather ?? 'Clear'
    const radio = resolveRadio(config)
    this.radio = radio
    this.sf = radio.sf
    this.bandwidthHz = radio.bandwidthHz
    this.frequencyMHz = positive('frequencyMHz', radio.frequencyMHz)
    this.airtime(0)
    sensitivityDbm(this.sf, this.bandwidthHz, radio.noiseFigureDb)
    weatherModel({
      condition: this.weather,
      seed: config.seed,
      distanceM: 0,
      sigmaDb: config.sigmaDb,
      clutter: config.clutter,
    })
    for (const node of config.nodes) {
      this.airtime(0, node)
      positive('frequencyMHz', node.frequencyMHz ?? this.frequencyMHz)
      if (node.alive !== false) this.online.add(node.id)
    }
  }

  airtime(bytes: number, node?: SimNode) {
    return loraAirTime({
      ...this.radio,
      sf: node?.sf ?? this.sf,
      bandwidthHz: node?.bandwidthHz ?? this.bandwidthHz,
      codingRate: node?.codingRate ?? this.radio.codingRate,
      payloadBytes: bytes,
    }).timeOnAirMs
  }

  private compatible(tx: SimNode, rx: SimNode) {
    return (
      (tx.frequencyMHz ?? this.frequencyMHz) === (rx.frequencyMHz ?? this.frequencyMHz) &&
      (tx.sf ?? this.sf) === (rx.sf ?? this.sf) &&
      (tx.bandwidthHz ?? this.bandwidthHz) === (rx.bandwidthHz ?? this.bandwidthHz)
    )
  }
  private signal(tx: SimNode, rx: SimNode) {
    const frequencyMHz = tx.frequencyMHz ?? this.frequencyMHz
    const key = [Math.min(tx.id, rx.id), Math.max(tx.id, rx.id), frequencyMHz].join('/')
    let path = this.paths.get(key)
    if (!path) {
      const { distanceM, pathLossDb, diffractionDb, profile } = propagation({
        tx,
        rx,
        frequencyMHz,
        getElevation: this.getElevation,
        sampleStepM: this.config.sampleStepM,
        diffraction: this.config.diffraction,
        effectiveEarthRadiusM: this.config.effectiveEarthRadiusM,
      })
      // Approximate canopy interception with the densest sample within 20 m of terrain.
      const exposure =
        this.foliage &&
        profile.reduce(
          (max, p) =>
            p.clearanceM > 20 ? max : Math.max(max, finite('foliage', this.foliage!(p.x, p.z), 0, 1 + 1e-9)),
          0,
        )
      path = { distanceM, pathLossDb, diffractionDb, exposure }
      this.paths.set(key, path)
    }
    const { lossDb, wetLossDb } = weatherModel({
      condition: this.weather,
      seed: linkSeed(this.config.seed, tx.id, rx.id, this.epoch),
      distanceM: path.distanceM,
      sigmaDb: this.config.sigmaDb,
      clutter: this.config.clutter ?? (path.exposure ? 'foliage' : 'open'),
    })
    const weatherLossDb = lossDb - wetLossDb * (1 - (path.exposure ?? 1))
    const rssiDbm = receivedPowerDbm({
      txDbm: tx.txDbm ?? this.radio.txDbm,
      txGainDbi: tx.gainDbi,
      rxGainDbi: rx.gainDbi,
      systemLossDb: this.radio.systemLossDb,
      pathLossDb: path.pathLossDb,
      weatherLossDb,
    })
    return {
      rssiDbm,
      pathLossDb: path.pathLossDb,
      diffractionDb: path.diffractionDb,
      weatherLossDb,
      frequencyMHz,
    }
  }

  busyUntil(id: number) {
    return this.active.get(id)?.endMs ?? this.host.now()
  }

  channelBusy(node: SimNode) {
    const threshold = sensitivityDbm(
      node.sf ?? this.sf,
      node.bandwidthHz ?? this.bandwidthHz,
      this.radio.noiseFigureDb,
    )
    for (const { sender, startMs } of this.active.values()) {
      // Identical start times race even with CAD.
      if (
        sender.id !== node.id &&
        startMs < this.host.now() &&
        this.compatible(sender, node) &&
        this.signal(sender, node).rssiDbm >= threshold
      )
        return true
    }
    return false
  }

  /** Finish the old constant-weather, constant-transmitter interval before any mutation.
   * A later signal can spoil an earlier packet, even when the later one ends first. */
  private settle() {
    const endMs = this.host.now()
    const startMs = this.previousMs
    if (endMs <= startMs) return
    this.previousMs = endMs
    const flights = [...this.active.values()]
    if (!flights.length) return
    for (const rx of this.config.nodes) {
      if (!this.online.has(rx.id)) continue
      if (this.active.has(rx.id)) {
        for (const f of flights) if (f.listeners.has(rx.id)) f.readings.set(rx.id, 'busy')
        continue
      }
      const tuned = flights.filter((f) => this.compatible(f.sender, rx))
      const samples = tuned.map((f) => ({
        startMs,
        endMs,
        sf: rx.sf ?? this.sf,
        bandwidthHz: rx.bandwidthHz ?? this.bandwidthHz,
        ...this.signal(f.sender, rx),
      }))
      const results = receivePackets(samples, {
        noiseFigureDb: this.radio.noiseFigureDb,
        strikes: this.strikes,
      })
      tuned.forEach((f, i) => {
        if (!f.listeners.has(rx.id)) return
        const previous = f.readings.get(rx.id)
        if (previous === 'busy' || previous?.reason === 'COLLISION') return
        const result = results[i]!
        if (!previous || result.reason === 'COLLISION' || result.snrDb < previous.snrDb) {
          f.readings.set(rx.id, result)
        }
      })
    }
  }

  transmit(sender: SimNode, frame: Frame) {
    this.settle()
    if (this.config.telemetry) {
      const previous = sender.id === frame.src ? [] : (frame.trace ?? [])
      frame = { ...frame, trace: [...previous, sender.id], txId: ++this.transmissionId }
    }
    const startMs = this.host.now()
    const durationMs = this.airtime(frame.bytes, sender)
    const listeners = new Set(
      this.config.nodes.filter((n) => this.online.has(n.id) && this.compatible(sender, n)).map((n) => n.id),
    )
    listeners.delete(sender.id)
    const f: Flight = { frame, sender, startMs, endMs: startMs + durationMs, listeners, readings: new Map() }
    this.active.set(sender.id, f)
    const { vector: _vector, text: _text, ...metadata } = frame
    this.host.emit({
      ...metadata,
      nodeId: sender.id,
      type: 'TX_START',
      durationMs,
      frequencyMHz: sender.frequencyMHz ?? this.frequencyMHz,
      sf: sender.sf ?? this.sf,
    })
    this.host.endAt(f.endMs, () => {
      if (this.active.get(sender.id) !== f) return
      this.settle()
      this.active.delete(sender.id)
      for (const [id, result] of f.readings) {
        if (f.listeners.has(id)) this.host.receive(id, frame, sender.id, result)
      }
    })
  }

  setWeather(condition: Weather) {
    this.settle()
    if (condition !== this.weather) this.epoch++
    this.weather = condition
    this.host.emit({ type: 'WEATHER', condition })
  }

  strike(durationMs: number, riseDb?: number) {
    this.settle()
    const startMs = this.host.now()
    const strike = lightningStrike(startMs, durationMs, this.config.seed ^ ++this.flash)
    if (riseDb !== undefined) strike.riseDb = finite('riseDb', riseDb, 4, 10)
    this.strikes.push(strike)
    this.host.emit({ type: 'LIGHTNING', durationMs, riseDb: strike.riseDb })
    this.host.endAt(startMs + durationMs, () => {
      this.settle()
      this.strikes.splice(this.strikes.indexOf(strike), 1)
    })
  }

  setAlive(nodeId: number, alive: boolean) {
    this.settle()
    if (alive) this.online.add(nodeId)
    else {
      this.online.delete(nodeId)
      const active = this.active.get(nodeId)
      if (active) this.host.emit({ type: 'TX_ABORT', nodeId, messageId: active.frame.messageId })
      this.active.delete(nodeId)
      for (const flight of this.active.values()) flight.listeners.delete(nodeId)
    }
    this.host.emit({ type: 'NODE_STATE', nodeId, alive })
  }
}
