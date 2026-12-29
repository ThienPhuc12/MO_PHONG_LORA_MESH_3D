import { finite, integer, positive } from './validation'

const denominators = { '4/5': 5, '4/6': 6, '4/7': 7, '4/8': 8 } as const

export interface LoRaPacket {
  sf: number
  bandwidthHz: number
  /** Entire serialized packet passed to the modem, including mesh overhead. */
  payloadBytes: number
  codingRate?: keyof typeof denominators
  header?: 'explicit' | 'implicit'
  crc?: boolean
  preambleSymbols?: number
}

/** Conventional LoRa SF7–12. Preserve fractional milliseconds for the event scheduler. */
export function loraAirTime({
  sf, bandwidthHz, payloadBytes, preambleSymbols = 8,
  codingRate = '4/5', header = 'explicit', crc = true,
}: LoRaPacket) {
  integer('sf', sf, 7, 12)
  positive('bandwidthHz', bandwidthHz)
  integer('payloadBytes', payloadBytes, 0, 255)
  integer('preambleSymbols', preambleSymbols, 0, 65535)
  if (!Object.hasOwn(denominators, codingRate)) throw new RangeError('codingRate')
  if (header !== 'explicit' && header !== 'implicit') throw new RangeError('header')
  if (typeof crc !== 'boolean') throw new RangeError('crc')

  const symbolMs = (2 ** sf * 1000) / bandwidthHz
  const de = symbolMs >= 16 ? 1 : 0
  const preambleMs = (preambleSymbols + 4.25) * symbolMs
  const bits = 8 * payloadBytes - 4 * sf + 28 + (crc ? 16 : 0) - (header === 'implicit' ? 20 : 0)
  const blocks = Math.max(0, Math.ceil(bits / (4 * (sf - 2 * de))))
  const payloadSymbols = 8 + blocks * denominators[codingRate]
  const totalSymbols = preambleSymbols + 4.25 + payloadSymbols
  return {
    symbolMs, de, preambleMs, payloadSymbols, totalSymbols,
    payloadMs: payloadSymbols * symbolMs,
    timeOnAirMs: totalSymbols * symbolMs,
  }
}

export interface RadioCurrentProfile {
  voltageV: number
  txMa: number
  rxMa: number
  sleepMa: number
}

// Configurable scenario at +22 dBm, excluding MCU, peripherals and switching.
export const DEFAULT_RADIO: Readonly<RadioCurrentProfile> = Object.freeze({
  voltageV: 3.3, txMa: 118, rxMa: 5.3, sleepMa: 0.001,
})

export function radioEnergy(
  { txMs = 0, rxMs = 0, sleepMs = 0 }: { txMs?: number, rxMs?: number, sleepMs?: number },
  profile: Partial<RadioCurrentProfile> = {},
) {
  const { voltageV, txMa, rxMa, sleepMa } = { ...DEFAULT_RADIO, ...profile }
  positive('voltageV', voltageV)
  const txMj = finite('txMs', txMs, 0) * finite('txMa', txMa, 0) * voltageV / 1000
  const rxMj = finite('rxMs', rxMs, 0) * finite('rxMa', rxMa, 0) * voltageV / 1000
  const sleepMj = finite('sleepMs', sleepMs, 0) * finite('sleepMa', sleepMa, 0) * voltageV / 1000
  const totalMj = txMj + rxMj + sleepMj
  return { txMj, rxMj, sleepMj, totalMj, chargeMah: totalMj / (voltageV * 3600) }
}
