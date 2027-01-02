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
  const gap = (e.gap ?? 0.02) * Math.min(width, height) + (e.text ? 1 : 0)
  let distance = Infinity, dx = 0, dy = 0
  for (const r of spaces(area, others, gap)) {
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
  const used = new Set()
  for (const g of layouts) {
    if (!Array.isArray(g?.ids) || !g.ids.length || !Array.isArray(g.avoid ?? [])) throw new Error('Layout needs ids and optional avoid list')
    if (!['auto', 'row', 'column'].includes(g.axis ?? 'auto') || !['start', 'center', 'end'].includes(g.align ?? 'center')) throw new Error('Invalid layout axis or alignment')
    for (const k of ['x', 'y', 'w', 'h', 'gap']) if (k in g && !Number.isFinite(g[k])) throw new Error('Invalid layout ' + k)
    if (g.gap < 0 || g.w <= 0 || g.h <= 0) throw new Error('Invalid layout dimensions')
    for (const id of g.ids) {
      if (used.has(id) || !items.has(id) || items.get(id).follow !== undefined) throw new Error('Invalid or repeated layout member: ' + id)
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
}
