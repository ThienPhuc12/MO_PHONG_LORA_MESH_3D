import type { ProtocolContext } from '../protocols/common'
import type { QueueName } from './types'
import { finite, integer } from '../rf/validation'

interface Task {
  messageId: number
  enqueued: number
  run: () => void
}

/** Finite waiting FIFO in front of a fixed number of simulated workers. */
export class TaskQueue {
  private active = 0
  private readonly pending: Task[] = []
  constructor(
    private readonly ctx: ProtocolContext,
    private readonly name: QueueName,
    private readonly capacity: number,
    private readonly serviceMs: number,
    private readonly workers = 1,
  ) {
    integer(name + ' capacity', capacity, 0, 65535)
    finite(name + ' serviceMs', serviceMs, 0)
    integer('workers', workers, 1, 65535)
  }
  snapshot() {
    return {
      name: this.name,
      active: this.active,
      workers: this.workers,
      pending: this.pending.length,
      capacity: this.capacity,
    }
  }
  submit(messageId: number, run: () => void) {
    const task = { messageId, enqueued: this.ctx.now(), run }
    if (this.active < this.workers) this.start(task)
    else if (this.pending.length < this.capacity) this.pending.push(task)
    else this.ctx.emit({ type: 'QUEUE_DROP', queue: this.name, messageId })
  }
  private start(task: Task) {
    this.active++
    this.ctx.emit({
      type: 'WORK_START',
      queue: this.name,
      messageId: task.messageId,
      waitMs: this.ctx.now() - task.enqueued,
    })
    this.ctx.defer(this.serviceMs, () => {
      this.active--
      const next = this.pending.shift()
      if (next) this.start(next)
      task.run()
    })
  }
}
