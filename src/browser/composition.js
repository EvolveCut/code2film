// One data-driven layer. Also usable alongside hand-authored draw functions.
import { elements } from './shared/elements.js'
import { progress } from './motion.js'

const defaults = { x: 0, y: 0, rotate: 0, scale: 1, opacity: 1 }
function pose(e, elapsed, remaining) {
  const t = e.loop ? elapsed % e.loop : elapsed
  const state = {}
  for (const [field, base] of Object.entries(defaults)) {
    let value = e[field] ?? base, at = 0
    for (const key of e.keys ?? []) {
      if (!(field in key)) continue
      if (key.at > t) {
        value += (key[field] - value) * progress(t, at, key.at)
        break
      }
      value = key[field]
      at = key.at
    }
    for (const [fx, time] of [[e.enter, elapsed], [e.exit, remaining]]) {
      if (!fx || time >= fx.duration) continue
      const amount = 1 - progress(time, 0, fx.duration)
      if (field === 'opacity' || field === 'scale') {
        const factor = fx[field] ?? (field === 'opacity' ? 0 : 1)
        value *= 1 + (factor - 1) * amount
      }
      else value += (fx[field] ?? 0) * amount
    }
    state[field] = value
  }
  return state
}

export function composition(ctx) {
  const { width, height } = ctx.stage
  const layer = document.createElement('div')
  Object.assign(layer.style, { position: 'absolute', inset: '0', overflow: 'hidden' })
  const parent = ctx.layer ?? ctx.root
  parent.append(layer)
  let source, rows
  function mount(data) {
    rows = elements(data)
    layer.replaceChildren()
    const nodes = data.elements.map(e => {
      const node = document.createElement(e.image ? 'img' : 'div')
      node.dataset.element = e.id
      if (e.image) node.src = ctx.asset ? ctx.asset(e.image) : e.image
      else node.textContent = e.text ?? ''
      const align = e.align ?? 'left'
      Object.assign(node.style, {
        position: 'absolute', top: '0', left: '0', boxSizing: 'border-box',
        width: (e.w ?? 1) * width + 'px', height: (e.h ?? 1) * height + 'px',
        display: 'flex', alignItems: 'center', justifyContent: { left: 'start', right: 'end', center: 'center' }[align],
        textAlign: align, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', objectFit: 'contain',
        color: e.color ?? '#111', backgroundColor: e.background ?? 'transparent',
        font: (e.weight ?? 500) + ' ' + (e.font ?? 0.06) * Math.min(width, height) + 'px/1.1 system-ui',
        borderRadius: (e.radius ?? 0) * Math.min(width, height) + 'px'
      })
      // Keep animated glyphs on the same compositing path across opaque
      // and translucent frames, even when the first seek lands after entry.
      if (e.enter || e.exit || e.keys || e.follow) node.style.willChange = 'transform, opacity'
      layer.append(node)
      return node
    })
    for (const row of rows) row.node = nodes[row.i]
    source = data
  }
  mount(ctx.data)
  return t => {
    if (source !== ctx.data) mount(ctx.data)
    const poses = new Map()
    for (const { e, from, to, node } of rows) {
      const p = pose(e, Math.max(0, t - from), Math.max(0, to - t))
      const parent = poses.get(e.follow)
      if (parent) { p.x += parent.x; p.y += parent.y }
      poses.set(e.id, p)
      node.style.visibility = t >= from && t < to ? 'visible' : 'hidden'
      node.style.transform = 'translate(' + p.x * width + 'px,' + p.y * height + 'px) rotate(' + p.rotate + 'deg) scale(' + p.scale + ')'
      node.style.opacity = String(p.opacity)
    }
  }
}

const painters = new WeakMap()
export function setup(ctx) { painters.set(ctx, composition(ctx)) }
export function draw(t, ctx) { painters.get(ctx)(t) }
