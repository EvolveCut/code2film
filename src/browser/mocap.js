// Motion onto a figure: a recorded motion (a BVH file, or one animation of a
// glTF file) carried over to bones with VRM's humanoid names (figure.js, or
// a VRM character), whatever the two skeletons' sizes and resting poses.
//
//   import { mocap } from 'code2film/mocap.js'
//   const walk = await mocap('./walk.bvh', hero)                       // in setup
//   const wave = await mocap('./kaykit-everyday.glb', hero, { clip: 'Waving' })
//   const yawn = await mocap('./56_02.bvh', hero, { from: 14.2, to: 18.6 })   // a part of it, in seconds
//   const wave = await action('evolvecut/kaykit-everyday:waving', hero)         // an action of the action packs
//                                  // (code2film actions search …; the packs: --packs or CODE2FILM_PACKS)
//   walk.play(time)                // as recorded, from where the figure's root is
//   walk.step(part)                // its walking cycle in place, part 0..1 of a cycle
//   walk.seconds, walk.cycle       // { seconds, stride, together } or null when it has none:
//                                  // together: the two parts of the cycle where the feet pass each other
//   walk.dispose()                 // the recording taken off the figure (a figure that plays many in turn)
//
// How it is carried over: the body, the head and the feet take the
// recorded bone's turn from its own rest; arms and legs take the recorded
// limb's direction (so a T-pose or A-pose recording fits an arms-down
// figure); the hips are put where the legs hang from the recorded place,
// scaled by the legs' lengths; then each leg is bent by IK so the ankle is
// where the recorded one is, and the feet meet the floor. A recording at
// rest faces +z (BVH and glTF both). A pose is a function of the time asked
// for: nothing is kept between calls.

import * as THREE from 'three'
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { actionOf } from './core.js'
import { point, reach, turnTo } from './ik.js'

// A recorded bone's names, as recordings spell them, lower case, letters and
// digits only, the first found wins: a name means one bone in one family
// and another in the next (CMU's leftshoulder is the collar bone, 100STYLE's
// the upper arm), so the more particular come first. CMU, 100STYLE, KayKit,
// Quaternius, Mixamo
const NAMES = {
  hips: ['hips', 'hip', 'pelvis'], spine: ['spine', 'spine01', 'lowerback', 'chest'], chest: ['spine1', 'spine03', 'chest3', 'chest', 'spine2'], head: ['head'],
  leftUpperArm: ['leftarm', 'leftupperarm', 'upperarml', 'leftshoulder'], leftLowerArm: ['leftforearm', 'leftlowerarm', 'lowerarml', 'leftelbow'], leftHand: ['lefthand', 'handl', 'leftwrist'],
  rightUpperArm: ['rightarm', 'rightupperarm', 'upperarmr', 'rightshoulder'], rightLowerArm: ['rightforearm', 'rightlowerarm', 'lowerarmr', 'rightelbow'], rightHand: ['righthand', 'handr', 'rightwrist'],
  leftUpperLeg: ['leftupleg', 'leftupperleg', 'upperlegl', 'thighl', 'lefthip'], leftLowerLeg: ['leftleg', 'leftlowerleg', 'lowerlegl', 'calfl', 'leftknee'], leftFoot: ['leftfoot', 'footl', 'leftankle'],
  rightUpperLeg: ['rightupleg', 'rightupperleg', 'upperlegr', 'thighr', 'righthip'], rightLowerLeg: ['rightleg', 'rightlowerleg', 'lowerlegr', 'calfr', 'rightknee'], rightFoot: ['rightfoot', 'footr', 'rightankle']
}
const TURNED = ['hips', 'spine', 'chest', 'head']
const LIMBS = [['UpperArm', 'LowerArm', 'Hand'], ['UpperLeg', 'LowerLeg', 'Foot']]
const SIDES = ['left', 'right']

// The recording: { top (what holds its bones), bones, clip }
async function recording(url, name) {
  const got = await fetch(url)
  if (!got.ok) throw new Error(`${url}: ${got.status}`)
  if (!/\.(glb|gltf)$/i.test(new URL(url, location.href).pathname)) {
    const { skeleton, clip } = new BVHLoader().parse(await got.text())
    return { top: skeleton.bones[0], bones: skeleton.bones, clip }
  }
  const gltf = await new GLTFLoader().parseAsync(await got.arrayBuffer(), new URL('.', new URL(url, location.href)).href)
  const clip = gltf.animations.find(a => a.name === name)
  if (!clip) throw new Error(`${url}: no animation called ${name} (it has ${gltf.animations.map(a => a.name).join(', ')})`)
  // Only its bones: its own meshes are never drawn
  const meshes = []
  gltf.scene.traverse(o => { if (o.isMesh || o.isLight || o.isCamera) meshes.push(o) })
  for (const m of meshes) m.removeFromParent()
  const bones = []
  gltf.scene.traverse(o => { if (o.isBone || o.type === 'Object3D' || o.isGroup) bones.push(o) })
  return { top: gltf.scene, bones, clip }
}

export async function mocap(url, figure, { clip: name, from: start = 0, to: end } = {}) {
  const { top, bones: recorded, clip } = await recording(url, name)
  const plain = n => n.toLowerCase().replace(/^mixamorig:?/, '').replace(/[^a-z0-9]/g, '')
  const from = {}
  for (const [bone, spelt] of Object.entries(NAMES)) {
    for (const n of spelt) if (!from[bone]) from[bone] = recorded.find(b => plain(b.name) === n)
    if (!from[bone]) throw new Error(`${url}: no bone for ${bone} (looked for ${spelt.join(', ')})`)
  }
  const { root, bones } = figure
  // The recording stands in the figure's own space: carried by its root, scaled to its legs
  const carrier = new THREE.Group()
  carrier.add(top)
  root.add(carrier)
  root.updateMatrixWorld(true)
  // Each recorded bone's turn at rest, in the carrier's space: what a turn is counted from
  const carrierTurn = carrier.getWorldQuaternion(new THREE.Quaternion())
  const rest = {}
  for (const b of Object.keys(NAMES)) rest[b] = carrierTurn.clone().invert().multiply(from[b].getWorldQuaternion(new THREE.Quaternion())).invert()
  const along = (a, b) => a.getWorldPosition(new THREE.Vector3()).distanceTo(b.getWorldPosition(new THREE.Vector3()))
  const legOf = (set, side) => along(set[`${side}UpperLeg`], set[`${side}LowerLeg`]) + along(set[`${side}LowerLeg`], set[`${side}Foot`])
  const restPose = figure.pose()
  figure.stand()
  root.updateMatrixWorld(true)
  const k = legOf(bones, 'left') / legOf(from, 'left')
  figure.toward(restPose, 1)
  carrier.scale.setScalar(k)
  // A recorded bone's turn now, counted from its rest: what the figure's bone takes
  const turned = b => from[b].getWorldQuaternion(new THREE.Quaternion()).multiply(rest[b])

  const mixer = new THREE.AnimationMixer(top)
  mixer.clipAction(clip).play()
  if (start < 0 || (end ?? clip.duration) > clip.duration + 0.05 || (end ?? clip.duration) <= start) throw new Error(`${url}: ${start}–${end} s is not a part of its ${clip.duration.toFixed(2)} s`)
  // Its time runs from `start` in the recording
  const seconds = Math.min(end ?? clip.duration, clip.duration) - start
  const v = new THREE.Vector3()
  // The recording at a time, standing in the carrier as it was recorded
  const read = time => { mixer.setTime(start + Math.min(Math.max(time, 0), seconds - 1e-4)); carrier.updateMatrixWorld(true) }
  // A recorded bone's place in the carrier's own space, in metres
  const placeOf = bone => carrier.worldToLocal(bone.getWorldPosition(new THREE.Vector3())).multiplyScalar(k)

  // --- Measured once over the recording ----------------------------------------
  const RATE = 30
  const count = Math.max(2, Math.round(seconds * RATE))
  const sampled = [], lows = []
  carrier.position.set(0, 0, 0); carrier.rotation.set(0, 0, 0)
  for (let i = 0; i <= count; i++) {
    read((i / count) * seconds)
    const hips = placeOf(from.hips)
    const ends = ['leftFoot', 'rightFoot', 'leftHand', 'rightHand'].map(b => placeOf(from[b]).sub(hips))
    lows.push(hips.y + Math.min(ends[0].y, ends[1].y))
    sampled.push({ hips, ends })
  }
  // The floor is where the lower foot is most of the time: a foot spends longer on the
  // ground than anywhere else. The lower ankle's heights in 2 cm steps, each step counted with
  // its two neighbours; the lowest step held about as long as the longest is the floor, and
  // the ankle there stands where the figure's does. So a moment through the floor (a roll, a
  // fall) does not lift the take, nor a moment in the air (a jump, a landing that begins
  // above the ground) sink it. A take all in the air (a jump's loop) has its feet put down
  const STEP = 0.02
  const held = new Map()
  for (const v of lows) { const k = Math.round(v / STEP); held.set(k, (held.get(k) ?? 0) + 1) }
  const near = k => (held.get(k - 1) ?? 0) + (held.get(k) ?? 0) + (held.get(k + 1) ?? 0)
  const steps = [...held.keys()].sort((a, b) => a - b)
  const most = Math.max(...steps.map(near))
  const floor = steps.find(k => near(k) >= 0.6 * most) * STEP
  const lift = restAnkle(figure) - floor
  // Which way it faces as it starts, and which way it goes
  read(0)
  const faced = new THREE.Vector3(0, 0, 1).applyQuaternion(turned('hips').premultiply(root.getWorldQuaternion(new THREE.Quaternion()).invert()))
  const cycle = findCycle(sampled, seconds)

  // Put the carrier so the recording at `origin` (a place in it, metres) is at the root, turned by yaw
  function carry(origin, yaw, shift = 0) {
    carrier.rotation.set(0, yaw, 0)
    carrier.position.set(-origin.x, 0, -origin.z).applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw)
    carrier.position.y = lift
    carrier.position.z -= shift
  }

  // The figure takes the pose the recording is in now
  function take() {
    carrier.updateMatrixWorld(true)
    figure.stand()
    root.updateMatrixWorld(true)
    turnTo(bones.hips, turned('hips'))
    // The hips go where the legs hang from the same place: recordings put the hips' own joint elsewhere in the pelvis
    const between = (a, b) => a.getWorldPosition(new THREE.Vector3()).add(b.getWorldPosition(v)).multiplyScalar(0.5)
    const off = between(from.leftUpperLeg, from.rightUpperLeg).sub(between(bones.leftUpperLeg, bones.rightUpperLeg))
    bones.hips.position.copy(root.worldToLocal(bones.hips.getWorldPosition(new THREE.Vector3()).add(off)))
    bones.hips.updateMatrixWorld(true)
    for (const b of TURNED.slice(1)) turnTo(bones[b], turned(b))
    for (const side of SIDES) {
      for (const [upper, lower, end] of LIMBS) {
        const U = bones[side + upper], L = bones[side + lower], E = bones[side + end]
        const u = from[side + upper].getWorldPosition(new THREE.Vector3()), l = from[side + lower].getWorldPosition(new THREE.Vector3()), e = from[side + end].getWorldPosition(new THREE.Vector3())
        point(U, L, l.clone().sub(u))
        point(L, E, e.clone().sub(l))
        if (end === 'Foot') {
          // The ankle as high as the recorded one, and as far from its own hip (hips of another width do not pull the legs in)
          const hip = U.getWorldPosition(new THREE.Vector3())
          const place = new THREE.Vector3(hip.x + e.x - u.x, e.y, hip.z + e.z - u.z)
          reach(U, L, E, place)
          turnTo(E, turned(side + end))
        }
      }
    }
  }

  const yawOf = d => -Math.atan2(d.x, d.z)
  return {
    seconds,
    cycle: cycle && { seconds: cycle.seconds, stride: cycle.stride, together: cycle.together },
    dispose() { carrier.removeFromParent() },
    // As recorded: it starts at the figure's root facing +z, and goes where it went
    play(time) {
      read(time)
      carry(sampled[0].hips, yawOf(faced))
      take()
    },
    // The walking cycle in place: part 0..1 of a cycle; the way it went is +z
    step(part) {
      if (!cycle) throw new Error(`${url}: no walking cycle found in it`)
      const u = part - Math.floor(part)
      const pose = at => {
        read(cycle.from + at * cycle.seconds)
        carry(cycle.start, yawOf(cycle.way), at * cycle.stride)
        take()
      }
      pose(u)
      // Its end is led back into its start
      const SEAM = 0.18
      if (u > 1 - SEAM) {
        const end = figure.pose()
        pose(u - 1)
        const start = figure.pose()
        figure.toward(end, 1)
        figure.toward(start, (u - (1 - SEAM)) / SEAM)
      }
    }
  }
}

// An action of the action packs by its name (<pack id>:<clip id>): the host says
// where its motion is and which part of it (core.js actionOf: code2film's
// server, or the table EvolveCut mounts a clip with)
export async function action(ref, figure) {
  const a = await actionOf(ref)
  return mocap(a.url, figure, { clip: a.clip, ...(a.from !== undefined ? { from: a.from, to: a.to } : {}) })
}

// The height of the figure's ankle above its floor, at rest
function restAnkle({ root, bones, stand, pose, toward }) {
  const kept = pose()
  stand()
  root.updateMatrixWorld(true)
  const y = root.worldToLocal(bones.leftFoot.getWorldPosition(new THREE.Vector3())).y
  toward(kept, 1)
  return y
}

// Two moments about a cycle apart where the body is the same and moving the same way
function findCycle(sampled, seconds) {
  const n = sampled.length - 1, rate = n / seconds
  const apart = (i, j) => sampled[i].ends.reduce((sum, e, k) => sum + e.distanceToSquared(sampled[j].ends[k]), 0)
  let best = null
  for (let i = Math.round(n * 0.05); i < n; i++) {
    for (let j = i + Math.round(0.7 * rate); j <= Math.min(n - 2, i + Math.round(1.7 * rate)); j++) {
      const off = apart(i, j) + apart(i + 2, j + 2)
      if (!best || off < best.off) best = { i, j, off }
    }
  }
  if (!best) return null
  const start = sampled[best.i].hips, way = sampled[best.j].hips.clone().sub(start).setY(0)
  const stride = way.length()
  // Hardly going anywhere: not a walk
  if (stride < 0.3 || best.off > 0.05) return null
  way.normalize()
  // The two parts of the cycle where one foot passes the other: where a walk can begin and end without a foot left out
  const ahead = i => sampled[i].ends[0].clone().sub(sampled[i].ends[1]).dot(way)
  const together = []
  for (let i = best.i; i < best.j; i++) {
    const a = ahead(i), b = ahead(i + 1)
    if (a === 0 || a * b < 0) together.push((i + a / (a - b) - best.i) / (best.j - best.i))
  }
  if (together.length < 2) return null
  return { from: (best.i / n) * seconds, seconds: ((best.j - best.i) / n) * seconds, start, way, stride, together: together.slice(0, 2) }
}
