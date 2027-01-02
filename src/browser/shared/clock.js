// The scene's time from the clip's: the integral of a rate eased from key to key (smoothest
// step, whose integral is u⁶ − 3u⁵ + 2.5u⁴), and back (by halving, the time only going forward)
const SLOWEST = 0.02
export function clock(keys) {
  if (!keys?.length) return { at: t => t, back: s => s }
  for (const k of keys) {
    if (!Number.isFinite(k.at) || !Number.isFinite(k.rate) || !(k.rate >= SLOWEST)) throw new Error(`speed: each key an at and a rate of ${SLOWEST} or more (${JSON.stringify(k)})`)
  }
  const ks = [...keys].sort((a, b) => a.at - b.at)
  const eased = u => u ** 6 - 3 * u ** 5 + 2.5 * u ** 4
  // The scene's time at each key
  const sums = [ks[0].rate * ks[0].at]
  for (let i = 1; i < ks.length; i++) sums.push(sums[i - 1] + (ks[i].at - ks[i - 1].at) * (ks[i - 1].rate + (ks[i].rate - ks[i - 1].rate) * 0.5))
  const at = t => {
    if (t <= ks[0].at) return ks[0].rate * t
    const i = ks.findLastIndex(k => k.at <= t)
    if (i === ks.length - 1) return sums[i] + ks[i].rate * (t - ks[i].at)
    const h = ks[i + 1].at - ks[i].at, u = (t - ks[i].at) / h
    return sums[i] + h * (ks[i].rate * u + (ks[i + 1].rate - ks[i].rate) * eased(u))
  }
  const back = s => {
    let lo = Math.min(0, s / SLOWEST) - 1, hi = Math.max(0, s / SLOWEST) + 1
    for (let n = 0; n < 60; n++) { const mid = (lo + hi) / 2; if (at(mid) < s) lo = mid; else hi = mid }
    return (lo + hi) / 2
  }
  return { at, back }
}
