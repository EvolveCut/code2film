// Two-bone IK: a limb (upper arm, lower arm, hand; upper leg, lower leg,
// foot) turned so its end is at a place in the world, as far as it reaches.
//
//   import { reach } from 'code2film/ik.js'
//   reach(bones.rightUpperArm, bones.rightLowerArm, bones.rightHand, place)
//
// The joint between bends the way it already bends, or toward `bend` (a
// direction in the world) when given: a knee forward, an elbow back and out.
// The bones' parents must be where they are to be (their world matrices
// current); the limb's own are current when it returns.

import * as THREE from 'three'

const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3()
const dir = new THREE.Vector3(), side = new THREE.Vector3(), want = new THREE.Vector3(), have = new THREE.Vector3()
const q = new THREE.Quaternion(), w = new THREE.Quaternion()

// Turn a bone, in the world, so that the way from it to `child` is `to` (a unit vector)
function aim(bone, child, to) {
  have.copy(child.getWorldPosition(C)).sub(bone.getWorldPosition(A)).normalize()
  q.setFromUnitVectors(have, to)
  turnTo(bone, q.multiply(bone.getWorldQuaternion(w)))
}

// Give a bone a turn in the world
export function turnTo(bone, world) {
  bone.quaternion.copy(bone.parent.getWorldQuaternion(w).invert().multiply(world))
  bone.updateMatrixWorld(true)
}

// The way from a bone to another, in the world, turned onto it
export function point(bone, child, to) {
  bone.updateWorldMatrix(true, true)
  aim(bone, child, want.copy(to).normalize())
}

export function reach(upper, lower, end, place, bend = null) {
  upper.updateWorldMatrix(true, true)
  upper.getWorldPosition(A)
  lower.getWorldPosition(B)
  const l1 = lower.position.length(), l2 = end.position.length()
  dir.copy(place).sub(A)
  const far = Math.min(Math.max(dir.length(), Math.abs(l1 - l2) + 1e-4), l1 + l2 - 1e-4)
  dir.normalize()
  // Which side the joint goes to: what is asked, else where it is now, off the line to the place
  side.copy(bend ?? B.sub(A))
  side.addScaledVector(dir, -side.dot(dir))
  if (side.lengthSq() < 1e-8) side.set(0, 0, 1).addScaledVector(dir, -dir.z)
  if (side.lengthSq() < 1e-8) side.set(1, 0, 0)
  side.normalize()
  const along = (l1 * l1 - l2 * l2 + far * far) / (2 * far)
  const out = Math.sqrt(Math.max(0, l1 * l1 - along * along))
  const joint = new THREE.Vector3().copy(A).addScaledVector(dir, along).addScaledVector(side, out)
  const tip = new THREE.Vector3().copy(A).addScaledVector(dir, far)
  aim(upper, lower, want.copy(joint).sub(A).normalize())
  aim(lower, end, want.copy(tip).sub(joint).normalize())
}
