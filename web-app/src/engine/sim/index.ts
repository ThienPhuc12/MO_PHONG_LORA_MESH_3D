import { createProtocol, protocols, type ILoRaProtocol } from '../protocols'
import type { ProtocolContext, TxOptions } from '../protocols/common'
import { nodeHash } from '../protocols/common'
import { finite, integer, positive } from '../rf/validation'
import { EventQueue } from './eventQueue'
import { RadioMedium, type Reading } from './medium'
import { mulberry32 } from './random'
import {
  BROADCAST,
  type DeviceSnapshot,
  type EventDetail,
  type Frame,
  type SimConfig,
  type SimEventStream,
  type SimInput,
  type SimNode,
} from './types'

export * from './types'
export { EventQueue } from './eventQueue'

const END = 0,
  CONTROL = 1,
  INPUT = 2,
  TASK = 3,
  TRANSMIT = 4

// ES2022-only engine. Iterate Unicode code points, including supplementary characters.
function utf8Length(text: string) {
  let size = 0
  for (const char of text) {
    const cp = char.codePointAt(0)!
    size += cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4
  }
  return size
}

export class Simulator {
  private readonly agenda = new EventQueue<() => void>()
  private readonly devices = new Map<number, ILoRaProtocol>()
  private readonly indices = new Map<number, number>()
  private readonly medium: RadioMedium
  private readonly config: SimConfig
  private events: SimEventStream = []
  private clock = 0
  private sequence = 0

  constructor(config: SimConfig, getElevation?: (x: number, z: number) => number) {
    if (!protocols.includes(config.protocol) || !config.nodes.length)
      throw new RangeError('protocol or nodes')
    if (!Number.isSafeInteger(config.seed)) throw new RangeError('seed')
    // Snapshot the small mutable inputs. Treat the caller's elevation raster as read-only.
    this.config = {
      ...config,
      radio: { ...config.radio },
      nodes: config.nodes.map((n) => ({ ...n })),
      meshPhyr: { ...config.meshPhyr },
      meshtastic: { ...config.meshtastic },
      meshCore: { ...config.meshCore },
      loRaMesher: { ...config.loRaMesher },
    }
    const positions = new Set<string>()
    const hashes = new Map<number, number>()
    for (const [index, node] of this.config.nodes.entries()) {
      integer('nodeId', node.id, 0, config.protocol === 'LoRaMesher' ? 65534 : 0xfffffffe)
      if (this.indices.has(node.id)) throw new RangeError('duplicate id')
      this.indices.set(node.id, index)
      const pos = [finite('x', node.x), finite('z', node.z)].join('/')
      if (positions.has(pos)) throw new RangeError('coincident radio sites')
      positions.add(pos)
      finite('antennaHeightM', node.antennaHeightM, 0)
      finite('txDbm', node.txDbm ?? config.radio?.txDbm ?? 14)
      finite('gainDbi', node.gainDbi ?? 0)
      integer('networkId', node.networkId ?? 0, 0, 0xffffffff)
      integer('maxRetries', node.maxRetries ?? 0, 0, 255)
      integer('hopLimit', node.hopLimit ?? 0, 0, 255)
      const hash = integer('hash', nodeHash(node), 0, 255)
      if (config.protocol === 'MeshPhyr' && hashes.has(hash)) {
        this.emit({ type: 'WARNING', reason: 'HASH_COLLISION', nodeId: node.id, peerId: hashes.get(hash) })
      } else hashes.set(hash, node.id)
    }
    this.medium = new RadioMedium(
      this.config,
      {
        now: () => this.clock,
        emit: (event) => this.emit(event),
        endAt: (time, action) => this.agenda.push(time, action, END),
        receive: (id, frame, sender, reading) => this.receive(id, frame, sender, reading),
      },
      getElevation,
    )
    for (const node of this.config.nodes) if (node.alive !== false) this.boot(node)
  }

  get nowMs() {
    return this.clock
  }

  inspect(nodeId: number): DeviceSnapshot {
    const device = this.devices.get(nodeId)
    const index = this.indices.get(nodeId)
    const site = index === undefined ? undefined : this.config.nodes[index]
    return {
      nodeId,
      elevationM: site && this.medium.getElevation(site.x, site.z),
      state: !device ? 'SLEEP' : this.medium.busyUntil(nodeId) > this.clock ? 'TX' : 'RX',
      ...(device?.inspect() ?? { queues: [], routes: [], dedup: [] }),
    }
  }

  route(nodeId: number, dst: number) {
    const route = this.devices.get(nodeId)?.routeTo(dst)
    return route && { ...route, path: route.path?.slice() }
  }

  drain(): SimEventStream {
    const events = this.events
    this.events = []
    return events
  }

  private emit(detail: EventDetail) {
    const event = { ...detail, atMs: this.clock, protocol: this.config.protocol }
    if (event.path) event.path = event.path.slice()
    if (event.returnPath) event.returnPath = event.returnPath.slice()
    this.events.push(event)
  }

  schedule(atMs: number, input: SimInput) {
    finite('atMs', atMs, this.clock)
    const check = (id: number) => {
      if (!this.indices.has(id)) throw new RangeError('unknown node ' + id)
    }
    if (input.type === 'SEND' || input.type === 'BURST') {
      const sources = input.type === 'SEND' ? [input.from] : input.from
      if (input.to !== BROADCAST) check(input.to)
      if (!sources.length) throw new RangeError('empty burst')
      const text = input.type === 'SEND' ? input.text : undefined
      if (text !== undefined && (typeof text !== 'string' || input.payloadBytes !== undefined)) {
        throw new RangeError('provide text or payloadBytes')
      }
      const payloadBytes =
        text === undefined ? integer('payloadBytes', input.payloadBytes!, 0, 0xffffffff) : utf8Length(text)
      for (const src of sources) {
        check(src)
        if (src === input.to) throw new RangeError('self send')
      }
      const { to, wantAck } = input
      for (const src of sources)
        this.agenda.push(
          atMs,
          () => {
            const messageId = ++this.sequence
            if (this.config.telemetry)
              this.emit({ type: 'MESSAGE_START', messageId, nodeId: src, src, dst: to, payloadBytes })
            const device = this.devices.get(src)
            if (device) device.send({ src, dst: to, text, payloadBytes, messageId, wantAck })
            else this.emit({ type: 'WARNING', nodeId: src, reason: 'NODE_DOWN', messageId })
          },
          INPUT,
        )
      return
    }
    const command = { ...input }
    if (command.type === 'LIGHTNING') {
      positive('durationMs', command.durationMs)
      if (command.riseDb !== undefined) finite('riseDb', command.riseDb, 4, 10)
    } else if (command.type === 'WEATHER') {
      if (!['Clear', 'Rain', 'Storm'].includes(command.condition)) throw new RangeError('weather')
    } else if (command.type === 'KILL' || command.type === 'REVIVE') check(command.nodeId)
    else throw new RangeError('unknown simulation input')
    this.agenda.push(
      atMs,
      () => {
        if (command.type === 'LIGHTNING') this.medium.strike(command.durationMs, command.riseDb)
        else if (command.type === 'WEATHER') this.medium.setWeather(command.condition)
        else {
          const { nodeId } = command
          const alive = command.type === 'REVIVE'
          if (this.devices.has(nodeId) === alive) return
          this.medium.setAlive(nodeId, alive)
          if (alive) this.boot(this.config.nodes[this.indices.get(nodeId)!]!)
          else this.devices.delete(nodeId)
        }
      },
      CONTROL,
    )
  }

  /** Advance at most budget heap entries. Never advance past pending work on a partial step. */
  runUntil(untilMs: number, budget = Number.MAX_SAFE_INTEGER) {
    finite('untilMs', untilMs, this.clock)
    integer('budget', budget, 1, Number.MAX_SAFE_INTEGER)
    while (this.agenda.peek() && this.agenda.peek()!.atMs <= untilMs) {
      if (budget-- === 0) return false
      const entry = this.agenda.pop()!
      this.clock = entry.atMs
      entry.value()
    }
    this.clock = untilMs
    return true
  }

  private boot(node: SimNode) {
    const { id } = node
    const medium = this.medium
    const config = this.config
    let instance: ILoRaProtocol
    const enqueue = (delay: number, action: () => void, phase: number) => {
      this.agenda.push(
        this.clock + finite('delay', delay, 0),
        () => {
          // Incarnation check invalidates old timers and workers, even after an immediate reboot.
          if (this.devices.get(id) === instance) action()
        },
        phase,
      )
    }
    const emit = (event: EventDetail) =>
      this.emit({
        ...event,
        nodeId: id,
        ...(event.type === 'RETRY' && event.maxRetries === undefined && node.maxRetries !== undefined
          ? { maxRetries: node.maxRetries }
          : {}),
      })
    const limit =
      config.protocol === 'MeshCore'
        ? node.role === 'Repeater'
          ? 32
          : 16
        : config.protocol === 'Meshtastic'
          ? 16
          : Infinity
    const waiting = new Set<TxOptions>()
    const transmit = (frame: Frame, options: TxOptions = {}) => {
      if (frame.bytes > 255) {
        emit({ type: 'WARNING', messageId: frame.messageId, reason: 'MTU', bytes: frame.bytes })
        return
      }
      for (const old of waiting) if (old.valid && !old.valid()) waiting.delete(old)
      if (waiting.size >= limit) {
        emit({
          type: 'QUEUE_DROP',
          queue: config.protocol === 'MeshCore' ? 'POOL' : 'TX',
          messageId: frame.messageId,
        })
        return
      }
      waiting.add(options)
      let busySince: number | undefined
      const phase = TRANSMIT + (options.priority ?? 0)
      const trySend = () => {
        if (options.valid && !options.valid()) {
          waiting.delete(options)
          return
        }
        const waitMs = medium.busyUntil(id) - this.clock
        if (waitMs > 0) return enqueue(waitMs, trySend, phase)
        if (options.backoff && medium.channelBusy(node)) {
          busySince ??= this.clock
          const backoff = options.backoff(this.clock - busySince)
          if (backoff > 0) return enqueue(backoff, trySend, phase)
        }
        waiting.delete(options)
        medium.transmit(node, frame)
        options.onStart?.()
        instance.observeAirtime?.(medium.airtime(frame.bytes, node))
      }
      enqueue(options.delayMs ?? 0, trySend, phase)
    }
    const ctx: ProtocolContext = {
      node,
      config,
      index: this.indices.get(id)!,
      sf: node.sf ?? medium.sf,
      bandwidthHz: node.bandwidthHz ?? medium.bandwidthHz,
      random: mulberry32(config.seed ^ Math.imul(id, 0x9e3779b1)),
      emit,
      transmit,
      now: () => this.clock,
      nextId: () => ++this.sequence,
      airtime: (bytes) => medium.airtime(bytes, node),
      defer: (delay, action) => enqueue(delay, action, TASK),
    }
    instance = createProtocol(ctx)
    this.devices.set(id, instance)
    instance.start()
  }

  private receive(id: number, frame: Frame, sender: number, reading: Reading | 'busy') {
    const device = this.devices.get(id)
    if (!device || !device.accepts(frame)) return
    const node = this.config.nodes[this.indices.get(id)!]!
    const tx = this.config.nodes[this.indices.get(sender)!]!
    if ((tx.networkId ?? 0) !== (node.networkId ?? 0)) return
    const info = {
      nodeId: id,
      peerId: sender,
      messageId: frame.messageId,
      src: frame.src,
      ...(frame.trace
        ? {
            trace: [...frame.trace, id],
            bytes: frame.bytes,
            hop: frame.hop,
            txId: frame.txId,
            nextHop: frame.nextHop,
            path: frame.path,
            returnPath: frame.returnPath,
            time: frame.time,
            overheard:
              frame.mode === 'DIRECT' &&
              frame.nextHop !== undefined &&
              frame.nextHop !== id &&
              (this.config.protocol === 'LoRaMesher' || id !== frame.dst),
          }
        : {}),
      dst: frame.dst,
      kind: frame.kind,
      mode: frame.mode,
      attempt: frame.attempt,
      tag: frame.tag,
    }
    if (reading === 'busy') return this.emit({ ...info, type: 'RX_DROP_BUSY' })
    const { reason, snrDb, rssiDbm, noiseFloorDbm } = reading
    if (!reason || reason === 'COLLISION') device.observeAirtime?.(this.medium.airtime(frame.bytes, tx))
    const { pathLossDb, diffractionDb, weatherLossDb, sf, frequencyMHz } = reading
    this.emit({
      ...info,
      snrDb,
      rssiDbm,
      noiseFloorDbm,
      pathLossDb,
      diffractionDb,
      weatherLossDb,
      sf,
      frequencyMHz,
      reason: reason ?? undefined,
      type: !reason ? 'RX_SUCCESS' : reason === 'COLLISION' ? 'RX_DROP_COLLISION' : 'RX_DROP_SNR',
    })
    if (reading.decoded) device.receive(frame, sender, snrDb)
  }
}
