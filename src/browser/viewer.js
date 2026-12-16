// The viewer's own view of a scene, worked out in the scene's page: an eye
// `far` metres from `about` (a point, or an object's id: the eye then
// travels with it) at two angles, with its own field of view. It is never
// part of the film: check and render never see it. code2film's preview and
// EvolveCut's 3D viewport (docs/evolvecut/TECH.md §16) only send it commands, so the
// maths of moving a camera by hand is written once, here.
//
//   free(chosen)              take the view from where the scene's camera is: nothing jumps
//   release()                 the scene's camera again
//   follow(on, chosen)        the eye travels with the chosen object, or stays where it is now
//   inside(on, chosen)        the view rides in the chosen object (moves and turns with it: a seat
//                             in a car), or stays where it is now; keys made so are `in` it (shots.js)
//   move(what, dt, chosen)    a held move for dt seconds: left right up down, closer farther,
//                             tighter wider, forth back west east, rise sink
//   drag(dx, dy, slide, chosen)   a drag across the picture, in parts of its height: turns, or slides
//   zoom(dy, chosen)          a wheel's turn: nearer or further
//   keyAt(t)                  the view as a key of the shots at second t (shots.js), or null
//   portrait(id)              the object seen whole from its front, a little to its side and above
//                             (a picture of it: core.js glimpse)
//   held(q, chosen)           turned as a phone held as the camera is turned (q: its turn, [x, y, z, w],
//                             looking down its -z with +y up), the eye where it is; aim() makes the
//                             way it points next the way the view points now; lens(z) 0 wide – 1 tight
//   mount(id)                 the view locked onto a camera mount (a named camera of the scene: a car's
//                             passenger seat): its eye where it is, looking its way through its lens,
//                             riding in it; keys made so are `in` it
//   placeAt(id)               where the view is, as a camera mount on that object (null: the world):
//                             { on, eye, look, fov }, eye and look in its own place and turn
//   rebase(points, from, to)   points in one object's own place and turn (null: the world) in another's:
//                             a key in a mount, kept as it is when the mount is taken off
//   steady(amount, level)     held() steadied as an action camera steadies: amount 0 (as held) – 1, small
//                             quick shakes smoothed away and a deliberate turn followed; level: never leant
//   take(on, fps)             recording what held() does, frame by frame of the page; off: the take,
//                             { from, to, in, eye, steady, level, turns: [[yaw, pitch, roll, fov] degrees,
//                             a frame each, as held: shots.js steadies them as it plays them] }
//                             (yaw, pitch: where it looks; in an object it rides in, in its own turn)
//   viewing()                 { free, following, inside }: which camera draws the picture
//   state() / restore(state)  the view as it is, to put back after the page is loaded again
//
// Every command takes the view from the scene's camera first when it is not
// free yet; chosen (an object's id, or null) sets how far that first eye is.

const TURN = 1.6, MOVE = 1.1, ZOOM = 1.4   // a second: radians, parts of the distance, times
const round = v => Math.round(v * 1000) / 1000
// A point turned by a quaternion [x, y, z, w], and the other way
function turned([x, y, z], [qx, qy, qz, qw], back = false) {
  if (back) { qx = -qx; qy = -qy; qz = -qz }
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x)
  return [x + qw * tx + qy * tz - qz * ty, y + qw * ty + qz * tx - qx * tz, z + qw * tz + qx * ty - qy * tx]
}
const minus = (a, b) => a.map((v, i) => v - b[i])
const plus = (a, b) => a.map((v, i) => v + b[i])

// scene: { camera(), describe(id), look(v), shown() } of the page's stages (core.js); shown: the frame on the page
export function viewer(scene) {
  let view = null
  const look = () => scene.look(view)

  function free(chosen) {
    if (view) return true
    const c = scene.camera()
    if (!c) return false
    // As far as what the film's camera follows there, else the chosen object
    const place = (c.bound?.by && scene.describe(c.bound.by)?.position) || (chosen && scene.describe(chosen)?.position)
    const far = place ? Math.max(0.5, Math.hypot(...place.map((v, i) => v - c.eye[i]))) : 6
    view = { about: c.eye.map((v, i) => v + c.toward[i] * far), yaw: Math.atan2(-c.toward[0], -c.toward[2]), pitch: Math.asin(Math.max(-1, Math.min(1, -c.toward[1]))), far, fov: c.fov }
    // Bound as the film's camera is there: in what it rides in (a car, a lift), so the view goes with it
    if (c.bound?.in && scene.describe(c.bound.in)) { carry(c.bound.in, true); view.within = c.bound.in }
    // Following as the film's camera follows there: turning goes round it, and it stays followed
    else if (c.bound?.by && scene.describe(c.bound.by)) view.about = c.bound.by
    return true
  }
  // An object's place and turn, to ride in it
  function frame(id) {
    const o = scene.describe(id)
    if (!o) throw new Error(`no object ${id} to be in`)
    return { at: o.position, turn: o.turn }
  }
  // The view put into an object's own place and turn, or out of it into the world: nothing on the picture moves
  function carry(id, into) {
    const { at, turn } = frame(id)
    const flat = Math.cos(view.pitch)
    const toward = turned([Math.sin(view.yaw) * flat, Math.sin(view.pitch), Math.cos(view.yaw) * flat], turn, into)
    view.about = into ? turned(minus(view.about, at), turn, true) : plus(turned(view.about, turn), at)
    view.yaw = Math.atan2(toward[0], toward[2])
    view.pitch = Math.asin(Math.max(-1, Math.min(1, toward[1])))
  }
  // Held as a phone: the view's way at the phone's first turn (or after aim), so the phone turns it from there
  let aimed = null, taking = null
  // Steadying (an adaptive low-pass, a one-euro filter): the way and up last shown, when, and how much
  let steadied = null, steadiness = { amount: 0, level: false }
  const deg = r => Math.round((r * 180 / Math.PI) * 10) / 10
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const unit = a => { const n = Math.hypot(...a) || 1; return a.map(v => v / n) }
  // Where the view's eye is, in its own place (an object's when it rides in one)
  const eyeOf = () => {
    const flat = Math.cos(view.pitch)
    return plus(view.about, [Math.sin(view.yaw) * flat * view.far, Math.sin(view.pitch) * view.far, Math.cos(view.yaw) * flat * view.far])
  }
  function held(q) {
    point()
    // The phone's way and up, turned about the upright so its first way is the view's
    let ahead = turned([0, 0, -1], q), up = turned([0, 1, 0], q)
    if (!aimed) aimed = { by: Math.atan2(-Math.sin(view.yaw), -Math.cos(view.yaw)) - Math.atan2(ahead[0], ahead[2]) }
    const spin = v => [v[0] * Math.cos(aimed.by) + v[2] * Math.sin(aimed.by), v[1], -v[0] * Math.sin(aimed.by) + v[2] * Math.cos(aimed.by)]
    ahead = unit(spin(ahead)); up = spin(up)
    // What it records is as held; what it shows is steadied
    const raw = { ahead, up }
    ;({ ahead, up } = steady(ahead, up))
    // The eye stays; the view turns to look the phone's way, leant as the phone is
    const eye = eyeOf()
    view.yaw = Math.atan2(-ahead[0], -ahead[2])
    view.pitch = Math.asin(Math.max(-1, Math.min(1, -ahead[1])))
    view.about = plus(eye, ahead.map(v => v * view.far))
    const right = unit(cross(ahead, [0, 1, 0])), upright = cross(right, ahead)
    view.roll = steadiness.level ? 0 : Math.atan2(-dot(up, right), dot(up, upright))
    if (taking) {
      const r = unit(cross(raw.ahead, [0, 1, 0])), u = cross(r, raw.ahead)
      const f = Math.round(scene.shown())
      taking.turns.set(f, [deg(Math.atan2(raw.ahead[0], raw.ahead[2])), deg(Math.asin(Math.max(-1, Math.min(1, raw.ahead[1])))), deg(Math.atan2(-dot(raw.up, r), dot(raw.up, u))), Math.round(view.fov * 10) / 10])
      taking.eye = eye
    }
  }
  // The way and up as shown: each step toward the phone's by how fast it turns (slow: much smoothed,
  // a shake; fast: followed, a pan), the more so the steadier asked
  function steady(ahead, up) {
    const at = performance.now() / 1000
    if (!steadied || !steadiness.amount) { steadied = { ahead, up, at }; return { ahead, up } }
    const dt = Math.max(0.001, Math.min(0.2, at - steadied.at))
    const turn = Math.acos(Math.max(-1, Math.min(1, dot(ahead, steadied.ahead)))) / dt
    // Hz: how fast it follows, from the least (still) up with the speed of the turn
    const cutoff = (1.5 + 4 * turn) * (1 - 0.9 * steadiness.amount)
    const k = 1 / (1 + 1 / (2 * Math.PI * cutoff * dt))
    const mix = (a, b) => unit(a.map((v, i) => v + (b[i] - v) * k))
    steadied = { ahead: mix(steadied.ahead, ahead), up: mix(steadied.up, up), at }
    return { ahead: steadied.ahead, up: steadied.up }
  }
  // A point the view is about: following stops when the eye is moved by hand
  const point = () => { if (typeof view.about === 'string') view.about = scene.camera().about }
  // Slide: x to the view's right, y up, z toward the eye, in parts of its distance (the ground's plane for x and z)
  function slide(x, y, z) {
    point()
    const sin = Math.sin(view.yaw), cos = Math.cos(view.yaw), k = view.far
    view.about = [view.about[0] + (x * cos + z * sin) * k, view.about[1] + y * k, view.about[2] + (-x * sin + z * cos) * k]
  }
  const MOVES = {
    left: dt => { view.yaw -= TURN * dt }, right: dt => { view.yaw += TURN * dt },
    up: dt => { view.pitch = Math.min(1.5, view.pitch + TURN * 0.6 * dt) }, down: dt => { view.pitch = Math.max(-1.5, view.pitch - TURN * 0.6 * dt) },
    closer: dt => { view.far = Math.max(0.2, view.far / ZOOM ** dt) }, farther: dt => { view.far *= ZOOM ** dt },
    tighter: dt => { view.fov = Math.max(5, view.fov / ZOOM ** dt) }, wider: dt => { view.fov = Math.min(110, view.fov * ZOOM ** dt) },
    forth: dt => slide(0, 0, -MOVE * dt), back: dt => slide(0, 0, MOVE * dt), west: dt => slide(-MOVE * dt, 0, 0), east: dt => slide(MOVE * dt, 0, 0),
    rise: dt => slide(0, MOVE * dt, 0), sink: dt => slide(0, -MOVE * dt, 0)
  }

  return {
    free(chosen = null) { if (free(chosen)) look() },
    release() { view = null; look() },
    follow(on, chosen = null) {
      if (on && !chosen) return
      if (!free(chosen)) return
      if (view.within) { carry(view.within, false); view.within = null }
      view.about = on ? chosen : scene.camera().about
      look()
    },
    held(q, chosen = null) {
      if (!free(chosen)) return
      held(q)
      look()
    },
    aim() { aimed = null; steadied = null },
    rebase(points, from = null, to = null) {
      const world = v => { if (!from) return v; const f = frame(from); return plus(turned(v, f.turn), f.at) }
      const local = v => { if (!to) return v; const f = frame(to); return turned(minus(v, f.at), f.turn, true) }
      return points.map(v => local(world(v)).map(round))
    },
    placeAt(id = null) {
      if (!view) return null
      const c = scene.camera()
      if (!id) return { eye: c.eye.map(round), look: c.about.map(round), fov: round(c.fov) }
      const { at, turn } = frame(id)
      const local = v => turned(minus(v, at), turn, true).map(round)
      return { on: id, eye: local(c.eye), look: local(c.about), fov: round(c.fov) }
    },
    mount(id) {
      const o = scene.describe(id)
      if (o?.kind !== 'camera') throw new Error(`${id} is no camera mount`)
      if (!free(id)) return
      // In its own turn: the eye at its place, a metre short of a point straight ahead (its -z)
      view = { within: id, about: [0, 0, -1], yaw: 0, pitch: 0, far: 1, fov: o.fov ?? view.fov }
      aimed = null
      steadied = null
      look()
    },
    steady(amount, level) { steadiness = { amount: Math.max(0, Math.min(1, amount)), level: !!level }; steadied = null },
    lens(z, chosen = null) {
      if (!free(chosen)) return
      view.fov = Math.round(70 * (18 / 70) ** Math.max(0, Math.min(1, z)) * 10) / 10
      look()
    },
    take(on) {
      if (on) { taking = { turns: new Map(), eye: view ? eyeOf() : null }; return null }
      const t = taking
      taking = null
      if (!t || !t.turns.size) return null
      // A turn for every frame from its first to its last, a frame it skipped as the one before
      const frames = [...t.turns.keys()].sort((a, b) => a - b), from = frames[0], to = frames.at(-1)
      const turns = []
      for (let f = from, last = t.turns.get(from); f <= to; f++) turns.push(last = t.turns.get(f) ?? last)
      return { from, to, in: view?.within ?? null, eye: t.eye.map(round), steady: steadiness.amount, level: steadiness.level, turns }
    },
    inside(on, chosen = null) {
      if (on && !chosen) return
      if (!free(chosen)) return
      point()
      if (view.within) { carry(view.within, false); view.within = null }
      if (on) { carry(chosen, true); view.within = chosen }
      look()
    },
    move(what, dt, chosen = null) {
      if (!MOVES[what]) throw new Error(`no move ${what} (${Object.keys(MOVES).join(', ')})`)
      if (!free(chosen)) return
      MOVES[what](Math.min(0.2, dt))
      look()
    },
    drag(dx, dy, sliding, chosen = null) {
      if (!free(chosen)) return
      if (sliding) slide(-dx, dy, 0)
      else { view.yaw -= dx * 3; view.pitch = Math.max(-1.5, Math.min(1.5, view.pitch + dy * 3)) }
      look()
    },
    zoom(dy, chosen = null) {
      if (!free(chosen)) return
      view.far = Math.max(0.2, view.far * Math.exp(dy * 0.0015))
      look()
    },
    portrait(id) {
      const o = scene.describe(id)
      if (!o) throw new Error(`no object ${id} to picture`)
      // Its box's ball filling most of the picture's height, about its middle
      const fov = 30, reach = Math.max(Math.hypot(...o.size) / 2, 0.1) * 0.85
      view = { about: o.middle ?? o.position, yaw: (o.facing ?? 0) + 0.6, pitch: 0.25, far: reach / Math.sin((fov / 2) * Math.PI / 180), fov }
      look()
    },
    // The view on the page as the key of second t: following an object, the eye counted from it;
    // inside one, the eye and the look in its place and turn
    keyAt(t) {
      if (!view) return null
      const c = scene.camera(), with_ = typeof view.about === 'string' ? view.about : null
      // Leant (held as a phone): the key's roll, as shots.js has it
      const leant = view.roll && Math.abs(view.roll) > 0.002 ? { roll: deg(view.roll) } : {}
      if (view.within) {
        const { at, turn } = frame(view.within)
        const local = v => turned(minus(v, at), turn, true).map(round)
        return { at: t, in: view.within, eye: local(c.eye), look: local(c.about), fov: round(c.fov), ...leant }
      }
      if (with_) return { at: t, by: with_, eye: c.eye.map((v, i) => round(v - c.about[i])), look: with_, fov: round(c.fov), ...leant }
      return { at: t, eye: c.eye.map(round), look: c.about.map(round), fov: round(c.fov), ...leant }
    },
    viewing: () => ({ free: !!view, following: typeof view?.about === 'string' ? view.about : null, inside: view?.within ?? null }),
    state: () => (view ? structuredClone(view) : null),
    restore(state) { view = state ? structuredClone(state) : null; look() }
  }
}
