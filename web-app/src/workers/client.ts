import type { SimConfig, SimInput } from '../engine/sim'
import type { SimulationCommand, SimulationReply } from './session'

export type EventBatch = Extract<SimulationReply, { type: 'EVENTS' }>

/** One isolated instance per comparison pane. Drive tick from the existing render loop. */
export class SimulationClient {
  private ready = false
  private pulling = false

  constructor(
    config: SimConfig,
    onEvents: (batch: EventBatch) => void,
    onError: (message: string) => void,
    private readonly worker = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' }),
  ) {
    worker.onmessage = ({ data }: MessageEvent<SimulationReply>) => {
      if (data.type === 'READY') this.ready = true
      else if (data.type === 'EVENTS') {
        this.pulling = false
        onEvents(data)
      } else if (data.type === 'ERROR') {
        if (data.command === 'ADVANCE') this.pulling = false
        onError(data.message)
      }
    }
    worker.onerror = (error) => {
      this.ready = false
      onError(error.message)
    }
    this.post({ type: 'INIT', config })
  }

  private post(command: SimulationCommand) {
    this.worker.postMessage(command)
  }

  schedule(input: SimInput, atMs?: number) {
    this.post({ type: 'SCHEDULE', input, atMs })
  }

  tick(untilMs: number, inspectId?: number) {
    if (!this.ready || this.pulling) return false
    this.pulling = true
    this.post({ type: 'ADVANCE', untilMs, ...(inspectId !== undefined ? { inspectId } : {}) })
    return true
  }

  dispose() {
    this.ready = false
    this.worker.terminate()
  }
}
