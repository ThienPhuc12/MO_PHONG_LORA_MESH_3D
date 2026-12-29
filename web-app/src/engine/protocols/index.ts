import type { ILoRaProtocol, ProtocolContext } from './common'
import { LoRaP2PProtocol } from './loRaP2P'
import { MeshtasticProtocol } from './meshtastic'
import { MeshCoreProtocol } from './meshCore'
import { LoRaMesherProtocol } from './loRaMesher'
import { MeshPhyrProtocol } from './meshPhyr'

export type { ILoRaProtocol, ProtocolContext } from './common'
export { LoRaP2PProtocol, MeshtasticProtocol, MeshCoreProtocol, LoRaMesherProtocol, MeshPhyrProtocol }

export const protocols = ['LoRaP2P', 'Meshtastic', 'MeshCore', 'LoRaMesher', 'MeshPhyr'] as const
export type Protocol = (typeof protocols)[number]

export function createProtocol(ctx: ProtocolContext): ILoRaProtocol {
  const adapters = { LoRaP2P: LoRaP2PProtocol, Meshtastic: MeshtasticProtocol,
    MeshCore: MeshCoreProtocol, LoRaMesher: LoRaMesherProtocol, MeshPhyr: MeshPhyrProtocol }
  return new adapters[ctx.config.protocol](ctx)
}
