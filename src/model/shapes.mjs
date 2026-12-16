// 3D primitives, loft/sweep/tube builders, and architectural/prop builders.
// All shapes rest on y = 0 centered on X/Z unless center=true.

import { CLAY_MAT, ensureWinding, finishSolid, makeMat, placeY0, tagSolid } from './math.mjs'
import { hinge } from './ops.mjs'

const DEG = Math.PI / 180
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s]
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
function norm3(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

function resampleContour(pts, count) {
  const n = pts.length
  const dists = [0]
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n]
    dists.push(dists[i] + Math.hypot(b[0] - a[0], b[1] - a[1]))
  }
  const total = dists[n] || 1
  const out = []
  let seg = 0
  for (let k = 0; k < count; k++) {
    const target = (k / count) * total
    while (seg < n - 1 && dists[seg + 1] < target) seg++
    const span = dists[seg + 1] - dists[seg] || 1
    const u = (target - dists[seg]) / span
    const a = pts[seg], b = pts[(seg + 1) % n]
    out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u])
  }
  // Align start vertex to lowest polar angle around centroid to avoid twist
  let cx = 0, cy = 0
  for (const p of out) { cx += p[0]; cy += p[1] }
  cx /= count; cy /= count
  let best = 0, bestAng = Infinity
  for (let i = 0; i < count; i++) {
    const ang = Math.atan2(out[i][1] - cy, out[i][0] - cx)
    if (ang < bestAng) { bestAng = ang; best = i }
  }
  return best === 0 ? out : [...out.slice(best), ...out.slice(0, best)]
}

export function box(ctx, w, h, d, opts = {}) {
  if (w <= 0 || h <= 0 || d <= 0) throw new Error(`box(${w}, ${h}, ${d}): dimensions must be > 0`)
  const { W } = ctx
  const r = opts.r ?? 0, segs = opts.segs ?? 12, center = opts.center ?? false
  let m
  if (r <= 0) {
    m = W.Manifold.cube([w, h, d], true)
    if (!center) m = m.translate([0, h * 0.5, 0])
  } else {
    const cr = Math.min(r, Math.min(w, h, d) * 0.49)
    const hx = Math.max(0, w * 0.5 - cr), hy = Math.max(0, h * 0.5 - cr), hz = Math.max(0, d * 0.5 - cr)
    const sph = W.Manifold.sphere(cr, segs)
    const corners = []
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) corners.push(sph.translate([sx * hx, sy * hy, sz * hz]))
      }
    }
    m = placeY0(W.Manifold.hull(corners), center)
  }
  return finishSolid(ctx, m, CLAY_MAT, null, 'box')
}

export function cyl(ctx, r, h, opts = {}) {
  if (r <= 0 || h <= 0) throw new Error(`cyl(${r}, ${h}): radius and height must be > 0`)
  let m = ctx.W.Manifold.cylinder(h, r, opts.rTop ?? r, opts.segs ?? 32, false).rotate([-90, 0, 0])
  if (opts.center) m = m.translate([0, -h * 0.5, 0])
  return finishSolid(ctx, m, CLAY_MAT, null, 'cyl')
}

export const cone = (ctx, r, h, opts = {}) => cyl(ctx, r, h, { ...opts, rTop: opts.rTop ?? 0 })

export function sphere(ctx, r, opts = {}) {
  if (r <= 0) throw new Error(`sphere(${r}): radius must be > 0`)
  let m = ctx.W.Manifold.sphere(r, opts.segs ?? 32)
  if (!opts.center) m = m.translate([0, r, 0])
  return finishSolid(ctx, m, CLAY_MAT, null, 'sphere')
}

export function pipe(ctx, rOut, rIn, h, opts = {}) {
  if (rOut <= rIn || rIn <= 0 || h <= 0) throw new Error(`pipe(${rOut}, ${rIn}, ${h}): require rOut > rIn > 0 and h > 0`)
  const { W } = ctx, segs = opts.segs ?? 32
  const outer = W.Manifold.cylinder(h, rOut, rOut, segs, false)
  const inner = W.Manifold.cylinder(h + 0.02, rIn, rIn, segs, false).translate([0, 0, -0.01])
  let m = outer.subtract(inner).rotate([-90, 0, 0])
  if (opts.center) m = m.translate([0, -h * 0.5, 0])
  return finishSolid(ctx, m, CLAY_MAT, null, 'pipe')
}

export function extrude(ctx, points, h, opts = {}) {
  if (!Array.isArray(points) || points.length < 3) throw new Error('extrude: requires at least 3 2D points')
  if (h <= 0) throw new Error(`extrude: height (${h}) must be > 0`)
  const { W } = ctx, axis = opts.axis ?? 'y', r = opts.r ?? 0
  const mapPt = axis === 'y' ? ([x, z]) => [x, -z] : ([x, y]) => [x, y]
  const contours = [ensureWinding(points.map(mapPt), true)]
  for (const hole of opts.holes ?? []) contours.push(ensureWinding(hole.map(mapPt), false))
  let cs = new W.CrossSection(contours)
  if (r > 0) cs = cs.offset(r, 'Round')
  let m = cs.extrude(h, opts.divs ?? 0, opts.twist ?? 0, opts.scaleTop ?? [1, 1], false)
  if (axis === 'y') m = m.rotate([-90, 0, 0])
  else if (axis === 'z') m = m.translate([0, 0, -h * 0.5])
  else if (axis === 'x') m = m.rotate([0, 90, 0]).translate([-h * 0.5, 0, 0])
  return finishSolid(ctx, m, CLAY_MAT, null, 'extrude')
}

export function revolve(ctx, profile, opts = {}) {
  if (!Array.isArray(profile) || profile.length < 3) throw new Error('revolve: requires at least 3 [r, y] points')
  const cs = new ctx.W.CrossSection([ensureWinding(profile, true)])
  const m = cs.revolve(opts.segs ?? 32, opts.angle ?? 360).rotate([-90, 0, 0])
  return finishSolid(ctx, m, CLAY_MAT, null, 'revolve')
}

export function ramp(ctx, w, h, d) {
  if (w <= 0 || h <= 0 || d <= 0) throw new Error(`ramp(${w}, ${h}, ${d}): dimensions must be > 0`)
  const cs = new ctx.W.CrossSection([ensureWinding([[-d * 0.5, 0], [d * 0.5, 0], [d * 0.5, h]], true)])
  return finishSolid(ctx, placeY0(cs.extrude(w, 0, 0, [1, 1], true).rotate([0, -90, 0])), CLAY_MAT, null, 'ramp')
}

export function gable(ctx, w, h, d) {
  if (w <= 0 || h <= 0 || d <= 0) throw new Error(`gable(${w}, ${h}, ${d}): dimensions must be > 0`)
  const cs = new ctx.W.CrossSection([ensureWinding([[-w * 0.5, 0], [w * 0.5, 0], [0, h]], true)])
  return finishSolid(ctx, placeY0(cs.extrude(d, 0, 0, [1, 1], true)), CLAY_MAT, null, 'gable')
}

/** Lofted solid across planar cross-sections: [[h, [[x, z], ...]], ...]. */
export function loft(ctx, sections, opts = {}) {
  if (!Array.isArray(sections) || sections.length < 2) throw new Error('loft: requires at least 2 [h, points] sections')
  const { W } = ctx, axis = opts.axis ?? 'y', r = opts.r ?? 0
  const sorted = [...sections].sort((a, b) => a[0] - b[0])
  const rawContours = sorted.map(([, pts]) => {
    const mapped = axis === 'y' ? pts.map(([x, z]) => [x, -z]) : pts
    let cs = new W.CrossSection([ensureWinding(mapped, true)])
    if (r > 0) cs = cs.offset(r, 'Round')
    return ensureWinding(cs.toPolygons()[0], true)
  })
  const count = Math.max(24, ...rawContours.map(c => c.length))
  const rings = rawContours.map(c => resampleContour(c, count))
  const vertProperties = [], triVerts = []
  for (let s = 0; s < rings.length; s++) {
    const h = sorted[s][0]
    for (const [u, v] of rings[s]) vertProperties.push(u, v, h)
  }
  const botTris = W.triangulate([rings[0]])
  for (const t of botTris) triVerts.push(t[0], t[2], t[1])
  const topOff = (rings.length - 1) * count
  const topTris = W.triangulate([rings.at(-1)])
  for (const t of topTris) triVerts.push(topOff + t[0], topOff + t[1], topOff + t[2])
  for (let s = 0; s < rings.length - 1; s++) {
    const aOff = s * count, bOff = (s + 1) * count
    for (let j = 0; j < count; j++) {
      const jn = (j + 1) % count
      triVerts.push(aOff + j, aOff + jn, bOff + jn, aOff + j, bOff + jn, bOff + j)
    }
  }
  const mesh = new W.Mesh({ numProp: 3, vertProperties: new Float32Array(vertProperties), triVerts: new Uint32Array(triVerts) })
  mesh.merge()
  let m = W.Manifold.ofMesh(mesh)
  if (axis === 'y') m = m.rotate([-90, 0, 0])
  return finishSolid(ctx, m, CLAY_MAT, null, 'loft')
}

/** Sweep a 2D profile along a 3D polyline using rotation-minimizing frames. */
export function sweep(ctx, profile, path3d, opts = {}) {
  if (!Array.isArray(profile) || profile.length < 3) throw new Error('sweep: profile needs at least 3 2D points')
  if (!Array.isArray(path3d) || path3d.length < 2) throw new Error('sweep: path needs at least 2 3D points')
  const { W } = ctx
  const prof = ensureWinding(profile, true)
  const scaleEnd = opts.scaleEnd ?? 1, twist = (opts.twist ?? 0) * DEG, closed = opts.closed ?? false
  const nPts = path3d.length, mPts = prof.length

  const tangents = path3d.map((p, i) => {
    if (closed) return norm3(sub3(path3d[(i + 1) % nPts], path3d[(i - 1 + nPts) % nPts]))
    if (i === 0) return norm3(sub3(path3d[1], path3d[0]))
    if (i === nPts - 1) return norm3(sub3(path3d[i], path3d[i - 1]))
    return norm3(sub3(path3d[i + 1], path3d[i - 1]))
  })

  const frames = []
  const t0 = tangents[0]
  const ref = Math.abs(dot3(t0, [0, 1, 0])) > 0.9 ? [1, 0, 0] : [0, 1, 0]
  let nVec = norm3(cross3(ref, t0))
  let bVec = cross3(t0, nVec)
  frames.push({ n: nVec, b: bVec, t: t0 })

  for (let i = 1; i < nPts; i++) {
    const ti = tangents[i]
    const axis = cross3(tangents[i - 1], ti)
    const sinA = Math.hypot(axis[0], axis[1], axis[2])
    if (sinA > 1e-6) {
      const k = scale3(axis, 1 / sinA)
      const cosA = Math.max(-1, Math.min(1, dot3(tangents[i - 1], ti)))
      const rotV = v => add3(add3(scale3(v, cosA), scale3(cross3(k, v), sinA)), scale3(k, dot3(k, v) * (1 - cosA)))
      nVec = norm3(rotV(nVec))
    }
    bVec = cross3(ti, nVec)
    frames.push({ n: nVec, b: bVec, t: ti })
  }

  const vertProperties = [], triVerts = []
  for (let i = 0; i < nPts; i++) {
    const u = nPts > 1 ? i / (nPts - 1) : 0
    const sc = 1 + (scaleEnd - 1) * u
    const ang = twist * u, ca = Math.cos(ang), sa = Math.sin(ang)
    const { n, b } = frames[i], p = path3d[i]
    for (const [pu, pv] of prof) {
      const ru = (pu * ca - pv * sa) * sc, rv = (pu * sa + pv * ca) * sc
      vertProperties.push(p[0] + n[0] * ru + b[0] * rv, p[1] + n[1] * ru + b[1] * rv, p[2] + n[2] * ru + b[2] * rv)
    }
  }

  const segCount = closed ? nPts : nPts - 1
  for (let i = 0; i < segCount; i++) {
    const aOff = i * mPts, bOff = ((i + 1) % nPts) * mPts
    for (let j = 0; j < mPts; j++) {
      const jn = (j + 1) % mPts
      triVerts.push(aOff + j, aOff + jn, bOff + jn, aOff + j, bOff + jn, bOff + j)
    }
  }
  if (!closed) {
    const cap = W.triangulate([prof])
    for (const t of cap) triVerts.push(t[0], t[2], t[1])
    const endOff = (nPts - 1) * mPts
    for (const t of cap) triVerts.push(endOff + t[0], endOff + t[1], endOff + t[2])
  }

  const mesh = new W.Mesh({ numProp: 3, vertProperties: new Float32Array(vertProperties), triVerts: new Uint32Array(triVerts) })
  mesh.merge()
  return finishSolid(ctx, W.Manifold.ofMesh(mesh), CLAY_MAT, null, 'sweep')
}

export function tube(ctx, path3d, r = 0.04, opts = {}) {
  const segs = opts.segs ?? 16
  const circle = []
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2
    circle.push([Math.cos(a) * r, Math.sin(a) * r])
  }
  return sweep(ctx, circle, path3d, opts)
}

export function room(ctx, w, h, d, opts = {}) {
  const wall = opts.wall ?? 0.18, floor = opts.floor ?? 0, roofOpt = opts.roof ?? false
  if (w <= wall * 2 || d <= wall * 2 || h <= floor) throw new Error(`room(${w}, ${h}, ${d}): too small`)
  const outer = ctx.W.Manifold.cube([w, h, d], true).translate([0, h * 0.5, 0])
  let roofThick = 0
  if (typeof roofOpt === 'number') roofThick = roofOpt
  else if (roofOpt) roofThick = wall
  const innerTop = roofOpt ? h - roofThick : h + 0.1
  const innerBot = floor > 0 ? floor : -0.1
  const innerH = innerTop - innerBot
  const inner = ctx.W.Manifold.cube([w - wall * 2, innerH, d - wall * 2], true).translate([0, innerBot + innerH * 0.5, 0])
  return finishSolid(ctx, outer.subtract(inner), CLAY_MAT, { kind: 'room', w, h, d, wall, floor, openings: [] }, 'room')
}

export function arch(ctx, w, h, d, opts = {}) {
  const leg = opts.leg ?? 0.35, openW = w - leg * 2, r = openW * 0.5, rectH = Math.max(0.05, h - leg - r)
  if (openW <= 0 || h <= leg + r) throw new Error(`arch(${w}, ${h}, ${d}): too small for leg=${leg}`)
  const { W } = ctx
  const wall = W.Manifold.cube([w, h, d], true).translate([0, h * 0.5, 0])
  const cutRect = W.Manifold.cube([openW, rectH + 0.1, d + 0.1], true).translate([0, (rectH - 0.1) * 0.5, 0])
  const cutTop = W.Manifold.cylinder(d + 0.1, r, r, opts.segs ?? 32, true).translate([0, rectH, 0])
  return finishSolid(ctx, wall.subtract(cutRect).subtract(cutTop), CLAY_MAT, { kind: 'arch', w, h, d, leg, openW, openH: rectH + r }, 'arch')
}

export function stairs(ctx, w, h, d, opts = {}) {
  const steps = opts.steps ?? Math.max(2, Math.ceil(h / 0.18))
  if (w <= 0 || h <= 0 || d <= 0 || steps < 1) throw new Error(`stairs(${w}, ${h}, ${d}): invalid dimensions`)
  const stepD = d / steps, stepH = h / steps, blocks = []
  for (let i = 0; i < steps; i++) {
    const topY = (i + 1) * stepH, cz = -d * 0.5 + (i + 0.5) * stepD
    blocks.push(ctx.W.Manifold.cube([w, topY, stepD + 0.001], true).translate([0, topY * 0.5, cz]))
  }
  return finishSolid(ctx, ctx.W.Manifold.union(blocks), CLAY_MAT, { kind: 'stairs', steps, riser: stepH, tread: stepD }, 'stairs')
}

export function table(ctx, w = 1.4, h = 0.75, d = 0.7, opts = {}) {
  const top = opts.top ?? 0.04, leg = opts.leg ?? 0.05, r = opts.r ?? 0.008, inset = opts.inset ?? 0.04
  const slab = box(ctx, w, top, d, { r }).manifold.translate([0, h - top, 0])
  const legH = h - top + 0.005, lx = Math.max(0, w * 0.5 - inset - leg * 0.5), lz = Math.max(0, d * 0.5 - inset - leg * 0.5)
  const legGeo = ctx.W.Manifold.cube([leg, legH, leg], true).translate([0, legH * 0.5, 0])
  const parts = [slab]
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(legGeo.translate([sx * lx, 0, sz * lz]))
  return finishSolid(ctx, ctx.W.Manifold.union(parts), CLAY_MAT, null, 'table')
}

export function chair(ctx, w = 0.46, opts = {}) {
  const seat = opts.seat ?? 0.45, back = opts.back ?? 0.88, d = opts.d ?? 0.46, leg = opts.leg ?? 0.04, thick = opts.thick ?? 0.035, inset = 0.025
  const seatBox = box(ctx, w, thick, d, { r: 0.008 }).manifold.translate([0, seat - thick, 0])
  const backBox = box(ctx, w, back - seat + thick, thick, { r: 0.008 }).manifold.translate([0, seat - thick, -d * 0.5 + thick * 0.5])
  const legH = seat - thick + 0.005, lx = Math.max(0, w * 0.5 - inset - leg * 0.5), lz = Math.max(0, d * 0.5 - inset - leg * 0.5)
  const legGeo = ctx.W.Manifold.cube([leg, legH, leg], true).translate([0, legH * 0.5, 0])
  const parts = [seatBox, backBox]
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(legGeo.translate([sx * lx, 0, sz * lz]))
  return finishSolid(ctx, ctx.W.Manifold.union(parts), CLAY_MAT, null, 'chair')
}

export function cup(ctx, r = 0.045, h = 0.1, opts = {}) {
  const wall = opts.wall ?? 0.006, segs = opts.segs ?? 28, { W } = ctx
  const outer = W.Manifold.cylinder(h, r * 0.85, r, segs, false).rotate([-90, 0, 0])
  const inner = W.Manifold.cylinder(h, Math.max(0.005, r * 0.85 - wall), Math.max(0.005, r - wall), segs, false).rotate([-90, 0, 0]).translate([0, wall, 0])
  let m = outer.subtract(inner)
  if (opts.handle !== false) {
    const hr = h * 0.28, tubeR = Math.max(0.004, wall * 0.85)
    m = m.add(W.CrossSection.circle(tubeR, 12).translate([hr, 0]).revolve(20, 180).rotate([0, 0, -90]).translate([r * 0.9, h * 0.55, 0]))
  }
  return finishSolid(ctx, m, CLAY_MAT, null, 'cup')
}

/** Hinged door slab with front/back lever handles; node origin baked onto hinge edge. */
export function door(ctx, w = 0.92, h = 2.04, opts = {}) {
  const thick = opts.thick ?? 0.05, r = opts.r ?? 0.008, side = opts.side ?? 'left'
  const slabPart = box(ctx, w, h, thick, { r })
  let m = slabPart.manifold
  if (opts.handle !== false) {
    const handleMat = typeof opts.handleMat === 'string' ? makeMat(opts.handleMat) : (opts.handleMat ?? makeMat('#2a2a2e', { rough: 0.4, metal: 0.6 }))
    const lx = side === 'left' ? w * 0.38 : -w * 0.38
    const ly = Math.min(1.0, h * 0.48)
    const dir = side === 'left' ? -1 : 1
    const hGeo = ctx.W.Manifold.union([
      ctx.W.Manifold.cube([0.025, 0.025, thick + 0.07], true).translate([lx, ly, 0]),
      ctx.W.Manifold.cube([0.11, 0.02, 0.02], true).translate([lx + dir * 0.045, ly, thick * 0.5 + 0.03]),
      ctx.W.Manifold.cube([0.11, 0.02, 0.02], true).translate([lx + dir * 0.045, ly, -thick * 0.5 - 0.03])
    ])
    m = m.add(tagSolid(ctx, hGeo, handleMat))
  }
  const built = { ...slabPart, manifold: m }
  return hinge(built, side)
}
