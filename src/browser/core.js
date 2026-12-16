// The layer every host of a scene builds its runtime on (code2film's own
// runtime.js, EvolveCut's scene/runtime.js: docs/evolvecut/TECH.md §16 运行时的通用层).
// It knows no host. A host loads the scene's code its own way, and runs
// it only through runAsync(), and draws a frame through
// drawFrame(): so the rules of a frame are written once, here.
//
// While a scene's code runs (loading, setup, each frame) the clock, timers,
// the animation loop, XHR and WebSocket are closed, fetch reaches only what
// the host allows, and Math.random is a sequence that starts over with every
// call into the code: from the seed, the owner's salt and its turn (0 for
// loading and setup, f + 1 for frame f). So a frame's numbers never depend on
// the frames drawn before it, and a library that only wants some number
// (three.js names every object with one) runs as it is. The host's own code
// runs with the world open.
//
//   configure({ seed, fetchable(url), action(name) })    once the host knows them
//   runAsync(owner, fn)                     the scene's code (loading, setup); owner: { salt, turn, onError(message), onViolation(text) }
//   timeline(tl)                            a library's timeline (GSAP, anything with seek(t)), moved to t each frame
//   drawFrame(owner, t, draw)               the order of a frame: every animation to t, draw, to t again
//   settled(onPictureError)                 what the last frame asked for is on the page
//   objects(frame, shown)                   the 3D objects of the stages the scene made (stage.js), the viewer's camera (viewer.js),
//                                           and the acts of what it cast (acts.js), their times worked out;
//                                           staged(frames, fps): what is measured wrong in 3D over the scene
//   actionOf(name)                          an action of the action packs, as the host gives it (mocap.js action())

import { viewer } from './viewer.js'

export const real = {
  random: Math.random, Date: window.Date, now: performance.now.bind(performance),
  setTimeout: window.setTimeout, setInterval: window.setInterval, raf: window.requestAnimationFrame.bind(window),
  fetch: window.fetch.bind(window), XHR: window.XMLHttpRequest, WS: window.WebSocket
}

export function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const host = { seed: 1, fetchable: () => false, action: null, pass: 'look', base: null }
export function configure({ seed, fetchable, action, pass, base } = {}) {
  if (seed !== undefined) host.seed = seed
  if (fetchable) host.fetchable = fetchable
  if (action) host.action = action
  if (pass) host.pass = pass
  if (base !== undefined) host.base = base
}

export const resolveSceneUrl = url => new URL(url, host.base ?? location.href).href

function fetchFile(url) {
  return new Promise((resolve, reject) => {
    const x = new real.XHR()
    x.open('GET', url)
    x.responseType = 'arraybuffer'
    x.onload = () => (x.status === 0 || x.status === 200 ? resolve(new Response(x.response, { status: 200 })) : reject(new Error(`${x.status}`)))
    x.onerror = () => reject(new Error(`could not read ${url}`))
    x.send()
  })
}

// How the stages draw (stage.js render): 'look', the scene as it is made; 'depth', each
// surface by how far it is from the camera, near white, far black, for a video model's reference
export const passOf = () => host.pass
// Whether a person works the scene on this page (a viewport: objects().work(true)): what is drawn only
// for them (the camera mounts' frames) is drawn only then, never in a render, a check or a picture
let worked = false
export const workedOn = () => worked

// --- The sandbox ------------------------------------------------------------------

const RANDOM = 0x52414e44
let current = null // the owner the code running now belongs to
let depth = 0

function forbid() {
  const block = name => function () {
    current?.onViolation?.(`forbidden: ${name}`)
    throw new Error(`forbidden in a scene: ${name}`)
  }
  Math.random = mulberry32((host.seed ^ (current.salt ?? 0) ^ RANDOM ^ Math.imul(current.turn ?? 0, 2246822519)) >>> 0)
  // A date of a given time is a value; the time now is a clock
  window.Date = new Proxy(real.Date, {
    construct: (T, args) => (args.length ? new T(...args) : block('Date')()),
    apply: () => block('Date')(),
    get: (T, k) => (k === 'now' ? block('Date.now') : T[k])
  })
  performance.now = block('performance.now')
  window.setTimeout = block('setTimeout')
  window.setInterval = block('setInterval')
  window.requestAnimationFrame = block('requestAnimationFrame')
  window.XMLHttpRequest = block('XMLHttpRequest')
  window.WebSocket = block('WebSocket')
  // The scene's own files only, as the host says (a model, a motion file)
  window.fetch = (input, init) => {
    const raw = typeof input === 'string' || input instanceof URL ? input : input.url
    const url = resolveSceneUrl(raw)
    if (!host.fetchable(url)) return block(`fetch ${url}`)()
    return url.startsWith('file://') ? fetchFile(url) : real.fetch(url, init)
  }
}
function allow() {
  Math.random = real.random
  window.Date = real.Date
  performance.now = real.now
  window.setTimeout = real.setTimeout
  window.setInterval = real.setInterval
  window.requestAnimationFrame = real.raf
  window.fetch = real.fetch
  window.XMLHttpRequest = real.XHR
  window.WebSocket = real.WS
}

const said = e => e?.message ?? String(e)

// The scene's code, run closed; re-entrant (a timeline seeking from inside a
// draw). What it throws goes to its owner, and undefined comes back
function run(owner, fn) {
  const before = current
  current = owner
  if (depth++ === 0) forbid()
  try {
    return fn()
  } catch (e) {
    owner.onError?.(said(e))
    return undefined
  } finally {
    if (--depth === 0) allow()
    current = before
  }
}

// The same for code that is awaited (an import, an async setup loading its
// models): closed until it settles. Never two at once (a host loads one thing
// at a time)
export async function runAsync(owner, fn) {
  const before = current
  current = owner
  if (depth++ === 0) forbid()
  try {
    return await fn()
  } catch (e) {
    owner.onError?.(said(e))
    return undefined
  } finally {
    if (--depth === 0) allow()
    current = before
  }
}

// --- Time ------------------------------------------------------------------------

// An animation made by script is held from its birth, like the ones of the
// page's CSS: only drawFrame sets its time
const realAnimate = Element.prototype.animate
Element.prototype.animate = function (...args) {
  const a = realAnimate.apply(this, args)
  a.pause()
  return a
}

const timelines = []
export function timeline(tl) {
  tl.pause?.()
  timelines.push(tl)
  return tl
}

// Every animation of the page held at second t (CSS animations and
// transitions, element.animate), and every timeline registered
function seek(owner, t) {
  for (const a of document.getAnimations()) {
    a.pause()
    a.currentTime = t * 1000
  }
  for (const tl of timelines) run(owner, () => (typeof tl.seek === 'function' ? tl.seek(t, false) : (tl.currentTime = t * 1000)))
}

// A frame at second t: every animation to t; then draw (none: a scene with
// no code of its own to run), and to t again, so what draw started counts
// from t = 0 like the rest
export function drawFrame(owner, t, draw) {
  seek(owner, t)
  if (!draw) return
  run(owner, () => draw(t))
  seek(owner, t)
}

// Everything the last frame asked for is painted: fonts loaded, pictures
// decoded, one repaint. A picture that will not decode is said, not waited on
export async function settled(onPictureError = () => {}) {
  await document.fonts.ready
  await Promise.all([...document.images].map(i => i.decode().catch(e => onPictureError(i.currentSrc || i.src, e))))
  await new Promise(r => real.raf(r))
}

// --- Objects ---------------------------------------------------------------------

// The stages a scene made register here (stage.js), each answering for its own
const stages = (window.__sfStages = [])
const each = fn => stages.map(fn).find(v => v != null) ?? null
// What a scene cast registers here (acts.js), each giving its acts timed
const casts = (window.__sfCasts = window.__sfCasts ?? [])

// What a host gives whoever drives it about the scene's objects; frame(f)
// draws frame f, shown() is the frame on the page now
export function objects(frame, shown) {
  const redraw = () => frame(shown())
  // The viewer's view moved: the scene is posed for the frame on the page already, so each stage only
  // draws again from the new view (not the whole frame: a phone sends its turn 30 times a second)
  const look = v => { for (const s of stages) { s.look(v); s.render() } }
  // The viewer's own camera, worked out here: whoever drives the page only sends commands
  const eye = viewer({ camera: () => each(s => s.seen()), describe: id => each(s => s.describe(id)), look, shown })
  return {
    ...eye,
    // The named objects, as a tree: [{ id, name, kind, children }]
    objects: () => stages.flatMap(s => s.objects()),
    // The object under a point of the frame (stage px), or null
    pick: (x, y) => each(s => s.pick(x, y)),
    // One object in words and numbers: { id, name, kind, position, size, visible }
    describe: id => each(s => s.describe(id)),
    select(id) { for (const s of stages) s.select(id); redraw() },
    // Look at the scene from elsewhere than its camera (stage.js: { about, yaw, pitch, far, fov }), or null: its camera again
    view: look,
    // Where the frame on the page was seen from: { eye, toward, fov, about }
    camera: () => each(s => s.seen()),
    // Frame f as the film has it (the scene's camera, nothing chosen), `high` px high: a data: URL, or null without a stage.
    // The frame on the page is put back as it was
    picture(f, high) {
      const was = shown()
      for (const s of stages) s.bare(true)
      frame(f)
      const url = each(s => s.snap(high))
      for (const s of stages) s.bare(false)
      frame(was)
      return url
    },
    // A picture at frame f, `high` px high, of one object alone seen whole (viewer.js portrait), or of
    // what a camera mount sees from where it is: a data: URL, or null; the view, the frame and what
    // shows put back as they were
    glimpse(id, f, high) {
      const o = each(s => s.describe(id))
      if (!o) return null
      const was = eye.state(), at = shown()
      for (const s of stages) s.bare('view')
      frame(f)
      if (o.kind === 'camera') eye.mount(id)
      else { for (const s of stages) s.solo(id); eye.portrait(id) }
      const url = each(s => s.snap(high))
      for (const s of stages) { s.solo(null); s.bare(false) }
      eye.restore(was)
      frame(at)
      return url
    },
    // The acts of what the scene cast (acts.js), each with its times in seconds, or null when it cast nothing
    acts: () => casts.map(c => c.acts()).find(v => v != null) ?? null,
    // What is measured wrong in 3D over the scene's frames (none without a stage): sentences
    staged: (frames, fps) => staging(frame, shown, frames, fps),
    // Where each of these objects shows on the picture now: { id: [x, y] shares of the frame } (none: not seen)
    spots: ids => Object.fromEntries(ids.map(id => [id, each(s => s.spot?.(id))]).filter(([, v]) => v)),
    // A person works the scene on this page (Studio's viewport): what is drawn for them only, drawn
    work: on => { worked = !!on; redraw() },
    // Drawn at a part of the film's size while it is worked live (a take recorded as the clip plays), or at its size again
    draft: on => { for (const s of stages) s.draft?.(on) },
    // What draws the stages (the graphics card, or software), in its own words
    drawnWith: () => each(s => s.drawnWith())
  }
}

// What is measured wrong in 3D, as sentences: the scene posed every STAGED seconds, a fault
// that lasts LASTING seconds or more said once with its seconds and its worst
const STAGED = 0.2, LASTING = 0.3
const metres = v => `${Math.round(v * 100) / 100} m`
const SAID = {
  none: () => 'no figure is in the picture',
  inside: f => `the camera is inside ${f.what}`,
  sink: f => `${f.who}'s feet sink ${metres(f.amount)} into what is under them`,
  within: f => `${f.who} stands inside ${f.what}`,
  through: f => `${f.who} goes through ${f.what}`,
  reach: f => `${f.who}'s ${f.what} stays ${metres(f.amount)} from ${f.to} while it reaches for it`
}
function staging(frame, shown, frames, fps) {
  if (!stages.length) return []
  const was = shown()
  const step = Math.max(1, Math.round(STAGED * fps))
  const runs = new Map(), done = []
  const apart = casts.flatMap(c => c.figures ?? [])
  for (let f = 0; f < frames; f += step) {
    frame(f)
    const here = new Map()
    const camera = stages[0].camera
    const seen = casts.map(c => c.faults?.(camera)).filter(Boolean)
    for (const r of seen) for (const x of r.faults) here.set(x.key, x)
    if (seen.some(r => r.seen === false) && !seen.some(r => r.seen)) here.set('none', { kind: 'none' })
    const within = stages[0].inside?.(apart)
    if (within) here.set(`inside:${within}`, { kind: 'inside', what: within })
    for (const [k, x] of here) {
      const run = runs.get(k)
      if (run) { run.to = f + step; run.fault.amount = Math.max(run.fault.amount ?? 0, x.amount ?? 0) }
      else runs.set(k, { from: f, to: f + step, fault: { ...x } })
    }
    for (const [k, run] of runs) if (!here.has(k)) { done.push(run); runs.delete(k) }
  }
  done.push(...runs.values())
  frame(was)
  const at = f => Math.round((Math.min(f, frames) / fps) * 10) / 10
  // An empty picture may be meant (a road ahead, a landscape): said so, to be left when it is
  const meant = { none: ': leave it if the shot is meant to show no one' }
  const said = done.filter(r => (Math.min(r.to, frames) - r.from) / fps >= LASTING - 1e-6).map(r => `${SAID[r.fault.kind](r.fault)} (${at(r.from)}–${at(r.to)} s)${meant[r.fault.kind] ?? ''}`)
  // What the walks go through, however briefly (its seconds already the clip's)
  const s = v => Math.round(v * 100) / 100
  for (const c of casts) for (const r of c.crossed?.() ?? []) said.push(`${r.who} walks through ${r.what} (${s(r.from)}–${s(r.to)} s)`)
  return said
}

// --- Actions ---------------------------------------------------------------------

// An action of the action packs by its name (<pack id>:<clip id>), as the host
// keeps them: { url, clip, from, to } (a glTF animation's name, a part of the file)
export async function actionOf(name) {
  if (!host.action) throw new Error(`${name}: this host gives no actions`)
  const a = await host.action(name)
  if (!a) throw new Error(`no action ${name} here`)
  return a
}
