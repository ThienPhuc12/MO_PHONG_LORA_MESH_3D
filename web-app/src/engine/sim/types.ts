import type { Protocol } from '../protocols'
import type { LoRaPacket } from '../rf/loraAirTime'
import type { ElevationGrid, RadioSite } from '../rf/propagation'
import type { WeatherPath } from '../rf/weatherModel'
import type { Building } from '../rf/surface'

export const BROADCAST = -1
export type Role =
  | 'CLIENT'
  | 'CLIENT_MUTE'
  | 'ROUTER'
  | 'ROUTER_LATE'
  | 'Companion'
  | 'Repeater'
  | 'AUTO'
  | 'NETWORK_MANAGER'
  | 'NODE_ONLY'
export interface SimNode extends RadioSite {
  sf?: number
  frequencyMHz?: number
  bandwidthHz?: number
  codingRate?: LoRaPacket['codingRate']
  hopLimit?: number
  maxRetries?: number
  payloadBytes?: number
  queueSize?: number
  workers?: number
  workMs?: number
  id: number
  hash?: number
  networkId?: number
  role?: Role
  alive?: boolean
  txDbm?: number
  gainDbi?: number
}

export type Weather = WeatherPath['condition']
export type QueueName = 'Q_RP' | 'Q_SP' | 'Q_URP' | 'ZBUS' | 'THREAD_POOL' | 'TX' | 'POOL' | 'RX'
export interface QueueSettings {
  capacity: number
  serviceMs: number
}
export interface SimConfig {
  telemetry?: boolean
  protocol: Protocol
  seed: number
  nodes: readonly SimNode[]
  radio?: Partial<Omit<LoRaPacket, 'payloadBytes'>> & {
    frequencyMHz?: number
    txDbm?: number
    noiseFigureDb?: number
    systemLossDb?: number
  }
  terrain?: ElevationGrid
  foliage?: ElevationGrid
  buildings?: readonly Building[]
  sampleStepM?: number
  diffraction?: 'single' | 'bullington'
  effectiveEarthRadiusM?: number
  weather?: Weather
  sigmaDb?: number
  clutter?: WeatherPath['clutter']
  meshtastic?: { hopLimit?: number; maxNodes?: number; utilizationPct?: number; cadSymbols?: number }
  meshCore?: { rxDelayBase?: number; floodMax?: number; clientRetry?: boolean }
  meshPhyr?: {
    ackTimeoutMs?: number
    workers?: number
    workMs?: number
    queueSize?: number
    zbusMs?: number
    zbusCapacity?: number
    floodJitterMs?: number
    responseBytes?: number
    channel?: number
    dedupCapacity?: number
  }
  loRaMesher?: {
    queues?: Partial<Record<'Q_RP' | 'Q_SP' | 'Q_URP', QueueSettings>>
    maxHops?: number
    guardMs?: number
    slotMs?: number
    routeTimeoutMs?: number
    maxPacketBytes?: number
    advertiseEvery?: number
  }
}

export type SimInput =
  | { type: 'WEATHER'; condition: Weather }
  | { type: 'LIGHTNING'; durationMs: number; riseDb?: number }
  | { type: 'KILL' | 'REVIVE'; nodeId: number }
  | ({ type: 'SEND'; from: number; to: number; wantAck?: boolean } & (
      | { payloadBytes: number; text?: never }
      | { text: string; payloadBytes?: never }
    ))
  | { type: 'BURST'; from: readonly number[]; to: number; payloadBytes: number; wantAck?: boolean }

export interface Message {
  messageId: number
  src: number
  dst: number
  payloadBytes: number
  text?: string
  wantAck?: boolean
}
export interface VectorEntry {
  dst: number
  hops: number
  quality: number
  nextHop: number
  receptionQuality?: number
}
export interface Route {
  path?: readonly number[]
  nextHop?: number
  hops: number
  quality?: number
}
export interface Frame extends Message {
  /** Out-of-band telemetry of actual transmitters, excluded from on-air bytes. */
  trace?: readonly number[]
  txId?: number
  kind: 'DATA' | 'ACK' | 'PATH' | 'AT_REQ' | 'AT_RESP' | 'ROUTE_TABLE'
  mode: 'FLOOD' | 'DIRECT'
  bytes: number
  hop: number
  hopStart?: number
  attempt: number
  path: readonly number[]
  returnPath?: readonly number[]
  tag?: number
  time?: number
  nextHop?: number
  vector?: readonly VectorEntry[]
  seq?: number
}
export interface QueueUsage {
  name: QueueName
  active: number
  workers: number
  pending: number
  capacity: number
}
export interface DeviceSnapshot {
  nodeId: number
  /** Surface used for propagation, excluding antenna height. Absent for an unknown node. */
  elevationM?: number
  state: 'TX' | 'RX' | 'SLEEP'
  queues: QueueUsage[]
  routes: (Route & { dst: number })[]
  dedup: string[]
}
export type SimEventType =
  | 'MESSAGE_START'
  | 'TX_START'
  | 'TX_ABORT'
  | 'RX_SUCCESS'
  | 'RX_DROP_SNR'
  | 'RX_DROP_COLLISION'
  | 'RX_DROP_BUSY'
  | 'QUEUE_DROP'
  | 'RETRY'
  | 'ROUTE_LEARNED'
  | 'LIGHTNING'
  | 'NODE_STATE'
  | 'WEATHER'
  | 'WORK_START'
  | 'WARNING'
  | 'DELIVERED'
  | 'ACKED'
  | 'IMPLICIT_ACK'
  | 'CANCEL'
  | 'TIMEOUT'
  | 'ROUTE_EXPIRED'
export interface SimEvent extends Partial<Omit<Frame, 'vector'>> {
  pathLossDb?: number
  diffractionDb?: number
  weatherLossDb?: number
  sf?: number
  frequencyMHz?: number
  maxRetries?: number
  type: SimEventType
  protocol: Protocol
  atMs: number
  nodeId?: number
  peerId?: number
  /** Receiver was listening outside the requested next hop. */
  overheard?: boolean
  durationMs?: number
  riseDb?: number
  condition?: Weather
  alive?: boolean
  rssiDbm?: number
  snrDb?: number
  noiseFloorDbm?: number
  reason?: string
  queue?: QueueName
  waitMs?: number
  quality?: number
}
export type SimEventStream = SimEvent[]
export type EventDetail = Omit<SimEvent, 'protocol' | 'atMs'>
