// Math, WASM initialization, material registry, and manifold validation helpers.
// Coordinate convention: right-handed Y-up, metres, floor at y = 0, front +z, right +x.

import ManifoldModule from 'manifold-3d'

let wasmPromise = null

/** Lazily initialize and return the singleton manifold-3d WASM module. */
export function wasm() {
  if (!wasmPromise) {
    wasmPromise = ManifoldModule().then(m => {
      m.setup()
      return m
    })
  }
  return wasmPromise
}

export const CLAY_MAT = {
  kind: 'mat',
  color: [0.914, 0.906, 0.886],
  rough: 0.9,
  metal: 0,
  alpha: 1,
  emissive: null
}

const DEG = Math.PI / 180

export const IDENTITY_MAT4 = [
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1
]

/** Parse a hex string (#rgb / #rrggbb) or [r, g, b] array into [r, g, b] in 0..1. */
export function parseColor(c) {
  if (Array.isArray(c) && c.length >= 3) {
    return [Number(c[0]), Number(c[1]), Number(c[2])]
  }
  if (typeof c === 'string' && c.startsWith('#')) {
    const hex = c.slice(1)
    if (hex.length === 3) {
      return [0, 1, 2].map(i => parseInt(hex[i] + hex[i], 16) / 255)
    }
    if (hex.length === 6) {
      return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    }
  }
  throw new Error(`invalid color: ${JSON.stringify(c)} (expected #rrggbb or [r, g, b])`)
}

/** Create a PBR material descriptor. */
export function makeMat(color, opts = {}) {
  return {
    kind: 'mat',
    color: parseColor(color),
    rough: opts.rough ?? 0.85,
    metal: opts.metal ?? 0,
    alpha: opts.alpha ?? 1,
    emissive: opts.emissive ? parseColor(opts.emissive) : null
  }
}

/** Convert Euler degrees [rx, ry, rz] (YXZ order, matching Three.js/keys.js) to unit quaternion [x, y, z, w]. */
export function eulerToQuat(rotDeg) {
  const [rx, ry, rz] = rotDeg
  const cx = Math.cos(rx * DEG * 0.5), sx = Math.sin(rx * DEG * 0.5)
  const cy = Math.cos(ry * DEG * 0.5), sy = Math.sin(ry * DEG * 0.5)
  const cz = Math.cos(rz * DEG * 0.5), sz = Math.sin(rz * DEG * 0.5)
  return [
    cy * sx * cz + sy * cx * sz,
    sy * cx * cz - cy * sx * sz,
    cy * cx * sz - sy * sx * cz,
    cy * cx * cz + sy * sx * sz
  ]
}

/** Build a column-major 4x4 affine matrix for manifold.transform() from pos [x,y,z] and rotDeg [rx,ry,rz]. */
export function trsToMat4(pos, rotDeg) {
  const [qx, qy, qz, qw] = eulerToQuat(rotDeg)
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz
  const xx = qx * x2, xy = qx * y2, xz = qx * z2
  const yy = qy * y2, yz = qy * z2, zz = qz * z2
  const wx = qw * x2, wy = qw * y2, wz = qw * z2
  return [
    1 - (yy + zz), xy + wz, xz - wy, 0,
    xy - wz, 1 - (xx + zz), yz + wx, 0,
    xz + wy, yz - wx, 1 - (xx + yy), 0,
    pos[0], pos[1], pos[2], 1
  ]
}

/** Multiply two column-major 4x4 matrices (a * b). */
export function mulMat4(a, b) {
  const out = new Array(16).fill(0)
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[col * 4 + k]
      out[col * 4 + row] = sum
    }
  }
  return out
}

/** Invert a general column-major 4x4 affine matrix (supports rotation, scale, and translation). */
export function invertMat4(m) {
  const a00 = m[0], a01 = m[4], a02 = m[8]
  const a10 = m[1], a11 = m[5], a12 = m[9]
  const a20 = m[2], a21 = m[6], a22 = m[10]
  const b00 = a11 * a22 - a12 * a21
  const b01 = a02 * a21 - a01 * a22
  const b02 = a01 * a12 - a02 * a11
  const b10 = a12 * a20 - a10 * a22
  const b11 = a00 * a22 - a02 * a20
  const b12 = a02 * a10 - a00 * a12
  const b20 = a10 * a21 - a11 * a20
  const b21 = a01 * a20 - a00 * a21
  const b22 = a00 * a11 - a01 * a10
  const det = a00 * b00 + a01 * b10 + a02 * b20
  if (Math.abs(det) < 1e-12) throw new Error('singular transform matrix')
  const inv = 1 / det
  const r00 = b00 * inv, r01 = b01 * inv, r02 = b02 * inv
  const r10 = b10 * inv, r11 = b11 * inv, r12 = b12 * inv
  const r20 = b20 * inv, r21 = b21 * inv, r22 = b22 * inv
  const tx = m[12], ty = m[13], tz = m[14]
  return [
    r00, r10, r20, 0,
    r01, r11, r21, 0,
    r02, r12, r22, 0,
    -(r00 * tx + r01 * ty + r02 * tz),
    -(r10 * tx + r11 * ty + r12 * tz),
    -(r20 * tx + r21 * ty + r22 * tz),
    1
  ]
}

/** Return axis-aligned bounding box stats of a Manifold. */
export function bboxOf(manifold) {
  const b = manifold.boundingBox()
  const size = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]
  const center = [(b.min[0] + b.max[0]) * 0.5, (b.min[1] + b.max[1]) * 0.5, (b.min[2] + b.max[2]) * 0.5]
  return { min: b.min, max: b.max, size, center }
}

/** Verify a Manifold is valid, watertight, and non-empty. */
export function assertValid(manifold, label) {
  const st = manifold.status()
  if (st !== 'NoError' && st !== 0) {
    throw new Error(`${label}: invalid manifold (${st})`)
  }
  if (manifold.isEmpty()) {
    throw new Error(`${label}: geometry is empty (e.g. cut removed the entire solid)`)
  }
  const vol = manifold.volume()
  if (!Number.isFinite(vol) || vol <= 1e-12) {
    throw new Error(`${label}: degenerate solid (volume ${vol})`)
  }
}

export function signedArea2D(pts) {
  let area = 0
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i]
    const [x2, y2] = pts[(i + 1) % pts.length]
    area += x1 * y2 - x2 * y1
  }
  return area * 0.5
}

export function ensureWinding(pts, ccw = true) {
  const area = signedArea2D(pts)
  if ((ccw && area < 0) || (!ccw && area > 0)) return [...pts].reverse()
  return pts
}

/** Register a Manifold with its originalID material in the context. */
export function tagSolid(ctx, manifold, mat = CLAY_MAT) {
  const orig = manifold.asOriginal()
  ctx.materials.set(orig.originalID(), mat)
  return orig
}

/** Create a SolidPart wrapper. */
export function makePart(manifold, mat = CLAY_MAT, meta = null) {
  return { kind: 'solid', manifold, mat, meta, pos: [0, 0, 0], rot: [0, 0, 0], floating: false }
}

/** Return the Manifold transformed into its parent coordinate space. */
export function inParentSpace(part) {
  const [px, py, pz] = part.pos
  const [rx, ry, rz] = part.rot
  if (px === 0 && py === 0 && pz === 0 && rx === 0 && ry === 0 && rz === 0) {
    return part.manifold
  }
  return part.manifold.transform(trsToMat4(part.pos, part.rot))
}

export function placeY0(m, center = false) {
  const b = m.boundingBox()
  if (center) {
    return m.translate([
      -(b.min[0] + b.max[0]) * 0.5,
      -(b.min[1] + b.max[1]) * 0.5,
      -(b.min[2] + b.max[2]) * 0.5
    ])
  }
  return m.translate([-(b.min[0] + b.max[0]) * 0.5, -b.min[1], -(b.min[2] + b.max[2]) * 0.5])
}

export function finishSolid(ctx, m, mat = CLAY_MAT, meta = null, label = 'primitive') {
  assertValid(m, label)
  return makePart(tagSolid(ctx, m, mat), mat, meta)
}
