import type { Camera, Vector3 } from 'three'
import type { Side, Pair } from './match'
type Rig = { object: Camera; target: Vector3 }
export function copyPose(source: Rig, dest: Rig) {
  dest.target.copy(source.target)
  dest.object.position.copy(source.object.position)
  dest.object.quaternion.copy(source.object.quaternion)
  dest.object.up.copy(source.object.up)
  dest.object.updateMatrixWorld()
}
/** Each camera keeps its own projection and renderer. Only the interacting orbit supplies the pose. */
export class OrbitSync {
  manual = false
  rigs: Partial<Pair<Rig>> = {}
  driver?: Side
  attach(side: Side, rig: Rig) {
    this.rigs[side] = rig
    return () => {
      delete this.rigs[side]
      if (this.driver === side) this.driver = undefined
    }
  }
  move(side: Side) {
    const source = this.rigs[side],
      other = this.rigs[side === 'A' ? 'B' : 'A']
    if (this.driver === side && source && other) copyPose(source, other)
  }
}
