// code2film check <scene.html>: is the scene a function of its time?
//   - it loads and draws without an error
//   - a frame is the same picture whatever was drawn before it: some frames
//     are drawn in order, again in reverse, and once more on a page loaded
//     anew, and each frame's three pictures must be the same
//   - its first frame has a picture in it
//   - how long a frame takes
// A problem is { level: 'error' | 'warning', check, message }.

import { read } from './data.mjs'
import crypto from 'node:crypto'
import { serve } from './serve.mjs'
import { openScene } from './browser.mjs'
import { blank } from './png.mjs'

const SLOW = 100 // ms a frame, the same line EvolveCut draws
const hash = b => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16)

// Up to n frames spread over the film, the first and the last among them
const spread = (frames, n) => [...new Set(Array.from({ length: Math.min(n, frames) }, (_, i) => Math.round((i * (frames - 1)) / Math.max(1, Math.min(n, frames) - 1))))]

// A successful data edit reports both the old and new lifetimes, including
// dependent labels and layout peers. Never sample a gap between intervals.
function affectedFrames(change, film) {
  if (change?.dry || !Array.isArray(change?.ranges) || !change.ranges.length) throw new Error('Expected a committed element edit receipt')
  const selected = new Set()
  const boundary = t => {
    const f = Math.floor(t * film.fps)
    return f / film.fps >= t ? f : f + 1
  }
  for (const span of change.ranges) {
    if (!Array.isArray(span) || span.length !== 2) throw new Error('Invalid change range')
    const [from, end] = span
    if (!Number.isFinite(from) || from < 0 || (end !== null && (!Number.isFinite(end) || end <= from))) throw new Error('Invalid change seconds')
    const to = end === null ? film.frames : Math.min(film.frames, boundary(end))
    for (let f = boundary(from); f < to; f++) selected.add(f)
  }
  if (!selected.size) throw new Error('No affected frames in this film')
  return selected
}

export async function check(file, { browser, samples = 8, frames = [], seconds = [], change } = {}) {
  const verify = () => {
    if (change === undefined) return
    if (!file.endsWith('.html') || !change?.rev || read(file.slice(0, -5) + '.json').rev !== change.rev) throw new Error('Stale or missing edit receipt')
    if (frames.length || seconds.length) throw new Error('Use --changed alone or specify frames and seconds')
  }
  verify()
  const server = await serve(file)
  const problems = []
  const problem = (level, check, message) => problems.push({ level, check, message })
  let scene = null
  try {
    scene = await openScene(server.url, { browser })
    const { film } = scene
    const selected = change ? affectedFrames(change, film) : new Set(spread(film.frames, samples))
    const marks = change ? [] : film.marks ?? []
    if (!Array.isArray(marks)) throw new Error('film.marks must be an array of seconds')
    const cues = [...marks, ...seconds].map(t => {
      if (!Number.isFinite(t) || t < 0 || t > film.seconds) throw new Error('film mark out of range: ' + t)
      // The first frame at or after a cue, including a hold at the film end.
      return Math.min(film.frames - 1, Math.ceil(t * film.fps - 1e-9))
    })
    for (const f of [...frames, ...cues]) {
      if (!Number.isInteger(f) || f < 0 || f >= film.frames) throw new Error('frame out of range: ' + f)
      for (let n = Math.max(0, f - 1); n <= Math.min(f + 1, film.frames - 1); n++) selected.add(n)
    }
    const which = [...selected].sort((a, b) => a - b)
    const seen = new Map(which.map(f => [f, []]))
    const times = []
    const reported = new Set()

    const pass = async order => {
      for (const f of order) {
        const t0 = performance.now()
        const png = await scene.frame(f)
        times.push({ f, ms: performance.now() - t0 })
        seen.get(f).push(hash(png))
        if (seen.get(f).length === 1) {
          if (blank(png)) problem('warning', 'blank', 'frame ' + f + ' is a single colour')
          for (const issue of await scene.evaluate('SF.layout()')) {
            const key = JSON.stringify([issue.check, issue.id, issue.detail])
            if (reported.has(key)) continue
            reported.add(key)
            problem('warning', issue.check, issue.id + ' at ' + issue.time.toFixed(3) + 's: ' + issue.detail)
          }
        }
      }
    }
    await pass(which)
    await pass([...which].reverse())
    const drawnWith = await scene.evaluate('SF.drawnWith()')
    const objects = await scene.evaluate('SF.objects().length')
    for (const e of await scene.errors()) problem('error', 'draw', e)
    scene.close()
    scene = await openScene(server.url, { browser })
    await pass([...which.slice(1), which[0]])
    for (const e of await scene.errors()) if (!problems.some(p => p.message === e)) problem('error', 'draw', e)

    for (const [f, hashes] of seen) {
      if (new Set(hashes).size > 1) problem('error', 'same', `frame ${f} is not always the same picture (${hashes.join(', ')}): something in it depends on what was drawn before`)
    }

    // The first drawing of each page compiles and uploads: not a frame's own time
    const steady = times.slice(1).filter((_, i) => i !== which.length * 2 - 1).map(t => t.ms).sort((a, b) => a - b)
    const median = steady.length ? Math.round(steady[Math.floor(steady.length / 2)]) : 0
    const slowest = steady.length ? Math.round(steady.at(-1)) : 0
    if (median > SLOW) problem('warning', 'slow', `a frame takes ${median} ms to draw and capture (over ${SLOW})`)

    verify()
    return {
      ok: !problems.some(p => p.level === 'error'),
      film, frames: which, problems,
      time: { median, slowest },
      drawnWith, objects
    }
  } finally {
    scene?.close()
    server.close()
  }
}
