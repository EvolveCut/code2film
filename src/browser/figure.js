// A figure to block a scene out with: a mannequin whose bones carry VRM's
// humanoid names, so what poses it (ik.js, mocap.js, a scene's own code)
// poses a VRM character the same way. Left is +x, it faces +z, it stands on
// y = 0; at rest every bone's turn is none, arms down.
//
//   import { mannequin } from 'code2film/figure.js'
//   const hero = mannequin(material, 'hero')
//   scene.add(hero.root); hero.bones.head …

import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

// name: [parent, x, y, z] in metres from the parent
const BONES = {
  hips: [null, 0, 0.92, 0], spine: ['hips', 0, 0.1, 0], chest: ['spine', 0, 0.16, 0], head: ['chest', 0, 0.34, 0],
  leftUpperArm: ['chest', 0.22, 0.24, 0], leftLowerArm: ['leftUpperArm', 0, -0.28, 0], leftHand: ['leftLowerArm', 0, -0.26, 0],
  rightUpperArm: ['chest', -0.22, 0.24, 0], rightLowerArm: ['rightUpperArm', 0, -0.28, 0], rightHand: ['rightLowerArm', 0, -0.26, 0],
  leftUpperLeg: ['hips', 0.1, -0.04, 0], leftLowerLeg: ['leftUpperLeg', 0, -0.42, 0], leftFoot: ['leftLowerLeg', 0, -0.4, 0],
  rightUpperLeg: ['hips', -0.1, -0.04, 0], rightLowerLeg: ['rightUpperLeg', 0, -0.42, 0], rightFoot: ['rightLowerLeg', 0, -0.4, 0]
}

export function mannequin(material, name = 'figure') {
  const root = new THREE.Group(); root.name = name
  const bones = {}
  for (const [bone, [parent, x, y, z]] of Object.entries(BONES)) {
    const b = new THREE.Group(); b.name = bone; b.position.set(x, y, z)
    ;(parent ? bones[parent] : root).add(b)
    bones[bone] = b
  }
  const flesh = (bone, geo, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(geo, material); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; bones[bone].add(m)
  }
  const limb = (bone, length, r) => flesh(bone, new THREE.CapsuleGeometry(r, length - r * 2, 8, 20), 0, -length / 2, 0)
  flesh('hips', new RoundedBoxGeometry(0.34, 0.22, 0.2, 4, 0.07), 0, 0.02, 0)
  flesh('chest', new RoundedBoxGeometry(0.38, 0.44, 0.22, 4, 0.09), 0, 0.06, 0)
  flesh('head', new THREE.CylinderGeometry(0.05, 0.05, 0.1, 16), 0, -0.02, 0)
  flesh('head', new THREE.SphereGeometry(0.125, 32, 20), 0, 0.14, 0)
  // which way it faces
  flesh('head', new RoundedBoxGeometry(0.1, 0.04, 0.06, 2, 0.015), 0, 0.14, 0.11)
  for (const side of ['left', 'right']) {
    limb(`${side}UpperArm`, 0.28, 0.055); limb(`${side}LowerArm`, 0.26, 0.048)
    flesh(`${side}Hand`, new THREE.SphereGeometry(0.055, 20, 12), 0, -0.04, 0)
    limb(`${side}UpperLeg`, 0.42, 0.075); limb(`${side}LowerLeg`, 0.4, 0.06)
    flesh(`${side}Foot`, new RoundedBoxGeometry(0.1, 0.07, 0.25, 3, 0.03), 0, -0.035, 0.06)
  }
  const names = Object.keys(BONES)
  const hipsAt = new THREE.Vector3(...BONES.hips.slice(1))

  // Standing at rest
  function stand() {
    for (const b of names) bones[b].quaternion.identity()
    bones.hips.position.copy(hipsAt)
  }
  // The pose it is in, to keep and to mix: where the hips are, and every bone's turn
  const pose = () => ({ hips: bones.hips.position.clone(), turns: names.map(b => bones[b].quaternion.clone()) })
  // Put it k of the way from where it is to a kept pose; `only`: just these bones (a wave over legs that stand)
  function toward(kept, k, only = null) {
    if (k <= 0) return
    if (!only || only.includes('hips')) bones.hips.position.lerp(kept.hips, k)
    names.forEach((b, i) => { if (!only || only.includes(b)) bones[b].quaternion.slerp(kept.turns[i], k) })
  }
  return { root, bones, stand, pose, toward }
}
