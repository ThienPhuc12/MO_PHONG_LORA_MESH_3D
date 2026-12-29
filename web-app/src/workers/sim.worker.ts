import { createLayout, type LayoutRequest } from '../engine/sim/preview'
import { WorkerSession, type SimulationCommand, type SimulationReply } from './session'

let session: WorkerSession | undefined

function dispatch(command: SimulationCommand): SimulationReply {
  if (command.type === 'INIT') {
    session = new WorkerSession(command.config)
    return { type: 'READY', nowMs: 0 }
  }
  if (command.type === 'RESET') {
    session = undefined
    return { type: 'RESET', nowMs: 0 }
  }
  if (!session) throw new Error('INIT required')
  if (command.type === 'SCHEDULE') {
    session.schedule(command.atMs ?? session.nowMs, command.input)
    return { type: 'SCHEDULED', nowMs: session.nowMs }
  }
  if (command.type === 'ADVANCE') return session.advance(command.untilMs, command.limit, command.inspectId)
  throw new RangeError('Unknown worker command')
}

self.onmessage = ({ data }: MessageEvent<LayoutRequest | SimulationCommand>) => {
  try {
    self.postMessage('type' in data ? dispatch(data) : createLayout(data))
  } catch (error) {
    self.postMessage({
      type: 'ERROR',
      command: data && typeof data === 'object' && 'type' in data ? data.type : undefined,
      message: String(error),
    } satisfies SimulationReply)
  }
}
