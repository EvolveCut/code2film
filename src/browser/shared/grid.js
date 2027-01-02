// The grid is solved in normalized shares, then rounded at shared cell
// edges. Recomputing from clip time prevents drift over repeated seeks.
import { progress, validCurve } from './curves.js'

function shares(values, count) {
  if (!Array.isArray(values) || values.length !== count || !values.every(n => Number.isFinite(n) && n > 0)) {
    throw new Error('Expected one positive weight per grid member')
  }
  const sum = values.reduce((total, n) => total + n, 0)
  if (!Number.isFinite(sum)) throw new Error('Invalid grid weight sum')
  return values.map(n => n / sum)
}

export function gridKeys(group, bpm = 120) {
  const { weights, ids } = group
  if (!Array.isArray(weights) || !weights.length) throw new Error('Expected grid weights')
  if (typeof weights[0] === 'number') return [{ at: 0, values: shares(weights, ids.length) }]
  let last = -1
  return weights.map((key, i) => {
    if (!key || (key.at === undefined) === (key.beat === undefined)) throw new Error('Use at or beat for grid key ' + i)
    if (key.beat !== undefined && !Number.isFinite(key.beat)) throw new Error('Invalid beat')
    const at = key.at ?? key.beat * 60 / bpm
    if (!Number.isFinite(at) || at < 0 || at <= last) throw new Error('Expected increasing grid times at key ' + i)
    last = at
    if (key.ease !== undefined && !validCurve(key.ease)) throw new Error('Invalid grid ease at key ' + i)
    return { at, values: shares(key.values, ids.length), ease: key.ease }
  })
}

export function grid(group, peers, rect, gap, ctx) {
  const { width, height } = ctx.stage
  const keys = gridKeys(group, ctx.data.bpm)
  const column = !group.axis || group.axis === 'auto' ? height > width || rect.h > rect.w : group.axis === 'column'
  const length = (column ? rect.h : rect.w) - gap * (peers.length - 1)
  if (keys.some(k => k.values.some(v => length * v < 1))) throw new Error('Grid too small: ' + group.ids.join(','))
  for (const row of peers) row.gridBounds = rect
  return t => {
    const index = Math.max(0, keys.findLastIndex(k => k.at <= t))
    const a = keys[index], b = keys[index + 1]
    const u = b ? progress(t, a.at, b.at, a.ease) : 0
    let offset = 0
    for (const [i, row] of peers.entries()) {
      let share = a.values[i]
      if (b) share += (b.values[i] - share) * u
      const x = rect.x + (column ? 0 : offset), y = rect.y + (column ? offset : 0)
      const right = x + (column ? rect.w : share * length), bottom = y + (column ? share * length : rect.h)
      row.origin = [Math.round(x) / width, Math.round(y) / height]
      row.node.style.width = Math.round(right) - Math.round(x) + 'px'
      row.node.style.height = Math.round(bottom) - Math.round(y) + 'px'
      offset += share * length + gap
    }
  }
}
