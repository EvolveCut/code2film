// What the figures do, as data: a scene keeps its acts in its data
// (ctx.data.acts) and the actions they name in ctx.data.recorded (a short
// name → an action of the packs, <pack id>:<clip id>, or a file beside the
// scene, ./walk.bvh), and plays them on its figures:
//
//   import { cast } from 'code2film/acts.js'
//   const perform = await cast(s, ctx, [hero])   // in setup, once the figures are on the stage s
//   perform(t)                                   // in draw, first thing (before shoot)
//
// A figure's id is its root's name (mannequin(material, 'hero')). An act:
//   from, to  seconds; or a moment of the walks:
//             { near: <object id>, plus }   when the walking figure comes nearest the object (on the ground)
//             { after: <an act's name>, plus }   when that act ends: a walk when it arrives, an act at its `to`
//   who       the figure's id (none: the first figure)
//   name      to time other acts after this one
//   ramp      how long it takes to come and to go, seconds (0.45; a look 0.7)
// and one of:
//   walk      points on the ground [x, z], walked with the recorded action `as`
//             at the pace it was recorded (`pace`: times that); a walk begins
//             and ends where the feet pass each other, in whole steps, easing in
//             and out over RAMP seconds; it ends when it arrives, or at `to` when it
//             has one (its pace then what gets it there: PACE times the recorded at
//             most either way). It walks on what
//             is under it (steps, a ramp, a platform: up STEP metres at a step, down
//             any way), from the height the walk before left it at
//   clip      an action played where the figure stands, from `from` to `to` (no
//             `to`: on to the end, its last pose held); `only: "upper"` above the
//             hips, over legs that go on as they were; `turn` (degrees) turns the
//             figure on the spot for it; over a walk it takes the body while the
//             walk carries it on (a jump in a run)
//   leap      a height in metres: the figure leaves the ground at `from`, is that
//             high halfway, lands at `to`
//   reach     an object's id, `with` the "left" or "right" hand (IK)
//   hold      an object's id, `with` "left", "right" or "both": from `from` it goes
//             where the hand goes (both: between the hands, turned with the
//             figure), as it was when taken; let go at `to`, it stays where it was
//             let go (no `to`: held to the end). The hand must be on it when it
//             takes it (a reach that ends there): GRIP metres off is an error
//   look      an object's id the head turns to, as far as a neck goes
//   ride      an object's id (a seat: an empty object in a car, a lift): from `from`
//             to `to` (none: to the end) the figure's root is there, moving and
//             turning with it; a sitting `clip` over it seats it
// An object's own act (no `who`):
//   move      an object's id, along `path`: points [x, z] (its height kept) or
//             [x, y, z], at `speed` metres a second, coming up to it and down
//             from it over `ramp` seconds (1.5); it faces the way it goes (its
//             +z), and keeps its turn when it only goes up or down (a lift).
//             It ends when it arrives; before its first move an object is at
//             the start of it
// The figures are posed in their order: one reaching for another (a handshake)
// comes after it. A frame is a function of t: nothing is kept between frames
// but what the acts work out once (their times, where each held thing is taken).
//
// The objects' keys of the data (ctx.data.objects, keys.js) are put first each frame. The camera
// mounts a person placed (ctx.data.mounts: [{ name, on?, eye, look, fov }], eye and look in the
// `on` object's own place and turn) are made in it as named cameras that go with it, and made
// again when the data's mounts change (a person places or takes one off while the page stays).
// ctx.data.speed, [{ at, rate }] by the clip's seconds, runs the scene's time slower or faster
// (rate 0.25: four times slower), eased from key to key: the acts and the objects' keys go by
// the scene's time, the camera (shots.js) by the clip's. The acts given out are in the clip's seconds.
//
// What a scene casts registers here, so its host can give the acts with their
// times worked out (core.js objects().acts: EvolveCut's timeline of a 3D clip).

import * as THREE from 'three'
import { reach } from './ik.js'
import { keyed } from './keys.js'
import { action, mocap } from './mocap.js'

const clamp01 = v => Math.min(1, Math.max(0, v))
const smooth = u => { u = clamp01(u); return u * u * u * (u * (u * 6 - 15) + 10) }
// How much of an act is on at t: it comes and goes over `ramp` seconds (no `to`: it stays;
// one on from the clip's start is there from the first frame, not coming)
const weight = (a, t, ramp = a.ramp ?? 0.45) => (a.from <= 0 ? 1 : smooth((t - a.from) / ramp)) * (a.to === undefined ? 1 : smooth((a.to - t) / ramp))

// A path on the ground: its length, and the place and heading s metres along it
function path(points) {
  const at = [0]
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]))
  const length = at.at(-1)
  const place = s => {
    s = Math.min(length, Math.max(0, s))
    let i = 1
    while (i < points.length - 1 && at[i] < s) i++
    const k = (s - at[i - 1]) / (at[i] - at[i - 1] || 1)
    return [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * k, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * k]
  }
  // The heading looks a little behind and ahead, so a corner is turned, not snapped
  const heading = s => {
    const a = place(s - 0.5), b = place(s + 0.5)
    return Math.atan2(b[0] - a[0], b[1] - a[1])
  }
  return { length, place, heading }
}

// A walk's easing in and out, seconds
const RAMP = 0.5
const UPPER = ['spine', 'chest', 'head', 'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand']
// How close a moment of the walks must come to what it is timed by, and a hand to what it takes, metres
const NEAR = 1.5, GRIP = 0.2
// The moments the walks are looked at to find one, seconds apart
const MOMENT = 1 / 60
// The highest a walk steps up, how far apart its ground is felt along it, and how far
// the height is smoothed either side (a flight of steps walked as a slope), metres
const STEP = 0.45, FEEL = 0.05, EVEN = 0.25
// How much faster or slower than recorded a walk timed to arrive may go
const PACE = 2
// What is measured wrong at a moment (faults): a foot this far into what is under it, a hand this
// far from what it reaches for once the reach is at its full, metres; a mannequin's sole under its ankle
const SINK = 0.1, SHORT = 0.12, SOLE = 0.07
// A mannequin's chest above its feet, metres: what a walk feels for going through things; the
// least time a walk is through something to count (a graze of a door's edge is not), seconds; how
// far above a sole a foot counts as inside something (a walk's feet go a little into a slope or a
// step, its legs not fitted to them)
const CHEST = 1.25, CROSSING = 0.06, WITHIN = 0.12

// Going `length` metres at `speed`, coming up to it and down from it over `ramp`
// seconds: how long it lasts, and how far along and how much of its speed `since` seconds in
function going(length, speed, ramp) {
  const lasts = length / speed + ramp
  const at = since => {
    const u = Math.min(lasts, Math.max(0, since)), left = lasts - u
    if (u < ramp) return { along: (speed * u * u) / (2 * ramp), pace: u / ramp }
    if (left < ramp) return { along: length - (speed * left * left) / (2 * ramp), pace: left / ramp }
    return { along: speed * (u - ramp / 2), pace: 1 }
  }
  return { lasts, at }
}

// A walk in time: at the recorded pace, in a whole number of steps, easing in and out
function walking(a, clip) {
  const way = path(a.walk), { cycle } = clip
  if (!cycle) throw new Error(`${a.as} has no walking cycle: walk with an action that travels`)
  const steps = Math.max(1, Math.round((2 * way.length) / cycle.stride))
  const stride = (2 * way.length) / steps
  const recorded = stride / cycle.seconds
  let speed = recorded * (a.pace ?? 1)
  if (a.to !== undefined) {
    // Timed to arrive: the pace that gets it there at `to`
    const lasts = a.to - a.from - RAMP
    const pace = lasts > 0 ? way.length / lasts / recorded : Infinity
    if (pace > PACE || pace < 1 / PACE) throw new Error(`a walk of ${way.length.toFixed(1)} m from ${a.from.toFixed(2)} to ${a.to.toFixed(2)} s needs ${pace.toFixed(2)} times its recorded pace (${(1 / PACE).toFixed(1)}–${PACE}): give it more or less time, a shorter or longer way, or a faster action (a run)`)
    speed = recorded * pace
  }
  return { ...a, ...way, ...going(way.length, speed, RAMP), part: along => cycle.together[0] + along / stride }
}

// An object's move in time: along its path in 3D, at its speed, easing in and out
const MOVE_RAMP = 1.5
function moving(a) {
  if (!Array.isArray(a.path) || a.path.length < 2) throw new Error(`move ${a.move}: a path of two points or more`)
  if (!(a.speed > 0)) throw new Error(`move ${a.move}: a speed in metres a second`)
  const points = a.path.map(p => new THREE.Vector3(...(p.length === 2 ? [p[0], NaN, p[1]] : p)))
  const at = [0]
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + Math.hypot(points[i].x - points[i - 1].x, (points[i].y - points[i - 1].y) || 0, points[i].z - points[i - 1].z))
  const length = at.at(-1)
  // The point s metres along (a height that is NaN: the object's own)
  const place = s => {
    s = Math.min(length, Math.max(0, s))
    let i = 1
    while (i < points.length - 1 && at[i] < s) i++
    return points[i - 1].clone().lerp(points[i], (s - at[i - 1]) / (at[i] - at[i - 1] || 1))
  }
  // The way it faces on the ground, a little behind and ahead (null: it only goes up or down there)
  const heading = s => {
    const a = place(s - 1), b = place(s + 1)
    return Math.hypot(b.x - a.x, b.z - a.z) < 1e-3 ? null : Math.atan2(b.x - a.x, b.z - a.z)
  }
  return { ...a, length, place, heading, ...going(length, a.speed, a.ramp ?? MOVE_RAMP) }
}

// The figure k of the way into what `move` makes of it (`only`: just those bones)
function mix(figure, k, move, only = null) {
  if (k <= 0) return
  const before = figure.pose()
  move()
  const after = figure.pose()
  figure.toward(before, 1)
  figure.toward(after, k, only)
  figure.root.updateMatrixWorld(true)
}

// The scene's time from the clip's: the integral of a rate eased from key to key (smoothest
// step, whose integral is u⁶ − 3u⁵ + 2.5u⁴), and back (by halving, the time only going forward)
const SLOWEST = 0.02
function clock(keys) {
  if (!keys?.length) return { at: t => t, back: s => s }
  for (const k of keys) {
    if (!Number.isFinite(k.at) || !(k.rate >= SLOWEST)) throw new Error(`speed: each key an at and a rate of ${SLOWEST} or more (${JSON.stringify(k)})`)
  }
  const ks = [...keys].sort((a, b) => a.at - b.at)
  const eased = u => u ** 6 - 3 * u ** 5 + 2.5 * u ** 4
  // The scene's time at each key
  const sums = [ks[0].rate * ks[0].at]
  for (let i = 1; i < ks.length; i++) sums.push(sums[i - 1] + (ks[i].at - ks[i - 1].at) * (ks[i - 1].rate + (ks[i].rate - ks[i - 1].rate) * 0.5))
  const at = t => {
    if (t <= ks[0].at) return ks[0].rate * t
    const i = ks.findLastIndex(k => k.at <= t)
    if (i === ks.length - 1) return sums[i] + ks[i].rate * (t - ks[i].at)
    const h = ks[i + 1].at - ks[i].at, u = (t - ks[i].at) / h
    return sums[i] + h * (ks[i].rate * u + (ks[i + 1].rate - ks[i].rate) * eased(u))
  }
  const back = s => {
    let lo = Math.min(0, s / SLOWEST) - 1, hi = Math.max(0, s / SLOWEST) + 1
    for (let n = 0; n < 60; n++) { const mid = (lo + hi) / 2; if (at(mid) < s) lo = mid; else hi = mid }
    return (lo + hi) / 2
  }
  return { at, back }
}

const casts = (window.__sfCasts = window.__sfCasts ?? [])

export async function cast(stage, ctx, figures) {
  const byId = new Map(figures.map(f => [f.root.name, { figure: f, clips: {} }]))
  // An act without `who` is the first figure's (none: a scene of moving objects only)
  const first = figures[0]?.root.name
  const whoOf = a => a.who ?? first
  const castOf = a => {
    const c = byId.get(whoOf(a))
    if (!c) throw new Error(`an act is by ${a.who}, and no figure has that id (${[...byId.keys()].join(', ')})`)
    return c
  }
  // The camera mounts a person placed, each a named camera in what it is on (none: in the scene),
  // made again for the data's whenever they change
  let mountsOf = null, made = []
  const placeMounts = () => {
    if (ctx.data.mounts === mountsOf) return
    for (const cam of made) cam.removeFromParent()
    made = []
    for (const m of ctx.data.mounts ?? []) {
      const cam = new THREE.PerspectiveCamera(m.fov, 16 / 9, 0.05, 500)
      cam.name = m.name
      cam.position.fromArray(m.eye)
      cam.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(...m.eye), new THREE.Vector3(...m.look), new THREE.Vector3(0, 1, 0)))
      const on = m.on ? stage.object(m.on) : stage.scene
      if (!on) throw new Error(`the camera mount ${m.name} is on ${m.on}, which is not there`)
      on.add(cam)
      made.push(cam)
    }
    mountsOf = ctx.data.mounts
  }
  placeMounts()
  // Each figure's actions: those its acts name
  const recorded = ctx.data.recorded ?? {}
  for (const a of ctx.data.acts ?? []) {
    const c = castOf(a)
    for (const name of [a.as, a.clip]) {
      if (!name || c.clips[name]) continue
      const ref = recorded[name]
      if (!ref) throw new Error(`the acts name ${name}, which recorded has not`)
      c.clips[name] = await (ref.startsWith('.') ? mocap(ref, c.figure) : action(ref, c.figure))
    }
  }

  const object = id => {
    const o = stage.object(id)
    if (!o) throw new Error(`the acts name an object that is not there: ${id}`)
    return o
  }
  const placeOf = id => object(id).getWorldPosition(new THREE.Vector3())
  // An object's place and turn in the world, and an object put at one
  const worldOf = id => { const o = object(id); o.updateMatrixWorld(true); return o.matrixWorld.clone() }
  const putAt = (id, world) => {
    const o = object(id)
    o.parent.updateMatrixWorld(true)
    o.parent.matrixWorld.clone().invert().multiply(world).decompose(o.position, o.quaternion, o.scale)
    o.updateMatrixWorld(true)
  }

  // The acts with their times in seconds, their walks worked out, and what is held
  // (each held object where setup put it, its holds in time order), once for the acts
  let timedOf = null, timed = null
  // The objects' keys, worked out once for the data's
  let keysOf = null, keys = null
  function timing(acts) {
    if (ctx.data.objects !== keysOf) { keys = keyed(stage, ctx.data.objects); keysOf = ctx.data.objects; timedOf = null }
    if (timedOf === acts) return timed
    timedOf = null
    const named = new Map(acts.filter(a => a.name).map(a => [a.name, a]))
    const done = new Map(), busy = new Set()
    const resolve = a => {
      if (done.has(a)) return done.get(a)
      if (busy.has(a)) throw new Error('the acts are timed by each other in a circle')
      busy.add(a)
      const r = { ...a, who: a.move ? undefined : whoOf(a), from: second(a.from, a), to: second(a.to, a) }
      busy.delete(a)
      if (r.leap && r.to === undefined) throw new Error('a leap needs a to: when it lands')
      const w = worked(r, a)
      done.set(a, w)
      return w
    }
    // A walk or a move worked out in time; any other act as it is
    function worked(r, a) {
      if (r.walk) return walking(r, castOf(a).clips[a.as])
      if (r.move) return moving(r)
      return r
    }
    const end = a => (a.walk || a.move ? a.from + a.lasts : a.to)
    function second(v, by) {
      if (v === undefined || typeof v === 'number') return v
      if (v.after) {
        const a = named.get(v.after)
        if (!a) throw new Error(`an act is timed after "${v.after}", and no act has that name`)
        const e = end(resolve(a))
        if (e === undefined) throw new Error(`an act is timed after "${v.after}", which never ends: give it a to`)
        return e + (v.plus ?? 0)
      }
      if (v.near) return nearest(v.near, whoOf(by), acts.filter(a => a.walk && whoOf(a) === whoOf(by)).map(resolve)) + (v.plus ?? 0)
      throw new Error(`an act's time is a second, { near } or { after }, not ${JSON.stringify(v)}`)
    }
    // Each held object as setup left it, before it is first taken (an object a moment is timed by too)
    const home = new Map()
    for (const a of acts) if (a.hold && !home.has(a.hold)) home.set(a.hold, worldOf(a.hold))
    // Each moved object as setup left it: its height and turn, where its path keeps them
    const stays = new Map()
    for (const a of acts) if (a.move && !stays.has(a.move)) stays.set(a.move, worldOf(a.move))
    function nearest(id, who, walks) {
      const p = new THREE.Vector3().setFromMatrixPosition(home.get(id) ?? worldOf(id))
      let best = null
      for (const w of walks) {
        for (let u = 0; u <= w.lasts; u += MOMENT) {
          const [x, z] = w.place(w.at(u).along)
          const d = Math.hypot(x - p.x, z - p.z)
          if (!best || d < best.d) best = { d, t: w.from + u }
        }
      }
      if (!best) throw new Error(`an act of ${who} is timed near ${id}, and ${who} never walks`)
      if (best.d > NEAR) throw new Error(`an act of ${who} is timed near ${id}, and no walk of ${who} comes within ${NEAR} m of it (nearest ${best.d.toFixed(1)} m, at ${best.t.toFixed(2)} s)`)
      return best.t
    }
    const list = acts.map(resolve)
    for (const a of list) if (a.move && keys.ids.includes(a.move)) throw new Error(`${a.move} has keys in objects and is moved by the acts: one or the other`)
    // Each figure's acts and walks, and where it was put, to stand at when no walk has begun
    const of = new Map([...byId].map(([id, c]) => {
      const mine = list.filter(a => a.who === id && !a.move)
      return [id, { ...c, list: mine, walks: mine.filter(a => a.walk), put: { position: c.figure.root.position.clone(), turn: c.figure.root.rotation.y } }]
    }))
    // Each walk's ground, in the order of its figure's walks: each from the height the one before left it at
    const ground = underfoot(list)
    for (const c of of.values()) {
      let high = c.put.position.y
      for (const w of [...c.walks].sort((a, b) => a.from - b.from)) {
        w.height = ground(w, high)
        high = w.height(w.length)
      }
    }
    // What each walk goes through, felt along it every moment at chest height (a wall is crossed
    // in less time than the scene is posed apart): [{ who, what, from, to }] in the scene's seconds
    const crossed = []
    for (const [id, c] of of) {
      for (const w of c.walks) {
        let run = null
        for (let u = 0; u <= w.lasts + MOMENT / 2; u += MOMENT) {
          keys.put(w.from + u)
          const { along } = w.at(u), [x, z] = w.place(along)
          const what = stage.inside?.(figures.map(f => f.root), new THREE.Vector3(x, w.height(along) + CHEST, z))
          if (what && run?.what === what) run.to = w.from + u
          else {
            if (run && run.to - run.from >= CROSSING) crossed.push(run)
            run = what ? { who: id, what, from: w.from + u, to: w.from + u } : null
          }
        }
        if (run && run.to - run.from >= CROSSING) crossed.push(run)
      }
    }
    timed = { crossed, list, of, holds: list.filter(a => a.hold).sort((a, b) => a.from - b.from), home, stays, moves: list.filter(a => a.move) }
    // Each hold in turn: the hand where the object lies when it takes it, and where it lets it go
    for (const h of timed.holds) {
      keys.put(h.from)
      go(h.from)
      lie(h.from)
      everyone(h.from)
      const grip = hands(h)
      const box = new THREE.Box3().setFromObject(object(h.hold))
      for (const p of grip.at) {
        const off = box.distanceToPoint(p)
        if (off > GRIP) throw new Error(`${h.who} holds ${h.hold} at ${h.from.toFixed(2)} s: the hand is ${off.toFixed(2)} m from it (reach it first, until the hold begins)`)
      }
      h.grip = grip.matrix.invert().multiply(worldOf(h.hold))
      if (h.to === undefined) continue
      keys.put(h.to)
      go(h.to)
      lie(h.to)
      everyone(h.to)
      h.left = hands(h).matrix.multiply(h.grip)
    }
    keys.put(posed)
    timedOf = acts
    return timed
  }

  // What the walks were laid on (underfoot): what a foot is measured against
  let ground = []
  // What walks feel under them: every mesh of the stage but the figures and what the acts
  // take or move. ground(walk, from) is the walk's height s metres along it, starting at `from`
  function underfoot(list) {
    const away = new Set([...figures.map(f => f.root), ...list.filter(a => a.hold || a.move).map(a => object(a.hold ?? a.move))])
    const solid = []
    stage.scene.traverse(o => {
      for (let p = o; p; p = p.parent) if (away.has(p)) return
      if (o.isMesh && o.visible) solid.push(o)
    })
    stage.scene.updateMatrixWorld(true)
    const ray = new THREE.Raycaster()
    const down = new THREE.Vector3(0, -1, 0)
    ground = solid
    return (w, from) => {
      const n = Math.max(1, Math.ceil(w.length / FEEL))
      const felt = [from]
      for (let i = 1; i <= n; i++) {
        const [x, z] = w.place((i / n) * w.length), was = felt[i - 1]
        ray.set(new THREE.Vector3(x, was + STEP, z), down)
        ray.far = STEP + 100
        const hit = ray.intersectObjects(solid, false)[0]
        felt.push(hit ? hit.point.y : was)
      }
      // Even: the mean of what is felt within EVEN either side
      const reach = Math.round(EVEN / (w.length / n))
      const even = felt.map((_, i) => {
        const part = felt.slice(Math.max(0, i - reach), i + reach + 1)
        return part.reduce((a, b) => a + b, 0) / part.length
      })
      return along => {
        const u = Math.min(n, Math.max(0, (along / (w.length || 1)) * n)), i = Math.min(n - 1, Math.floor(u))
        return even[i] + (even[i + 1] - even[i]) * (u - i)
      }
    }
  }

  // The hand that holds, or the two: the middle of each (a mannequin's hand is a ball a
  // little below its bone), and one place and turn for them (both: between them, turned as the figure is)
  function hands(h) {
    const { figure } = byId.get(h.who), { bones } = figure
    const at = (h.with === 'both' ? ['left', 'right'] : [h.with]).map(side => bones[`${side}Hand`].localToWorld(new THREE.Vector3(0, -0.04, 0)))
    if (h.with !== 'both') return { at, matrix: bones[`${h.with}Hand`].matrixWorld.clone() }
    const middle = at[0].clone().add(at[1]).multiplyScalar(0.5)
    return { at, matrix: new THREE.Matrix4().compose(middle, figure.root.getWorldQuaternion(new THREE.Quaternion()), new THREE.Vector3(1, 1, 1)) }
  }
  // Every moved object where its move under way puts it at t (before its first: at the start of it)
  function go(t) {
    for (const [id, home] of timed.stays) {
      const mine = timed.moves.filter(a => a.move === id)
      const m = mine.findLast(a => t >= a.from) ?? mine[0]
      const { along } = m.at(t - m.from)
      const at = m.place(along), facing = m.heading(along)
      const was = { at: new THREE.Vector3(), turn: new THREE.Quaternion(), size: new THREE.Vector3() }
      home.decompose(was.at, was.turn, was.size)
      if (Number.isNaN(at.y)) at.y = was.at.y
      const turn = facing === null ? was.turn : new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), facing)
      putAt(id, new THREE.Matrix4().compose(at, turn, was.size))
    }
  }
  // Every held object where it lies at t: where it was let go last, else where setup put it.
  // One with keys is where they put it before it is first taken, and after it is let go
  // when it has keys from then on (a ball thrown: in flight from the hand)
  function lie(t) {
    for (const [id, home] of timed.home) {
      const keyed = keys.ids.includes(id)
      let world = keyed ? null : home
      for (const h of timed.holds) if (h.hold === id && h.left && h.to <= t) world = keyed && keys.lastAt(id) >= h.to ? null : h.left
      if (!world) continue
      putAt(id, world)
    }
  }
  // Every object in a hand at t, there
  function carry(t) {
    for (const h of timed.holds) if (h.grip && t >= h.from && (h.to === undefined || t < h.to)) putAt(h.hold, hands(h).matrix.multiply(h.grip))
  }

  // A figure's body at t (the objects it reaches and looks at where they are)
  function body(c, t) {
    const { figure, clips, list, walks, put } = c
    const { bones, root } = figure
    // Where it stands: the walk under way, or the end of the last one (none: where it was put)
    const w = walks.findLast(a => t >= a.from) ?? walks[0]
    const seat = list.findLast(a => a.ride && t >= a.from && (a.to === undefined || t < a.to))
    figure.stand()
    root.position.copy(put.position)
    root.rotation.set(0, put.turn, 0)
    if (seat) {
      // In what it rides: where the seat is and as it is turned
      const o = object(seat.ride)
      o.getWorldPosition(root.position)
      o.getWorldQuaternion(root.quaternion)
    } else if (w) {
      const { along, pace } = w.at(t - w.from)
      const [x, z] = w.place(along)
      root.position.set(x, w.height(along), z)
      root.rotation.y = w.heading(along)
      root.updateMatrixWorld(true)
      // The recorded cycle, as far into it as the ground covered, as strong as the pace
      mix(figure, smooth(pace), () => clips[w.as].step(w.part(along)))
    }
    root.updateMatrixWorld(true)
    for (const a of list) {
      if (a.clip) {
        const k = weight(a, t)
        if (a.turn) root.rotation.y += (a.turn * Math.PI / 180) * k
        root.updateMatrixWorld(true)
        mix(figure, k, () => clips[a.clip].play(Math.max(0, t - a.from)), a.only === 'upper' ? UPPER : null)
      }
      if (a.leap && t > a.from && t < a.to) {
        const u = (t - a.from) / (a.to - a.from)
        root.position.y += 4 * a.leap * u * (1 - u)
        root.updateMatrixWorld(true)
      }
    }
    for (const a of list) {
      if (!a.reach) continue
      const place = placeOf(a.reach)
      // The elbow goes down and back
      const bend = new THREE.Vector3(0, -1, -0.6).applyQuaternion(root.quaternion)
      mix(figure, weight(a, t), () => reach(bones[`${a.with}UpperArm`], bones[`${a.with}LowerArm`], bones[`${a.with}Hand`], place, bend))
    }
    // The head turns to what it looks at, as far as a neck goes
    for (const a of list) {
      const k = a.look ? weight(a, t, a.ramp ?? 0.7) : 0
      if (!k) continue
      const to = bones.chest.worldToLocal(placeOf(a.look)).sub(bones.head.position)
      const yaw = Math.max(-1.2, Math.min(1.2, Math.atan2(to.x, to.z)))
      const pitch = Math.max(-0.5, Math.min(0.5, -Math.atan2(to.y, Math.hypot(to.x, to.z))))
      mix(figure, k, () => bones.head.rotation.set(pitch, yaw, 0, 'YXZ'))
    }
  }
  const everyone = t => { for (const c of timed.of.values()) body(c, t) }

  const acts = () => ctx.data.acts ?? []
  // The scene's clock, worked out once for the data's speed
  let clockOf = null, time = null
  const clocked = () => {
    if (!time || clockOf !== ctx.data.speed) { time = clock(ctx.data.speed); clockOf = ctx.data.speed }
    return time
  }
  // What is wrong at the moment the scene was last posed, measured: { faults: [{ key, who, kind,
  // amount, what? }], seen } (seen: whether any figure shows to the camera; null without figures)
  let posed = 0
  function faults(camera) {
    if (!timed) return { faults: [], seen: null }
    const out = []
    camera.updateMatrixWorld()
    const sight = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0)
    let seen = figures.length ? false : null
    for (const [id, c] of timed.of) {
      const { figure } = c
      if (sight.intersectsBox(new THREE.Box3().setFromObject(figure.root))) seen = true
      // Its feet: how far each sole is under the top of what is under it
      let deepest = 0
      for (const side of ['left', 'right']) {
        const foot = figure.bones[`${side}Foot`].getWorldPosition(new THREE.Vector3()), sole = foot.y - SOLE
        ray.set(new THREE.Vector3(foot.x, sole + STEP, foot.z), down)
        ray.far = STEP + 2
        const hit = ray.intersectObjects(ground, false)[0]
        if (hit) deepest = Math.max(deepest, hit.point.y - sole)
      }
      if (deepest > SINK) out.push({ key: `sink:${id}`, who: id, kind: 'sink', amount: deepest })
      // Its chest inside something: it goes through it (a wall, a box higher than a step)
      const through = stage.inside?.(figures.map(f => f.root), figure.bones.chest.getWorldPosition(new THREE.Vector3()))
      if (through) out.push({ key: `through:${id}:${through}`, who: id, kind: 'through', what: through })
      // A foot inside something higher than a step (no surface under it to measure from): inside it
      for (const side of ['left', 'right']) {
        const sole = figure.bones[`${side}Foot`].getWorldPosition(new THREE.Vector3())
        sole.y += WITHIN - SOLE
        const within = stage.inside?.(figures.map(f => f.root), sole)
        if (within) { out.push({ key: `within:${id}:${within}`, who: id, kind: 'within', what: within }); break }
      }
      // Its hands, where a reach is at its full
      for (const a of c.list) {
        if (!a.reach || weight(a, posed) < 0.95) continue
        const hand = figure.bones[`${a.with}Hand`].localToWorld(new THREE.Vector3(0, -0.04, 0))
        const off = hand.distanceTo(placeOf(a.reach))
        if (off > SHORT) out.push({ key: `reach:${id}:${a.with}:${a.reach}`, who: id, kind: 'reach', amount: off, what: `${a.with} hand`, to: a.reach })
      }
    }
    return { faults: out, seen }
  }

  casts.push({
    faults,
    // What its walks go through, in the clip's seconds (however briefly: a wall is crossed in a moment)
    crossed: () => {
      if (!timed) return []
      const { back } = clocked()
      return timed.crossed.map(r => ({ ...r, from: back(r.from), to: back(r.to) }))
    },
    // The figures' roots: no part of a figure is a thing the camera may be inside
    figures: figures.map(f => f.root),
    // The acts as the data has them, each with its times in seconds (a walk's `to`: when it arrives)
    acts: () => {
      const said = acts()
      const { back } = clocked()
      const end = a => (a.walk || a.move ? a.from + a.lasts : a.to)
      return timing(said).list.map((a, i) => ({ ...said[i], who: a.who, from: back(a.from), to: end(a) === undefined ? undefined : back(end(a)) }))
    }
  })
  return clip => {
    placeMounts()
    const t = clocked().at(clip)
    posed = t
    timing(acts())
    keys.put(t)
    go(t)
    lie(t)
    everyone(t)
    carry(t)
  }
}
