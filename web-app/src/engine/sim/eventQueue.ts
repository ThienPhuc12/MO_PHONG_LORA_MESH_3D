interface Entry<T> {
  atMs: number
  phase: number
  sequence: number
  value: T
}

function before<T>(a: Entry<T>, b: Entry<T>) {
  return (a.atMs - b.atMs || a.phase - b.phase || a.sequence - b.sequence) < 0
}

/** Stable binary min-heap. Randomness belongs to the protocol, never to the comparator. */
export class EventQueue<T> {
  private readonly heap: Entry<T>[] = []
  private sequence = 0

  peek() { return this.heap[0] }

  push(atMs: number, value: T, phase = 0) {
    if (!Number.isFinite(atMs) || atMs < 0 || !Number.isInteger(phase)) throw new RangeError('event time or phase')
    const entry = { atMs, phase, sequence: this.sequence++, value }
    const heap = this.heap
    let i = heap.length
    while (i > 0) {
      const parent = (i - 1) >>> 1
      if (!before(entry, heap[parent]!)) break
      heap[i] = heap[parent]!
      i = parent
    }
    heap[i] = entry
  }

  pop() {
    const heap = this.heap
    const result = heap[0]
    const tail = heap.pop()
    if (tail && heap.length) {
      let i = 0
      while (2 * i + 1 < heap.length) {
        let child = 2 * i + 1
        if (child + 1 < heap.length && before(heap[child + 1]!, heap[child]!)) child++
        if (!before(heap[child]!, tail)) break
        heap[i] = heap[child]!
        i = child
      }
      heap[i] = tail
    }
    return result
  }
}
