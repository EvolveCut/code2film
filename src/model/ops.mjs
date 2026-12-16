// Pipe operations: CSG booleans, framed openings, sharp-edge bevel, simplify,
// relational placement (on/align/against), and hinge/pivot origin baking.

import { assertValid, bboxOf, inParentSpace, invertMat4, makeMat, tagSolid, trsToMat4 } from './math.mjs'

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

function toTargetLocal(target, other) {
  const inParent = inParentSpace(other)
  const [px, py, pz] = target.pos
  const [rx, ry, rz] = target.rot
  if (px === 0 && py === 0 && pz === 0 && rx === 0 && ry === 0 && rz === 0) return inParent
  return inParent.transform(invertMat4(trsToMat4(target.pos, target.rot)))
}

function applyPositions(m, at) {
  if (!at) return [m]
  const list = Array.isArray(at[0]) ? at : [at]
  return list.map(([x, y, z]) => m.translate([x, y, z]))
}

export function cut(target, cutter, opts = {}) {
  let m = target.manifold
  for (const p of applyPositions(toTargetLocal(target, cutter), opts.at)) m = m.subtract(p)
  assertValid(m, 'cut')
  return { ...target, manifold: m }
}

export function add(target, part, opts = {}) {
  let m = target.manifold
  for (const p of applyPositions(toTargetLocal(target, part), opts.at)) m = m.add(p)
  assertValid(m, 'add')
  return { ...target, manifold: m }
}

export function intersect(target, part) {
  const m = target.manifold.intersect(toTargetLocal(target, part))
  assertValid(m, 'intersect')
  return { ...target, manifold: m }
}

export function shell(ctx, target, t, opts = {}) {
  if (t <= 0) throw new Error(`shell(${t}): thickness must be > 0`)
  const open = opts.open ?? 'top', b = bboxOf(target.manifold)
  const sx = (b.size[0] - 2 * t) / b.size[0], sy = (b.size[1] - 2 * t) / b.size[1], sz = (b.size[2] - 2 * t) / b.size[2]
  if (sx <= 0 || sy <= 0 || sz <= 0) throw new Error(`shell(${t}): thickness exceeds solid dimensions`)
  const [cx, cy, cz] = b.center
  const breach = { top: [0, t * 1.5, 0], bottom: [0, -t * 1.5, 0], front: [0, 0, t * 1.5], back: [0, 0, -t * 1.5], right: [t * 1.5, 0, 0], left: [-t * 1.5, 0, 0], none: [0, 0, 0] }[open]
  if (!breach) throw new Error(`shell: unknown open face "${open}"`)
  const inner = target.manifold.translate([-cx, -cy, -cz]).scale([sx, sy, sz]).translate([cx, cy, cz]).translate(breach)
  const m = target.manifold.subtract(inner)
  assertValid(m, 'shell')
  return { ...target, manifold: m }
}

function buildFrameParts(W, cx, y0, w, h, zOrX, wall, fW, isZ, sill) {
  const d = wall + 0.03, topY = y0 + h
  const pieces = []
  if (isZ) {
    pieces.push(W.Manifold.cube([fW, h, d], true).translate([cx - w * 0.5 + fW * 0.5, y0 + h * 0.5, zOrX]))
    pieces.push(W.Manifold.cube([fW, h, d], true).translate([cx + w * 0.5 - fW * 0.5, y0 + h * 0.5, zOrX]))
    pieces.push(W.Manifold.cube([w, fW, d], true).translate([cx, topY - fW * 0.5, zOrX]))
    if (sill > 0.001) pieces.push(W.Manifold.cube([w, fW, d], true).translate([cx, y0 + fW * 0.5, zOrX]))
  } else {
    pieces.push(W.Manifold.cube([d, h, fW], true).translate([zOrX, y0 + h * 0.5, cx - w * 0.5 + fW * 0.5]))
    pieces.push(W.Manifold.cube([d, h, fW], true).translate([zOrX, y0 + h * 0.5, cx + w * 0.5 - fW * 0.5]))
    pieces.push(W.Manifold.cube([d, fW, w], true).translate([zOrX, topY - fW * 0.5, cx]))
    if (sill > 0.001) pieces.push(W.Manifold.cube([d, fW, w], true).translate([zOrX, y0 + fW * 0.5, cx]))
  }
  return W.Manifold.union(pieces)
}

export function opening(ctx, target, face, opts = {}) {
  const { W } = ctx, w = opts.w ?? 0.95, h = opts.h ?? 2.1, sill = opts.sill ?? 0, offset = opts.offset ?? 0
  const b = bboxOf(target.manifold), wall = target.meta?.wall ?? 0.25, floor = target.meta?.floor ?? 0
  const cutDepth = wall * 2.5, y0 = b.min[1] + floor + sill - (sill <= 0.001 ? 0.05 : 0), cutH = h + (sill <= 0.001 ? 0.05 : 0)
  const isZ = face === 'front' || face === 'back'
  if (!isZ && face !== 'left' && face !== 'right') throw new Error(`opening: face must be front, back, left, or right (got "${face}")`)

  let zOrX
  if (isZ) zOrX = face === 'front' ? b.max[2] - wall * 0.5 : b.min[2] + wall * 0.5
  else zOrX = face === 'right' ? b.max[0] - wall * 0.5 : b.min[0] + wall * 0.5
  const centerAlong = (isZ ? b.center[0] : b.center[2]) + offset
  let cutter = isZ
    ? W.Manifold.cube([w, cutH, cutDepth], true).translate([centerAlong, y0 + cutH * 0.5, zOrX])
    : W.Manifold.cube([cutDepth, cutH, w], true).translate([zOrX, y0 + cutH * 0.5, centerAlong])

  if (opts.arch) {
    const r = w * 0.5
    const archCyl = isZ
      ? W.Manifold.cylinder(cutDepth, r, r, 24, true).translate([centerAlong, y0 + cutH, zOrX])
      : W.Manifold.cylinder(cutDepth, r, r, 24, true).rotate([0, 90, 0]).translate([zOrX, y0 + cutH, centerAlong])
    cutter = cutter.add(archCyl)
  }

  let m = target.manifold.subtract(cutter)
  if ((opts.frame ?? 0) > 0) {
    const fW = opts.frame
    const frameGeo = buildFrameParts(W, centerAlong, b.min[1] + floor + sill, w, h, zOrX, wall, fW, isZ, sill)
    const fMat = typeof opts.frameMat === 'string' ? makeMat(opts.frameMat) : (opts.frameMat ?? target.mat)
    m = m.add(tagSolid(ctx, frameGeo, fMat))
  }
  assertValid(m, `opening(${face})`)
  const meta = target.meta
    ? { ...target.meta, openings: [...(target.meta.openings ?? []), { face, w, h, sill, offset, frame: opts.frame ?? 0 }] }
    : { openings: [{ face, w, h, sill, offset, frame: opts.frame ?? 0 }] }
  return { ...target, manifold: m, meta }
}

export const windowCut = (ctx, target, face, opts = {}) => opening(ctx, target, face, { w: 1.2, h: 1.0, sill: 0.9, ...opts })

/** Bevel convex sharp edges selected by 'all' | 'vertical' | 'horizontal' | 'top' | 'bottom'. */
export function bevel(ctx, target, width, opts = {}) {
  if (width <= 0) throw new Error(`bevel(${width}): width must be > 0`)
  const selector = opts.edges ?? 'all', segs = Math.max(1, opts.segs ?? 1), { W } = ctx
  const mesh = target.manifold.getMesh(), vp = mesh.vertProperties, tv = mesh.triVerts, stride = mesh.numProp
  const posKey = vi => `${Math.round(vp[vi * stride] * 1e5)},${Math.round(vp[vi * stride + 1] * 1e5)},${Math.round(vp[vi * stride + 2] * 1e5)}`
  const vertOf = vi => [vp[vi * stride], vp[vi * stride + 1], vp[vi * stride + 2]]

  const edges = new Map()
  for (let t = 0; t < tv.length; t += 3) {
    const i0 = tv[t], i1 = tv[t + 1], i2 = tv[t + 2]
    const p0 = vertOf(i0), p1 = vertOf(i1), p2 = vertOf(i2)
    const fn = norm3(cross3(sub3(p1, p0), sub3(p2, p0)))
    const triVerts = [[i0, i1, i2], [i1, i2, i0], [i2, i0, i1]]
    for (const [ea, eb, opp] of triVerts) {
      const ka = posKey(ea), kb = posKey(eb), key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
      if (!edges.has(key)) edges.set(key, { p0: vertOf(ea), p1: vertOf(eb), faces: [] })
      edges.get(key).faces.push({ fn, opp: vertOf(opp) })
    }
  }

  const b = bboxOf(target.manifold), cutters = [], cosThresh = Math.cos(35 * DEG)
  for (const e of edges.values()) {
    if (e.faces.length !== 2) continue
    const [f0, f1] = e.faces
    if (dot3(f0.fn, f1.fn) >= cosThresh) continue
    const mid = scale3(add3(e.p0, e.p1), 0.5)
    if (dot3(sub3(f0.opp, mid), f1.fn) >= -1e-5) continue // concave or coplanar
    const dir = norm3(sub3(e.p1, e.p0)), len = Math.hypot(...sub3(e.p1, e.p0))
    if (len < 1e-4) continue
    if (selector === 'vertical' && Math.abs(dir[1]) < 0.85) continue
    if (selector === 'horizontal' && Math.abs(dir[1]) > 0.25) continue
    if (selector === 'top' && (Math.abs(dir[1]) > 0.25 || mid[1] < b.max[1] - 0.05)) continue
    if (selector === 'bottom' && (Math.abs(dir[1]) > 0.25 || mid[1] > b.min[1] + 0.05)) continue

    const outN = norm3(add3(f0.fn, f1.fn))
    const tang = norm3(cross3(dir, outN))
    const angHalf = Math.acos(Math.max(-1, Math.min(1, dot3(f0.fn, f1.fn)))) * 0.5
    const step = (segs > 1 ? Math.PI * 0.5 / segs : 0)
    for (let s = 0; s < segs; s++) {
      const phi = segs === 1 ? 0 : (-angHalf * 0.5 + (s / (segs - 1)) * angHalf)
      const n = norm3(add3(scale3(outN, Math.cos(phi)), scale3(tang, Math.sin(phi))))
      const perp = norm3(cross3(dir, n))
      const mat = [
        perp[0], perp[1], perp[2], 0,
        n[0], n[1], n[2], 0,
        dir[0], dir[1], dir[2], 0,
        mid[0], mid[1], mid[2], 1
      ]
      const depth = width * 2
      const boxCutter = W.Manifold.cube([width * 3, depth, len + width * 2], true)
        .translate([0, depth * 0.5 - width * 0.707 * Math.cos(step * 0.5), 0])
        .transform(mat)
      cutters.push(boxCutter)
    }
  }
  if (!cutters.length) return target
  const m = target.manifold.subtract(W.Manifold.union(cutters))
  assertValid(m, 'bevel')
  return { ...target, manifold: m }
}

export function simplify(target, tol = 0.005) {
  const m = target.manifold.simplify(tol)
  assertValid(m, 'simplify')
  return { ...target, manifold: m }
}

export function paint(ctx, target, mat) {
  return { ...target, manifold: tagSolid(ctx, target.manifold, mat), mat }
}

export const move = (target, x = 0, y = 0, z = 0) => ({ ...target, pos: [target.pos[0] + x, target.pos[1] + y, target.pos[2] + z] })
export const turn = (target, degY) => ({ ...target, rot: [target.rot[0], target.rot[1] + degY, target.rot[2]] })
export const rot = (target, rx = 0, ry = 0, rz = 0) => ({ ...target, rot: [target.rot[0] + rx, target.rot[1] + ry, target.rot[2] + rz] })

export function scale(target, sx, sy = sx, sz = sx) {
  const m = target.manifold.scale([sx, sy, sz])
  assertValid(m, 'scale')
  return { ...target, manifold: m }
}

export function mirror(target, axis = 'x') {
  const vec = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[axis]
  if (!vec) throw new Error(`mirror: axis must be x, y, or z (got "${axis}")`)
  const m = target.manifold.mirror(vec)
  assertValid(m, 'mirror')
  return { ...target, manifold: m }
}

export function array(ctx, target, n, step) {
  if (n < 1) throw new Error(`array: count (${n}) must be >= 1`)
  const [dx, dy, dz] = step, list = []
  for (let i = 0; i < n; i++) list.push(target.manifold.translate([i * dx, i * dy, i * dz]))
  const m = ctx.W.Manifold.union(list)
  assertValid(m, 'array')
  return { ...target, manifold: m }
}

export function radial(ctx, target, n, opts = {}) {
  if (n < 1) throw new Error(`radial: count (${n}) must be >= 1`)
  const r = opts.r ?? 0, list = []
  for (let i = 0; i < n; i++) list.push(target.manifold.translate([r, 0, 0]).rotate([0, (i * 360) / n, 0]))
  const m = ctx.W.Manifold.union(list)
  assertValid(m, 'radial')
  return { ...target, manifold: m }
}

export function on(ctx, target, base, opts = {}) {
  const baseBox = bboxOf(base.kind === 'solid' ? inParentSpace(base) : ctx.W.Manifold.cube([0.001, 0.001, 0.001], true))
  const myBox = bboxOf(inParentSpace(target))
  return move(target, baseBox.center[0] + (opts.x ?? 0) - myBox.center[0], baseBox.max[1] + (opts.gap ?? 0) - myBox.min[1], baseBox.center[2] + (opts.z ?? 0) - myBox.center[2])
}

export function align(target, axis, mode, refOrVal) {
  const idx = { x: 0, y: 1, z: 2 }[axis]
  if (idx === undefined) throw new Error(`align: axis must be x, y, or z (got "${axis}")`)
  const myBox = bboxOf(inParentSpace(target))
  const valOf = (b, m) => {
    if (m === 'min') return b.min[idx]
    if (m === 'max') return b.max[idx]
    return b.center[idx]
  }
  if (!['min', 'center', 'max'].includes(mode)) throw new Error(`align: mode must be min, center, or max (got "${mode}")`)
  const targetVal = typeof refOrVal === 'number' ? refOrVal : valOf(bboxOf(inParentSpace(refOrVal)), mode)
  const delta = [0, 0, 0]
  delta[idx] = targetVal - valOf(myBox, mode)
  return move(target, delta[0], delta[1], delta[2])
}

export function against(target, refPart, side, opts = {}) {
  const refBox = bboxOf(inParentSpace(refPart)), myBox = bboxOf(inParentSpace(target))
  const gap = opts.gap ?? 0, off = opts.offset ?? 0
  if (side === 'front') return move(target, refBox.center[0] + off - myBox.center[0], 0, refBox.max[2] + gap - myBox.min[2])
  if (side === 'back') return move(target, refBox.center[0] + off - myBox.center[0], 0, refBox.min[2] - gap - myBox.max[2])
  if (side === 'right') return move(target, refBox.max[0] + gap - myBox.min[0], 0, refBox.center[2] + off - myBox.center[2])
  if (side === 'left') return move(target, refBox.min[0] - gap - myBox.max[0], 0, refBox.center[2] + off - myBox.center[2])
  throw new Error(`against: side must be front, back, left, or right (got "${side}")`)
}

/** Place a door, shutter, or pane inside a room's opening/window with safe 6 mm clearance. */
export function fit(target, roomPart, face, opts = {}) {
  const openings = (roomPart.meta?.openings ?? []).filter(o => o.face === face)
  const idx = opts.index ?? 0
  const op = openings[idx]
  if (!op) throw new Error(`fit: room has no "${face}" opening at index ${idx}`)

  const isZ = face === 'front' || face === 'back'
  let cur = !isZ && opts.turn !== false ? turn(target, 90) : target

  const rb = bboxOf(roomPart.manifold)
  const wall = roomPart.meta?.wall ?? 0.25
  const floor = roomPart.meta?.floor ?? 0
  const frame = op.frame ?? 0
  const gap = opts.gap ?? 0.006
  const side = opts.side ?? 'center'

  let zOrX
  if (isZ) zOrX = face === 'front' ? rb.max[2] - wall * 0.5 : rb.min[2] + wall * 0.5
  else zOrX = face === 'right' ? rb.max[0] - wall * 0.5 : rb.min[0] + wall * 0.5

  const centerAlong = (isZ ? rb.center[0] : rb.center[2]) + op.offset
  const clearW = op.w - frame * 2
  const yBottom = rb.min[1] + floor + op.sill + frame + gap

  const mb = bboxOf(inParentSpace(cur))
  const alongAxis = isZ ? 0 : 2
  let targetAlong
  if (side === 'left') targetAlong = (centerAlong - clearW * 0.5 + gap) - mb.min[alongAxis]
  else if (side === 'right') targetAlong = (centerAlong + clearW * 0.5 - gap) - mb.max[alongAxis]
  else if (side === 'center') targetAlong = centerAlong - mb.center[alongAxis]
  else throw new Error(`fit: side must be center, left, or right (got "${side}")`)

  const dx = isZ ? targetAlong : zOrX - mb.center[0]
  const dy = yBottom - mb.min[1]
  const dz = isZ ? zOrX - mb.center[2] : targetAlong
  cur = move(cur, dx, dy, dz)

  if (!opts.isChild) {
    const [px, py, pz] = roomPart.pos
    const [rx, ry, rz] = roomPart.rot
    if (rx || ry || rz) {
      const m = trsToMat4(roomPart.pos, roomPart.rot)
      const [lx, ly, lz] = cur.pos
      cur = {
        ...cur,
        pos: [
          m[0] * lx + m[4] * ly + m[8] * lz + m[12],
          m[1] * lx + m[5] * ly + m[9] * lz + m[13],
          m[2] * lx + m[6] * ly + m[10] * lz + m[14]
        ],
        rot: [cur.rot[0] + rx, cur.rot[1] + ry, cur.rot[2] + rz]
      }
    } else if (px || py || pz) {
      cur = move(cur, px, py, pz)
    }
  }
  return cur
}

export function pivot(target, x, y, z) {
  const shifted = target.manifold.translate([-x, -y, -z])
  const m = trsToMat4([0, 0, 0], target.rot)
  return {
    ...target,
    manifold: shifted,
    pos: [target.pos[0] + m[0] * x + m[4] * y + m[8] * z, target.pos[1] + m[1] * x + m[5] * y + m[9] * z, target.pos[2] + m[2] * x + m[6] * y + m[10] * z]
  }
}

export function hinge(target, edge = 'left') {
  const b = bboxOf(target.manifold)
  const anchors = {
    left: [b.min[0], b.min[1], b.center[2]],
    right: [b.max[0], b.min[1], b.center[2]],
    front: [b.center[0], b.min[1], b.max[2]],
    back: [b.center[0], b.min[1], b.min[2]],
    top: [b.center[0], b.max[1], b.center[2]],
    bottom: [b.center[0], b.min[1], b.center[2]]
  }
  const anchor = anchors[edge]
  if (!anchor) throw new Error(`hinge: unknown edge "${edge}"`)
  return pivot(target, anchor[0], anchor[1], anchor[2])
}

export const group = (opts = {}) => ({ kind: 'group', pos: opts.at ?? [0, 0, 0], rot: [0, opts.turn ?? 0, 0] })
export const spot = (x = 0, y = 0, z = 0, opts = {}) => ({ kind: 'spot', pos: [x, y, z], rot: [0, opts.turn ?? 0, 0] })
