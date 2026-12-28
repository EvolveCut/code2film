// Objects' keys, as data: a scene keeps them in its data (ctx.data.objects),
// an object's id → its keys in the order of their times, and acts.js's
// perform(t) puts every keyed object where its keys say first thing each
// frame (a door that opens, a steering wheel, a ball thrown, a fan):
//
//   "objects": { "door/hinge": [{ "at": 1, "turn": [0, 0, 0] }, { "at": 2.2, "turn": [0, -95, 0] }] }
//
// A key: { at, place?, turn?, size?, shown?, ease? }, its values in the
// object's parent: place [x, y, z] metres, turn degrees about x, y and z,
// size a number or [x, y, z], shown true or false. A value a key leaves out
// is the one before it; before the first key the object is as the scene's
// code made it. `ease` is how it goes on to the next key: smooth (the
// default), smoothstep (cubic), linear, in, out, hold (it stays, and is the next key's at its
// time), thrown (its place goes as a thing thrown: level at an even speed,
// up and down under gravity, from this key's place to the next's).

const GRAVITY = 9.81
const EASES = {
  smoothstep: u => u * u * (3 - 2 * u),
  smooth: u => u * u * u * (u * (u * 6 - 15) + 10),
  linear: u => u,
  in: u => u * u * u,
  out: u => 1 - (1 - u) ** 3,
  hold: u => u < 1 ? 0 : 1
}
// Shared by camera and object keys. A thrown object adds gravity below.
export function ease(name, u) {
  if (typeof name !== 'string' || !Object.hasOwn(EASES, name)) throw new Error(`Unknown ease: ${name}. Use ${Object.keys(EASES).join(', ')}`)
  return EASES[name](Math.max(0, Math.min(1, u)))
}
const VALUES = ['place', 'turn', 'size', 'shown']
const RADIAN = Math.PI / 180

const triple = v => (typeof v === 'number' ? [v, v, v] : v)

// What is wrong with an object's keys, in a sentence, or null
function wrong(id, keys) {
  if (!Array.isArray(keys) || !keys.length) return `objects.${id}: a list of one key or more`
  for (const [i, k] of keys.entries()) {
    const at = `objects.${id} key ${i + 1}`
    if (!(Number.isFinite(k?.at))) return `${at}: at is a second`
    if (i && k.at < keys[i - 1].at) return `${at}: at ${k.at} s comes before the key before it`
    if (k.ease !== undefined && k.ease !== 'thrown' && (typeof k.ease !== 'string' || !Object.hasOwn(EASES, k.ease))) return `${at}: ease is one of ${Object.keys(EASES).join(', ')}, thrown`
    if (k.place !== undefined && !(Array.isArray(k.place) && k.place.length === 3)) return `${at}: place is [x, y, z]`
    if (k.turn !== undefined && !(Array.isArray(k.turn) && k.turn.length === 3)) return `${at}: turn is [x, y, z] in degrees`
    if (k.ease === 'thrown' && !keys[i + 1]?.place) return `${at}: thrown goes from here to the next key's place: the next key needs one`
  }
  return null
}

// The keyed objects of a scene: put(t) puts each where its keys say at t
export function keyed(stage, objects = {}) {
  const each = Object.entries(objects).map(([id, keys]) => {
    const said = wrong(id, keys)
    if (said) throw new Error(said)
    const o = stage.object(id)
    if (!o) throw new Error(`objects names an object that is not there: ${id}`)
    // As the code made it, and each key with every value filled in from the ones before
    const made = { place: o.position.toArray(), turn: o.rotation.toArray().slice(0, 3).map(v => v / RADIAN), size: o.scale.toArray(), shown: o.visible }
    let now = made
    const full = keys.map(k => {
      now = { ...now, ...Object.fromEntries(VALUES.filter(v => k[v] !== undefined).map(v => [v, v === 'size' ? triple(k[v]) : k[v]])) }
      return { at: k.at, ease: k.ease ?? 'smooth', ...now }
    })
    return { id, o, full }
  })
  return {
    ids: each.map(e => e.id),
    // The time of an object's last key (none: -Infinity)
    lastAt: id => each.find(e => e.id === id)?.full.at(-1).at ?? -Infinity,
    put(t) {
      for (const { o, full } of each) {
        const i = full.findLastIndex(k => k.at <= t)
        const a = full[Math.max(0, i)], b = full[i + 1]
        let v = a
        if (i >= 0 && b && b.at > a.at) {
          const u = Math.min(1, (t - a.at) / (b.at - a.at)), k = a.ease === 'thrown' ? u : ease(a.ease, u)
          const mid = (x, y) => x.map((n, j) => n + (y[j] - n) * k)
          v = { place: mid(a.place, b.place), turn: mid(a.turn, b.turn), size: mid(a.size, b.size), shown: a.shown }
          if (a.ease === 'thrown') {
            // Level at an even speed; up and down as a thing thrown that lands on the next key's height in time
            const T = b.at - a.at
            v.place = [a.place[0] + (b.place[0] - a.place[0]) * u, a.place[1] + (b.place[1] - a.place[1]) * u + 0.5 * GRAVITY * T * T * u * (1 - u), a.place[2] + (b.place[2] - a.place[2]) * u]
          }
        }
        o.position.fromArray(v.place)
        o.rotation.set(v.turn[0] * RADIAN, v.turn[1] * RADIAN, v.turn[2] * RADIAN)
        o.scale.fromArray(v.size)
        o.visible = v.shown
        o.updateMatrixWorld(true)
      }
    }
  }
}
