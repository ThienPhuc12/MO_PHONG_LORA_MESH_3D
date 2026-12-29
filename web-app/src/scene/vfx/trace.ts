import type { SimEvent } from '../../engine/sim'

/** A send without a reception has no observed final hop. */
export function observedPath(event: SimEvent): readonly number[] {
  return event.trace ?? (event.nodeId == null ? [] : [event.nodeId])
}
