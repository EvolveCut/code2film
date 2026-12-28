// Time in seconds. No clock or remembered playhead: seeking backward and
// rendering a single frame produce the same values as playing from zero.
import { ease } from './keys.js'

export function progress(t, at, hit, curve = 'smooth') {
  if (![t, at, hit].every(Number.isFinite) || hit < at) throw new Error('Expected finite seconds with at <= hit')
  if (t < at) return 0
  if (t >= hit) return 1
  return ease(curve, (t - at) / (hit - at))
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
