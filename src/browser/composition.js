// One data-driven layer. Also usable alongside hand-authored draw functions.
import { accent } from './accents.js'
import { arrange, place, planLabels, viewport } from './shared/layout.js'
import { elements } from './shared/elements.js'
import { channel, progress } from './motion.js'

const defaults = { x: 0, y: 0, rotate: 0, scale: 1, opacity: 1 }
function channels(e) {
  const result = {}
  for (const [field, base] of Object.entries(defaults)) {
    const keys = (e.keys ?? []).filter(k => field in k).map(k => ({ at: k.at, value: k[field], ease: k.ease ?? e.ease }))
    if (!keys.length || keys[0].at > 0) keys.unshift({ at: 0, value: e[field] ?? base, ease: e.ease })
    result[field] = channel(keys)
  }
  return result
}

function pose(e, tracks, elapsed, remaining) {
  const t = e.loop ? elapsed % e.loop : elapsed
  const state = {}
  for (const field of Object.keys(defaults)) {
    let value = tracks[field](t)
    for (const [fx, time] of [[e.enter, elapsed], [e.exit, remaining]]) {
      if (!fx || time >= fx.duration) continue
      const amount = 1 - progress(time, 0, fx.duration, fx.ease)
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
  let view
  const layer = document.createElement('div')
  layer.dataset.composition = ''
  Object.assign(layer.style, { position: 'absolute', inset: '0', overflow: 'hidden' })
  const parent = ctx.layer ?? ctx.root
  const backdrop = document.createElement('div')
  Object.assign(backdrop.style, { position: 'absolute', inset: '0' })
  parent.append(backdrop, layer)
  let source, rows, layout
  function mount(data) {
    rows = elements(data)
    view = viewport(ctx, data.frame)
    const { width, height } = view.stage
    backdrop.style.backgroundColor = data.background ?? 'transparent'
    Object.assign(layer.style, { left: (view.x ?? 0) + 'px', top: (view.y ?? 0) + 'px', width: width + 'px', height: height + 'px' })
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
        textAlign: align, whiteSpace: 'pre-wrap', textWrap: 'balance', overflowWrap: 'anywhere', objectFit: e.fit ?? 'contain',
        objectPosition: (e.focus ?? [0.5, 0.5]).map(n => n * 100 + '%').join(' '),
        letterSpacing: (e.tracking ?? 0) + 'em',
        color: e.color ?? '#111', backgroundColor: e.background ?? 'transparent',
        font: (e.weight ?? 500) + ' ' + (e.font ?? 0.06) * Math.min(width, height) + 'px/1.1 system-ui',
        borderRadius: (e.radius ?? 0) * Math.min(width, height) + 'px'
      })
      // Keep animated glyphs on the same compositing path across opaque
      // and translucent frames, even when the first seek lands after entry.
      if (!e.image && (e.enter || e.exit || e.keys || e.follow || e.avoid)) node.style.willChange = 'transform, opacity'
      layer.append(node)
      return node
    })
    for (const row of rows) {
      row.node = nodes[row.i]
      row.tracks = channels(row.e)
      row.effect = accent(row.node, row.e)
    }
    layout = arrange(rows, data.layouts ?? [], view)
    planLabels(rows, view)
    source = data
  }
  mount(ctx.data)
  return t => {
    if (source !== ctx.data) mount(ctx.data)
    const { width, height } = view.stage
    layout(t)
    const poses = new Map()
    for (const row of rows) {
      const { e, from, to, node, origin, effect } = row
      effect?.(Math.max(0, t - from))
      const p = pose(e, row.tracks, Math.max(0, t - from), Math.max(0, to - t))
      if (origin) { p.x += origin[0]; p.y += origin[1] }
      const parent = poses.get(e.follow)
      if (parent) { p.x += parent.x; p.y += parent.y }
      place(row, p, poses, view, t >= from && t < to)
      poses.set(e.id, p)
      node.style.visibility = t >= from && t < to ? 'visible' : 'hidden'
      const x = p.x * width, y = p.y * height
      const tx = e.text ? Math.round(x) : x, ty = e.text ? Math.round(y) : y
      node.style.transform = 'translate(' + tx + 'px,' + ty + 'px) rotate(' + p.rotate + 'deg) scale(' + p.scale + ')'
      node.style.opacity = String(p.opacity)
    }
  }
}

const painters = new WeakMap()
export function setup(ctx) { painters.set(ctx, composition(ctx)) }
export function draw(t, ctx) { painters.get(ctx)(t) }
