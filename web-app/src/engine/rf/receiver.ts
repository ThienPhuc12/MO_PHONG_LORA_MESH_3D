import { finite, integer, positive } from './validation'
import { type LightningStrike, noiseDuringPacketDbm, thermalNoiseFloorDbm } from './weatherModel'

const DEMODULATION_DB = [-7.5, -10, -12.5, -15, -17.5, -20] as const
export const CAPTURE_DB = 6

export function snrMinDb(sf: number) {
  return DEMODULATION_DB[integer('sf', sf, 7, 12) - 7]!
}

export function sensitivityDbm(sf: number, bandwidthHz: number, noiseFigureDb = 6) {
  return thermalNoiseFloorDbm(bandwidthHz, noiseFigureDb) + snrMinDb(sf)
}

export interface LinkBudget {
  txDbm: number
  txGainDbi?: number
  rxGainDbi?: number
  systemLossDb?: number
  pathLossDb: number
  /** Signed contribution, including a realization of log-normal shadowing. */
  weatherLossDb?: number
}

export function receivedPowerDbm({
  txDbm, txGainDbi = 0, rxGainDbi = 0, systemLossDb = 0, pathLossDb, weatherLossDb = 0,
}: LinkBudget) {
  return finite('txDbm', txDbm) + finite('txGainDbi', txGainDbi) + finite('rxGainDbi', rxGainDbi)
    - finite('systemLossDb', systemLossDb, 0) - finite('pathLossDb', pathLossDb)
    - finite('weatherLossDb', weatherLossDb)
}

export interface Arrival {
  frequencyMHz: number
  bandwidthHz: number
  sf: number
  startMs: number
  endMs: number
  rssiDbm: number
}

export interface ReceiverOptions {
  noiseFigureDb?: number
  strikes?: readonly LightningStrike[]
}

export type DropReason = 'BELOW_SENSITIVITY' | 'LOW_SNR' | 'COLLISION'

/** Evaluate one receiver's arrivals together. Results preserve input order and packet metadata. */
export function receivePackets<T extends Arrival>(
  packets: readonly T[], { noiseFigureDb = 6, strikes = [] }: ReceiverOptions = {},
) {
  return packets.map((packet, i) => {
    const { startMs, endMs, frequencyMHz, sf, bandwidthHz, rssiDbm } = packet
    positive('frequencyMHz', frequencyMHz)
    finite('rssiDbm', rssiDbm)
    const thermalDbm = thermalNoiseFloorDbm(bandwidthHz, noiseFigureDb)
    const noiseFloorDbm = noiseDuringPacketDbm(thermalDbm, startMs, endMs, strikes)
    const threshold = snrMinDb(sf)
    const rssiMinDbm = thermalDbm + threshold
    const snrDb = rssiDbm - noiseFloorDbm
    let reason: DropReason | null = null
    if (rssiDbm < rssiMinDbm) reason = 'BELOW_SENSITIVITY'
    else if (rssiDbm < noiseFloorDbm + threshold) reason = 'LOW_SNR'
    else if (packets.some((other, j) =>
      i !== j && other.frequencyMHz === frequencyMHz && other.sf === sf
      && startMs < other.endMs && other.startMs < endMs
      && rssiDbm - other.rssiDbm < CAPTURE_DB,
    )) reason = 'COLLISION'
    return { ...packet, noiseFloorDbm, rssiMinDbm, snrDb, snrMinDb: threshold,
      decoded: reason === null, reason }
  })
}
