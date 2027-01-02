// Time in seconds. No clock or remembered playhead: seeking backward and
// rendering a single frame produce the same values as playing from zero.
import { ease, progress } from './shared/curves.js'
export { progress }

// Compile one numeric or vector channel once. Canvas coordinates, CSS
// properties, WebGL uniforms and camera keys use the same outgoing ease.
export function channel(keys) {
  if (!Array.isArray(keys) || !keys.length) throw new Error('Expected a nonempty channel')
  const vector = Array.isArray(keys[0]?.value)
  const width = vector ? keys[0].value.length : 1
  const rows = keys.map((key, i) => {
    const { at, value, ease: curve = 'smooth' } = key
    const values = vector ? value : [value]
    if (!Number.isFinite(at) || (i && at <= keys[i - 1].at) || !Array.isArray(values) ||
        !width || values.length !== width || !values.every(Number.isFinite)) throw new Error('Invalid channel key ' + i)
    ease(curve, 0)
    return { at, values: values.slice(), curve }
  })
  return t => {
    if (!Number.isFinite(t)) throw new Error('Expected finite seconds')
    let lo = 0, hi = rows.length
    while (lo + 1 < hi) {
      const m = Math.floor((lo + hi) / 2)
      if (rows[m].at <= t) lo = m
      else hi = m
    }
    const a = rows[lo], b = rows[lo + 1]
    const u = b ? progress(t, a.at, b.at, a.curve) : 0
    const mix = (v, i) => u ? v + (b.values[i] - v) * u : v
    return vector ? a.values.map(mix) : mix(a.values[0], 0)
  }
}

// Enter each row at "at", land at "hit", hold until the next row.
// The initial state is fully present at zero. Use separate sequences for
// overlapping actions. Payload fields belong to the scene.
export function sequence(rows) {
  if (!Array.isArray(rows) || !rows.length || rows[0]?.at !== 0) throw new Error('Start a sequence at zero')
  const keys = rows.map((row, i) => {
    const { at, hit = at, ease: curve = 'smooth' } = row
    if (!Number.isFinite(at) || !Number.isFinite(hit) || hit < at || (!i && hit !== 0) ||
        (i && (at <= rows[i - 1].at || at < rows[i - 1].hit))) {
      throw new Error('Invalid or overlapping sequence row ' + (i + 1))
    }
    ease(curve, 0)
    return { ...row, at, hit, ease: curve }
  })
  return {
    marks: [...new Set(keys.flatMap(k => [k.at, (k.at + k.hit) / 2, k.hit]))],
    at(t) {
      const index = Math.max(0, keys.findLastIndex(k => k.at <= t))
      const to = keys[index], from = keys[Math.max(0, index - 1)]
      const u = progress(t, to.at, to.hit, to.ease)
      return { from, to, u, index, position: index ? index - 1 + u : 0 }
    }
  }
}
