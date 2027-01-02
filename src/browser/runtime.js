// The scene's side of code2film: it runs in the scene's own frame (a page
// of the film's size), loads the scene's modules and draws frame f as a
// function of its time. Whoever shows or captures the scene drives it
// through window.SF.
//
// A scene's module may export
//   film                  { width, height, fps, seconds, seed }
//   setup(ctx)            once; may be async (awaited: models, textures)
//   draw(t, ctx)          each frame, t in seconds from the scene's start
// ctx.data is the scene's data: the .json of its name beside it (its shots,
// what its figures do, whatever it keeps there), {} when there is none. A
// frame is a function of t and of that data.
//
// The rules of a frame (what the scene's code may not reach, its random
// numbers, its animations held at t, its objects) are core.js's, the layer
// EvolveCut's clip runtime is built on too; this is only the host: the page the
// server gives, the film, the data, the actions of the action packs.

import { inspectLayout } from './inspect-layout.js'
import { configure, drawFrame, mulberry32, objects, real, runAsync, settled, timeline } from './core.js'

const boot = window.__sfBoot
const FILM = { width: 1920, height: 1080, fps: 30, seconds: 5, seed: 1 }

let seed = FILM.seed

// --- The scene ----------------------------------------------------------------

const root = document.getElementById('stage')
// A scene's animations never run on the page's clock, not even between
// loading and the first frame: one that ran for a moment is drawn by the
// compositor from then on, and its in-between frames come out a little
// different (text a few levels off) from a page where it never ran. The
// markup comes inert (a template); put on the stage, its CSS animations
// and transitions are held in the same task, before any frame is drawn,
// and again after setup (what setup started)
const hold = () => { for (const a of document.getAnimations()) a.pause() }
root.append(document.getElementById('markup').content)
hold()
const mods = []
let film = FILM
let ctx = null
// The frame on the page now
let shown = 0
const errors = []
const fail = (where, e) => { const m = `${where}: ${e?.message ?? e}`; if (!errors.includes(m)) errors.push(m) }
// Whose the code running is, for core.js: one scene, turn 0 for loading and setup, f + 1 for frame f
const owner = where => ({ salt: 0, turn: 0, onError: m => fail(where, m) })
const drawing = owner('frame')

// The scene's own files (the server's), and the actions of the action packs as the server gives them
configure({
  fetchable: url => new URL(url).origin === location.origin,
  action: async name => {
    const got = await real.fetch(`/__action/${encodeURIComponent(name)}`)
    if (!got.ok) throw new Error(await got.text())
    return got.json()
  }
})

async function load() {
  for (const url of boot.scripts) {
    const mod = await runAsync(owner('import'), () => import(url))
    if (mod) mods.push(mod)
  }
  film = { ...FILM, ...mods.find(m => m.film)?.film }
  seed = film.seed
  configure({ seed })
  Object.assign(root.style, { width: `${film.width}px`, height: `${film.height}px` })
  let data = {}
  try {
    const got = await real.fetch('/__data')
    if (!got.ok) throw new Error(await got.text())
    data = await got.json()
  } catch (e) { fail('data', e) }
  ctx = Object.freeze({
    root,
    data,
    stage: Object.freeze({ width: film.width, height: film.height }),
    d: film.seconds,
    fps: film.fps,
    seed,
    // The scene's own randomness: stream n, the same numbers every time
    rng: (n = 0) => mulberry32((seed ^ Math.imul(n + 1, 2654435761)) >>> 0),
    // A timeline of an animation library (GSAP's, anything with seek(t)), held and moved to t every frame
    timeline
  })
  for (const m of mods) if (m.setup) await runAsync(owner('setup'), () => m.setup(ctx))
  hold()
}

function frame(f) {
  if (!ctx) return
  const t = f / film.fps
  drawing.turn = f + 1
  drawing.onError = m => fail(`frame ${f}`, m)
  const draws = mods.filter(m => m.draw)
  drawFrame(drawing, t, draws.length ? at => { for (const m of draws) m.draw(at, ctx) } : null)
  shown = f
}

// --- Its objects (the stages a scene made register in core.js) ----------------------

const api = {
  get film() { return { ...film, frames: Math.max(1, Math.round(film.seconds * film.fps)) } },
  get errors() { return [...errors] },
  frame,
  ...objects(frame, () => shown),
  layout: () => inspectLayout(root, shown / film.fps),
  // What the last frame asked for is on the page: fonts loaded, pictures
  // decoded, one repaint. Whoever captures the frame waits for this
  settled: () => settled((src, e) => fail(`picture ${src}`, e))
}

// ready: the scene is loaded and set up (resolves to SF itself)
api.ready = load()
window.SF = api
