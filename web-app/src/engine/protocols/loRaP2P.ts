import { packet, ProtocolBase } from './common'
import { BROADCAST, type Frame, type Message } from '../sim/types'

export class LoRaP2PProtocol extends ProtocolBase {
  send(message: Message) { this.ctx.transmit(packet(message, message.payloadBytes)) }
  accepts(f: Frame) { return f.dst === this.id || f.dst === BROADCAST }
  receive(frame: Frame) { this.deliver(frame) }
}
