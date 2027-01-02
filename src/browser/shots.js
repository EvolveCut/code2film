// The camera as data: where it is, by time. A scene keeps its shots in its
// data (ctx.data.shots) and asks, in draw, after everything is where it is
// at t:
//
//   import { shoot } from 'code2film/shots.js'
//   shoot(s, ctx.data.shots, t)        // s: the stage
//
// A key: { at, eye, look, fov, fit, frame, focus, blur, by, in, cut, stop, ease, arc, roll, shake, take }
//   at    seconds
//   eye   where the camera stands [x, y, z], in metres
//   focus what is in focus: an object's id, or a distance in metres (none: what it looks at)
//   blur  how shallow the focus is, 0 (all sharp, the default) to 1: rack focus between keys
//   by    an object's id: the eye is counted from where that object is, and travels with it
//   in    an object's id: the eye, and the look when it is a point, are in that object's own
//         place and turn (a seat in a car, a lift, a head): the camera moves and turns with it,
//         its up too. Not with `by`
//   look  what it looks at: an object's id, a point [x, y, z], or several of them (their middle)
//   fov   degrees, upright
//   fit   in place of fov: a share of the frame what it looks at spans (an object: all of it, its
//         parts inside it too: a figure's chest is its upper body), the lens worked out each
//         frame (two figures in a two-shot, wider as they part)
//   frame [x, y]: where what it looks at is in the picture, the centre 0, each -0.5…0.5, right
//         and up + (room ahead, the thirds at ±0.17): the camera turned so
//   cut   true: the camera jumps here; else it moves here from the key before
//   stop  true: the camera comes to rest at this key before it goes on
//   ease  timing to the next key: linear, smooth, smoothstep, in, out or hold. Omit
//         for a continuous spline. Explicit timing interpolates endpoints
//         directly, without adding a second ease from the spline.
//   arc   true: from the key before to this one the eye goes round what it looks at, the
//         shorter way; degrees: that far round (seen from above, + is anticlockwise)
//   roll  degrees the camera leans about its line of sight (a Dutch angle)
//   take  a turn recorded by hand (a phone held as the camera): { every: seconds, turns: [[yaw,
//         pitch, roll, fov] degrees, one every `every`], steady: 0–1, level } (yaw, pitch where it
//         looks, in the object it is `in` when it is in one); from this key the eye stays and the
//         camera turns so, through to its last turn, which it holds until the next key. steady
//         smooths the shakes away as an action camera does after the fact: each turn the mean of
//         those about it, weighted by nearness both ways (no lag, a pan kept); level: never leant
//   shake how much it is held by hand, 0 (steady) to 1 (running with it): a wobble that is a
//         function of t, the same each time the frame is drawn
// Keys are in the order of their times. The keys between two cuts are one shot: the
// camera goes through them without stopping, its speed even across each key (a curve in
// time, each number of it never going past where its keys take it), starting at the
// shot's first key and coming to rest at its last; at two keys in the same place it rests.
// The preview writes them (Key here).

import * as THREE from 'three'
import { ease } from './shared/curves.js'

// The slopes of a curve through values ys at times ts that never goes past them: at the
// ends and where told to rest, none; where the values turn back or stay, none
function slopes(ts, ys, rest) {
  const n = ys.length, d = []
  for (let i = 0; i + 1 < n; i++) d.push((ys[i + 1] - ys[i]) / (ts[i + 1] - ts[i] || 1))
  return ys.map((_, i) => {
    if (i === 0 || i === n - 1 || rest[i]) return 0
    const a = d[i - 1], b = d[i]
    if (a === 0 || b === 0 || Math.sign(a) !== Math.sign(b)) return 0
    const m = (ys[i + 1] - ys[i - 1]) / (ts[i + 1] - ts[i - 1])
    return Math.sign(m) * Math.min(Math.abs(m), 3 * Math.abs(a), 3 * Math.abs(b))
  })
}
// The curve at t between keys i and i + 1
function hermite(ts, ys, ms, i, t) {
  const h = ts[i + 1] - ts[i], s = (t - ts[i]) / h, s2 = s * s, s3 = s2 * s
  return (2 * s3 - 3 * s2 + 1) * ys[i] + (s3 - 2 * s2 + s) * h * ms[i] + (-2 * s3 + 3 * s2) * ys[i + 1] + (s3 - s2) * h * ms[i + 1]
}

// A hand's wobble at t, -1…1: sines a few times a second whose rates never line up
const TAU = Math.PI * 2
const wobble = (t, p) => 0.5 * Math.sin(TAU * 0.9 * t + p) + 0.3 * Math.sin(TAU * 2.3 * t + 1.7 * p) + 0.2 * Math.sin(TAU * 5.3 * t + 2.9 * p)
// At a shake of 1: turned and tipped this far (radians), moved this far (metres)
const SHAKE = { turn: 1.5 * Math.PI / 180, tip: 1.0 * Math.PI / 180, move: 0.025 }

// A take's turns steadied (each the weighted mean of those within about 3σ of it, σ up to SHAKEN
// seconds at steady 1; angles unwound first, so a turn past ±180° is no jump), worked out once
const SHAKEN = 0.35
const steadied = new WeakMap()
// A turn before the first or past the last, as the turns go on there (each end's mirror turned about
// the end): a pan stays a pan to its ends, not held back as it would be by the end itself repeated
function beyond(turns, i) {
  const n = turns.length - 1
  if (i < 0) return turns[0].map((v, j) => 2 * v - turns[Math.min(n, -i)][j])
  if (i > n) return turns[n].map((v, j) => 2 * v - turns[Math.max(0, 2 * n - i)][j])
  return turns[i]
}
function steadyTurns(take) {
  if (steadied.has(take)) return steadied.get(take)
  const { every, turns, steady = 0, level = false } = take
  const open = turns.map(t => [...t])
  for (let i = 1; i < open.length; i++) for (let j = 0; j < 3; j++) open[i][j] = open[i - 1][j] + (((open[i][j] - open[i - 1][j]) % 360) + 540) % 360 - 180
  const sigma = (steady * SHAKEN) / every, reach = Math.ceil(sigma * 3)
  const out = !reach ? open : open.map((_, i) => {
    let sum = [0, 0, 0, 0], weight = 0
    for (let d = -reach; d <= reach; d++) {
      const t = beyond(open, i + d), w = Math.exp(-(d * d) / (2 * sigma * sigma))
      sum = sum.map((v, j) => v + t[j] * w)
      weight += w
    }
    return sum.map(v => v / weight)
  })
  if (level) for (const t of out) t[2] = 0
  steadied.set(take, out)
  return out
}

// A recorded take at t: the key's eye, turned as recorded then (between two of its turns, the
// way between; past its last, its last), in the turn of what the key is in
function taken(k, at, t) {
  const { every } = k.take, turns = steadyTurns(k.take)
  const u = Math.max(0, (t - k.at) / every), n = Math.min(turns.length - 1, Math.floor(u)), m = Math.min(turns.length - 1, n + 1), w = n === m ? 0 : u - n
  // An angle's way between: the shorter way round
  const mix = j => turns[n][j] + (turns[m][j] - turns[n][j]) * w
  const r = Math.PI / 180, yaw = mix(0) * r, pitch = mix(1) * r
  const ahead = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).applyQuaternion(at.turn)
  return { ...at, look: at.eye.clone().add(ahead), fov: mix(3), roll: mix(2), frame: [0, 0], sharp: at.sharp }
}

// What a key binds the camera to: riding in an object, following one, or nothing
function boundOf(k) {
  if (k.in) return { in: k.in }
  if (k.by) return { by: k.by }
  return null
}

export function shoot(stage, shots, t) {
  if (!shots?.length) return
  const object = id => {
    const o = stage.object(id)
    if (!o) throw new Error(`the shots name an object that is not there: ${id}`)
    return o
  }
  // A look's places: one object or point, or several
  const several = v => Array.isArray(v) && typeof v[0] !== 'number'
  // A key's eye, what it looks at (its middle, and every place of it), which way is up and its lens,
  // as places at this moment (what it follows or is in has moved)
  const stand = k => {
    let eye, up = new THREE.Vector3(0, 1, 0), point = v => new THREE.Vector3(...v), turn = new THREE.Quaternion()
    if (k.in) {
      const o = object(k.in), at = o.getWorldPosition(new THREE.Vector3())
      turn = o.getWorldQuaternion(new THREE.Quaternion())
      point = v => new THREE.Vector3(...v).applyQuaternion(turn).add(at)
      eye = point(k.eye)
      up = up.applyQuaternion(turn)
    } else eye = k.by ? object(k.by).getWorldPosition(new THREE.Vector3()).add(point(k.eye)) : point(k.eye)
    const placeOf = v => (typeof v === 'string' ? object(v).getWorldPosition(new THREE.Vector3()) : point(v))
    const looks = several(k.look) ? k.look : [k.look]
    const points = looks.map(placeOf)
    const look = points.reduce((a, b) => a.clone().add(b), new THREE.Vector3()).divideScalar(points.length)
    // How far what is in focus is: a distance, an object, else what it looks at
    const held = typeof k.focus === 'string' ? object(k.focus).getWorldPosition(new THREE.Vector3()) : look
    const sharp = typeof k.focus === 'number' ? k.focus : eye.distanceTo(held)
    return { turn, sharp, blur: k.blur ?? 0, eye, look, up, fov: k.fit ? fitted(eye, look, up, looks.flatMap(v => extent(v, point)), k.fit) : k.fov, roll: k.roll ?? 0, shake: k.shake ?? 0, frame: k.frame ?? [0, 0] }
  }
  // What a look spans: an object's box (its parts inside it too), a point itself
  const extent = (v, point) => {
    if (typeof v !== 'string') return [point(v)]
    const box = new THREE.Box3().setFromObject(object(v))
    return [0, 1, 2, 3, 4, 5, 6, 7].map(n => new THREE.Vector3(n & 1 ? box.max.x : box.min.x, n & 2 ? box.max.y : box.min.y, n & 4 ? box.max.z : box.min.z))
  }
  // The upright lens in degrees at which places seen from an eye looking at `look` span `share` of the frame
  const fitted = (eye, look, up, points, share) => {
    const ahead = look.clone().sub(eye).normalize(), right = ahead.clone().cross(up).normalize(), upright = right.clone().cross(ahead)
    let need = 0.05
    for (const p of points) {
      const d = p.clone().sub(eye), z = Math.max(0.1, d.dot(ahead))
      need = Math.max(need, Math.abs(d.dot(upright)) / z, Math.abs(d.dot(right)) / z / stage.camera.aspect)
    }
    return Math.min(110, Math.max(5, 2 * Math.atan(need / share) * 180 / Math.PI))
  }
  // The shot t is in: from the last cut at or before it to the key before the next cut
  const now = Math.max(0, shots.findLastIndex(k => k.at <= t))
  let first = now
  while (first > 0 && !shots[first].cut) first--
  let last = now
  while (last + 1 < shots.length && !shots[last + 1].cut) last++
  const keys = shots.slice(first, last + 1)
  const i = now - first
  let v = stand(keys[i])
  if (keys[i].take?.turns?.length) v = taken(keys[i], v, t)
  else if (i + 1 < keys.length && keys[i + 1].at > keys[i].at) {
    const at = Math.max(keys[i].at, Math.min(t, keys[i + 1].at))
    const ts = keys.map(k => k.at), all = keys.map(stand), rest = keys.map(k => !!k.stop)
    const u = (at - ts[i]) / (ts[i + 1] - ts[i])
    const timing = keys[i].ease
    const k = timing === undefined ? u : ease(timing, u, ts[i + 1] - ts[i])
    const curve = ys => timing === undefined
      ? hermite(ts, ys, slopes(ts, ys, rest), i, at)
      : ys[i] + (ys[i + 1] - ys[i]) * k
    const along = (pick, n) => Array.from({ length: n }, (_, j) => curve(all.map(a => pick(a)[j])))
    const look = new THREE.Vector3(...along(a => a.look.toArray(), 3))
    let eye = new THREE.Vector3(...along(a => a.eye.toArray(), 3))
    const arc = keys[i + 1].arc
    if (arc) {
      // Round what it looks at: the eye's angle, distance and height about the look, each on its curve
      // (the angles unwound so each key is the shorter way round from the one before, or `arc` degrees)
      const round = all.map(a => { const d = a.eye.clone().sub(a.look); return [Math.atan2(d.x, d.z), Math.hypot(d.x, d.z), d.y] })
      for (let j = 1; j < round.length; j++) {
        const turn = keys[j].arc
        let step = round[j][0] - round[j - 1][0]
        step = typeof turn === 'number' ? turn * Math.PI / 180 : step - 2 * Math.PI * Math.round(step / (2 * Math.PI))
        round[j][0] = round[j - 1][0] + step
      }
      const [angle, far, high] = [0, 1, 2].map(j => curve(round.map(r => r[j])))
      eye = new THREE.Vector3(Math.sin(angle) * far, high, Math.cos(angle) * far).add(look)
    }
    const on = pick => curve(all.map(pick))
    v = { eye, look, up: all[i].up.clone().lerp(all[i + 1].up, k).normalize(), fov: on(a => a.fov), roll: on(a => a.roll), shake: Math.max(0, on(a => a.shake)), frame: [on(a => a.frame[0]), on(a => a.frame[1])], sharp: Math.max(0.1, on(a => a.sharp)), blur: Math.max(0, on(a => a.blur)) }
  }
  const { camera } = stage
  // What the film's camera is bound to now (the key it is on): the viewer's own view starts so (viewer.js free)
  stage.bound = boundOf(keys[i])
  stage.focus?.(v.blur > 0 ? { distance: v.sharp, blur: v.blur } : null)
  camera.position.copy(v.eye)
  camera.up.copy(v.up)
  camera.fov = v.fov
  camera.updateProjectionMatrix()
  camera.lookAt(v.look)
  // What it looks at moved to its place in the picture: the camera turned the other way
  const [fx, fy] = v.frame
  if (fx || fy) {
    const tall = Math.tan((v.fov * Math.PI) / 360)
    camera.rotateY(Math.atan(2 * fx * tall * camera.aspect))
    camera.rotateX(-Math.atan(2 * fy * tall))
  }
  // Leaning, then the hand: moved a little across and up, turned, tipped and leant a little
  const h = v.shake
  if (h) {
    camera.translateX(SHAKE.move * h * wobble(t, 0.3))
    camera.translateY(SHAKE.move * h * wobble(t, 2.1))
    camera.rotateY(SHAKE.turn * h * wobble(t, 4.2))
    camera.rotateX(SHAKE.tip * h * wobble(t, 5.9))
  }
  camera.rotateZ((v.roll * Math.PI) / 180 + (h ? SHAKE.tip * h * wobble(t, 7.7) : 0))
}
