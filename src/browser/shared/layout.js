import { grid, gridKeys } from './grid.js'

// Allocate one contiguous box around fixed obstacles, then arrange peers
// inside it. All geometry is in stage pixels after this conversion.
function box(e, width, height) {
  return { x: (e.x ?? 0) * width, y: (e.y ?? 0) * height, w: (e.w ?? 1) * width, h: (e.h ?? 1) * height }
}

function free(rect, obstacle, gap) {
  const { x, y, w, h } = rect
  const l = obstacle.x - gap, r = obstacle.x + obstacle.w + gap
  const t = obstacle.y - gap, b = obstacle.y + obstacle.h + gap
  if (x >= r || y >= b || x + w <= l || y + h <= t) return [rect]
  return [
    { x, y, w: l - x, h }, { x: r, y, w: x + w - r, h },
    { x, y, w, h: t - y }, { x, y: b, w, h: y + h - b }
  ].filter(a => a.w > 0 && a.h > 0)
}

// Discard contained rectangles, keeping alternative sides until *all*
// obstacles are accounted for. A greedy first cut can strand a whole row.
function spaces(rect, obstacles, gap) {
  let options = [rect]
  for (const obstacle of obstacles) {
    const next = options.flatMap(r => free(r, obstacle, gap)).sort((a, b) => b.w * b.h - a.w * a.h)
    options = []
    for (const a of next) {
      if (!options.some(b => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h)) options.push(a)
    }
  }
  return options
}

function bounds(width, height, safe, useSafe) {
  if (!useSafe) return { x: 0, y: 0, w: width, h: height }
  return safe ?? { x: width * 0.05, y: height * 0.05, w: width * 0.9, h: height * 0.9 }
}

// Resolve all fractional positions against one content box, including
// headers and footers outside groups. The scene backdrop stays full bleed.
export function viewport(ctx, frame) {
  if (!frame || frame === 'stage') return ctx
  const { x, y, w, h } = bounds(ctx.stage.width, ctx.stage.height, ctx.safe, true)
  const bottom = frame === 'aboveCaptions' && ctx.band ? Math.min(y + h, ctx.band.y) : y + h
  if (bottom <= y || w <= 0) throw new Error('No usable safe area')
  const safe = { x: 0, y: 0, w, h: bottom - y }
  let band = null
  if (ctx.band && frame === 'safe') band = { ...ctx.band, x: ctx.band.x - x, y: ctx.band.y - y }
  return { stage: { width: w, height: safe.h }, safe, band, x, y, data: ctx.data }
}

// A label must not jump between disconnected pockets as the nearest side
// changes. Bound each obstacle over the whole label lifetime, then pick
// one pocket that minimizes the worst detour at either end of the motion.
function envelope(row, byId, width, height) {
  const { e, node, origin = [0, 0] } = row
  const keys = e.keys ?? []
  const parent = byId.get(e.follow)?.travel
  const extent = (key, dimension, offset) => {
    const values = [e[key] ?? 0, ...keys.flatMap(k => k[key] === undefined ? [] : [k[key]])]
    const extras = [0, e.enter?.[key] ?? 0, e.exit?.[key] ?? 0]
    return [
      (offset + Math.min(...values) + Math.min(...extras)) * dimension + (parent?.[key][0] ?? 0),
      (offset + Math.max(...values) + Math.max(...extras)) * dimension + (parent?.[key][1] ?? 0)
    ]
  }
  const x = extent('x', width, origin[0]), y = extent('y', height, origin[1])
  const w = parseFloat(node.style.width), h = parseFloat(node.style.height)
  const scale = Math.max(1, Math.abs(e.scale ?? 1), ...keys.map(k => Math.abs(k.scale ?? 1))) *
    Math.max(1, Math.abs(e.enter?.scale ?? 1), Math.abs(e.exit?.scale ?? 1))
  const turns = e.rotate || e.enter?.rotate || e.exit?.rotate || keys.some(k => k.rotate)
  const bw = (turns ? Math.hypot(w, h) : w) * scale, bh = (turns ? Math.hypot(w, h) : h) * scale
  return { x, y, bw, bh, box: { x: x[0] + (w - bw) / 2, y: y[0] + (h - bh) / 2, w: x[1] - x[0] + bw, h: y[1] - y[0] + bh } }
}

export function planLabels(rows, ctx) {
  if (!rows.some(row => row.obstacles.length || row.e.avoidBand)) return
  const { width, height } = ctx.stage
  const byId = new Map(rows.map(r => [r.e.id, r]))
  for (const row of rows) {
    const { e, obstacles, from, to } = row
    const travel = envelope(row, byId, width, height)
    if (row.gridBounds) travel.box = row.gridBounds
    row.travel = travel
    if (!obstacles.length && !e.avoidBand) continue
    const others = obstacles.map(id => byId.get(id)).filter(o => o.to > from && o.from < to).map(o => o.travel.box)
    if (e.avoidBand && ctx.band) others.push(ctx.band)
    const area = bounds(width, height, ctx.safe, e.safe)
    const gap = clearance(e, width, height)
    let best = Infinity
    for (const r of spaces(area, others, gap)) {
      if (r.w < travel.bw || r.h < travel.bh) continue
      const dx = Math.max(0, r.x - travel.box.x, travel.box.x + travel.box.w - r.x - r.w)
      const dy = Math.max(0, r.y - travel.box.y, travel.box.y + travel.box.h - r.y - r.h)
      const cost = dx * dx + dy * dy
      if (cost < best) { best = cost; row.lane = r }
    }
    if (row.lane) row.travel.box = row.lane
  }
}

const clearance = (e, width, height) => (e.gap ?? 0.02) * Math.min(width, height) + (e.text ? 1 : 0)

// The nearest permitted translation for a moving label. It depends on
// this frame only, including when a target has rotated or scaled.
export function place(row, pose, poses, ctx, visible) {
  const { width, height } = ctx.stage
  const { e, node, obstacles } = row
  const w = parseFloat(node.style.width), h = parseFloat(node.style.height)
  const a = pose.rotate * Math.PI / 180
  const c = Math.abs(Math.cos(a) * pose.scale), s = Math.abs(Math.sin(a) * pose.scale)
  const bw = w * c + h * s, bh = h * c + w * s
  const x = pose.x * width + (w - bw) / 2, y = pose.y * height + (h - bh) / 2
  pose.box = { x, y, w: bw, h: bh }
  pose.visible = visible && pose.opacity > 0 && bw > 0 && bh > 0
  if (!pose.visible || !(e.avoid || e.safe || e.avoidBand)) return
  const others = obstacles.map(id => poses.get(id)).filter(p => p.visible).map(p => p.box)
  if (e.avoidBand && ctx.band) others.push(ctx.band)
  const area = bounds(width, height, ctx.safe, e.safe)
  const gap = clearance(e, width, height)
  let distance = Infinity, dx = 0, dy = 0
  // If an earlier label moves into the lane, recompute for this frame.
  const lane = row.lane
  const clear = lane && others.every(b => lane.x >= b.x + b.w + gap - 1e-6 || lane.y >= b.y + b.h + gap - 1e-6 ||
    lane.x + lane.w <= b.x - gap + 1e-6 || lane.y + lane.h <= b.y - gap + 1e-6)
  for (const r of clear ? [lane] : spaces(area, others, gap)) {
    if (r.w < bw - 1e-6 || r.h < bh - 1e-6) continue
    const moveX = Math.max(r.x, Math.min(x, r.x + r.w - bw)) - x
    const moveY = Math.max(r.y, Math.min(y, r.y + r.h - bh)) - y
    const d = moveX ** 2 + moveY ** 2
    if (d < distance) { distance = d; dx = moveX; dy = moveY }
  }
  if (!Number.isFinite(distance)) {
    node.dataset.conflict = obstacles.join(',') || 'safe area'
    return
  }
  delete node.dataset.conflict
  pose.x += dx / width
  pose.y += dy / height
  pose.box.x += dx
  pose.box.y += dy
}

export function groups(data) {
  const layouts = data.layouts ?? []
  if (!Array.isArray(layouts)) throw new Error('Expected layouts array')
  const items = new Map(data.elements.map(e => [e.id, e]))
  const used = new Set(), names = new Set()
  for (const g of layouts) {
    if (!Array.isArray(g?.ids) || !g.ids.length || !Array.isArray(g.avoid ?? [])) throw new Error('Layout needs ids and optional avoid list')
    if (g.id !== undefined) {
      if (typeof g.id !== 'string' || !g.id.trim() || names.has(g.id)) throw new Error('Expected unique layout ID')
      names.add(g.id)
    }
    if (g.weights !== undefined) gridKeys(g, data.bpm)
    if (!['auto', 'row', 'column'].includes(g.axis ?? 'auto') || !['start', 'center', 'end'].includes(g.align ?? 'center')) throw new Error('Invalid layout axis or alignment')
    for (const k of ['x', 'y', 'w', 'h', 'gap']) if (k in g && !Number.isFinite(g[k])) throw new Error('Invalid layout ' + k)
    if (g.gap < 0 || g.w <= 0 || g.h <= 0) throw new Error('Invalid layout dimensions')
    for (const id of g.ids) {
      if (used.has(id) || !items.has(id) || items.get(id).follow !== undefined) throw new Error('Invalid or repeated layout member: ' + id)
      if (g.weights && items.get(id).text !== undefined) throw new Error('Use unweighted flow for text: ' + id)
      used.add(id)
    }
  }
  for (const g of layouts) for (const id of g.avoid ?? []) {
    const e = items.get(id)
    if (!e || used.has(id) || e.follow || e.keys || e.rotate || e.scale) throw new Error('Expected fixed obstacle: ' + id)
  }
  return layouts
}

export function arrange(rows, layouts, ctx) {
  const { width, height } = ctx.stage
  const byId = new Map(rows.map(r => [r.e.id, r]))
  const grids = []
  for (const g of layouts) {
    const gap = (g.gap ?? 0.025) * Math.min(width, height)
    const outer = bounds(width, height, ctx.safe, g.safe)
    const region = box(g, outer.w, outer.h)
    region.x += outer.x
    region.y += outer.y
    const obstacles = (g.avoid ?? []).map(id => box(byId.get(id).e, width, height))
    if (g.avoidBand && ctx.band) obstacles.push(ctx.band)
    const choices = spaces(region, obstacles, gap)
    if (!choices.length) throw new Error('No layout space for ' + g.ids.join(','))
    let rect = choices[0]
    const peers = g.ids.map(id => byId.get(id))
    if (g.weights) {
      const update = grid(g, peers, rect, gap, ctx)
      update(0)
      grids.push(update)
      continue
    }
    const align = { start: 0, center: 0.5, end: 1 }[g.align ?? 'center']
    const available = (size) => size - gap * (peers.length - 1)
    const measure = column => peers.map(({ e, node }) => {
      const slot = column ? rect.w : available(rect.w) / peers.length
      const w = Math.floor(Math.min(slot, (e.w ?? 1) * width))
      node.style.width = w + 'px'
      node.style.height = 'auto'
      const textHeight = e.text ? Math.max(node.offsetHeight, node.scrollHeight, Math.ceil(node.getBoundingClientRect().height)) : 0
      const h = Math.max(textHeight, (e.h ?? 0) * height)
      return { w, h, flex: !e.text && !e.h }
    })
    let column, sizes, found = false
    for (rect of choices) {
      const order = !g.axis || g.axis === 'auto' ? [rect.h > rect.w, rect.h <= rect.w] : [g.axis === 'column']
      for (column of order) {
        sizes = measure(column)
        const fits = column ? sizes.reduce((n, s) => n + s.h, 0) <= available(rect.h) : sizes.every(s => s.h <= rect.h)
        if (fits && sizes.every(s => s.w > 0)) { found = true; break }
      }
      if (found) break
    }
    if (!found) throw new Error('Layout overflow: ' + g.ids.join(','))
    const count = sizes.filter(s => s.flex).length
    const leftover = available(rect.h) - sizes.reduce((n, s) => n + s.h, 0)
    let y = rect.y + (column && !count ? Math.max(0, leftover) * align : 0)
    for (const [i, row] of peers.entries()) {
      const s = sizes[i], slot = column ? rect.w : available(rect.w) / peers.length
      let h = s.h
      if (s.flex) h = column ? leftover / count : rect.h
      if (s.w <= 0 || h <= 0) throw new Error('No layout space for ' + row.e.id)
      const x = rect.x + (column ? 0 : i * (slot + gap)) + (slot - s.w) * align
      row.origin = [Math.round(x) / width, Math.round(column ? y : rect.y + (rect.h - h) * align) / height]
      row.node.style.height = Math.floor(h) + 'px'
      y += h + gap
    }
  }
  return t => { for (const update of grids) update(t) }
}
