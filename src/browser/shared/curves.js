// Pure time curves. Control points stay in the unit square so a keyed
// trajectory remains inside the bounds used for collision avoidance.
const presets = {
  smoothstep: u => u * u * (3 - 2 * u),
  smooth: u => u * u * u * (u * (u * 6 - 15) + 10),
  linear: u => u,
  in: u => u * u * u,
  out: u => 1 - (1 - u) ** 3,
  hold: u => u < 1 ? 0 : 1
}

function simple(curve) {
  if (typeof curve === 'string') return Object.hasOwn(presets, curve)
  return Array.isArray(curve) && curve.length === 4 && curve.every(n => Number.isFinite(n) && n >= 0 && n <= 1)
}

export function validCurve(curve) {
  if (simple(curve)) return true
  return !!curve && typeof curve === 'object' && !Array.isArray(curve) &&
    Object.keys(curve).every(k => ['curve', 'frames', 'fps'].includes(k)) &&
    simple(curve.curve) && Number.isSafeInteger(curve.frames) && curve.frames > 0 &&
    Number.isFinite(curve.fps) && curve.fps > 0
}

const cubic = (a, b, t) => 3 * (1 - t) * t * ((1 - t) * a + t * b) + t ** 3

export function ease(curve, u, duration = 1) {
  if (!validCurve(curve)) throw new Error('Expected a named ease, [x1,y1,x2,y2] in 0..1 or {curve,frames,fps}')
  if (u <= 0) return 0
  if (u >= 1) return 1
  if (typeof curve === 'object' && !Array.isArray(curve)) {
    const steps = duration * curve.fps / curve.frames
    u = Math.floor(u * steps + 1e-9) / steps
    curve = curve.curve
  }
  if (typeof curve === 'string') return presets[curve](u)
  const [x1, y1, x2, y2] = curve
  let lo = 0, hi = 1
  for (let i = 0; i < 30; i++) {
    const t = (lo + hi) / 2
    if (cubic(x1, x2, t) < u) lo = t
    else hi = t
  }
  return cubic(y1, y2, (lo + hi) / 2)
}

export function progress(t, at, hit, curve = 'smooth') {
  if (![t, at, hit].every(Number.isFinite) || hit < at) throw new Error('Expected finite seconds with at <= hit')
  if (t < at) return 0
  if (t >= hit) return 1
  return ease(curve, (t - at) / (hit - at), hit - at)
}
