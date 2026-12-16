// Zero-GPU software Z-buffer 4-view (Iso, Front +Z, Right +X, Top +Y) PNG preview.
// Encodes PNG directly via node:zlib without launching Chrome or WebGL.

import { deflateSync } from 'node:zlib'
import { CLAY_MAT } from './math.mjs'
import { collectWorldNodes } from './lint.mjs'

const CRC_TABLE = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  CRC_TABLE[n] = c >>> 0
}

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = data.length
  const out = Buffer.alloc(12 + len)
  out.writeUInt32BE(len, 0)
  out.write(type, 4, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + len)), 8 + len)
  return out
}

function encodePng(width, height, rgb) {
  const stride = 1 + width * 3
  const raw = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0
    rgb.copy(raw, y * stride + 1, y * width * 3, (y + 1) * width * 3)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB
  const idat = deflateSync(raw)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
function norm(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

function viewBasis(eye, target, upHint) {
  const fwd = norm(sub(target, eye))
  const right = norm(cross(fwd, upHint))
  const up = cross(right, fwd)
  return { eye, right, up, fwd }
}

function extractTriangles(model) {
  const nodes = collectWorldNodes(model)
  const tris = []
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  const { materials } = model.kernel

  for (let nIdx = 0; nIdx < nodes.length; nIdx++) {
    const n = nodes[nIdx]
    if (n.kind !== 'solid') continue
    const mesh = n.worldManifold.getMesh()
    const vp = mesh.vertProperties
    const tv = mesh.triVerts
    const stride = mesh.numProp
    const runIdx = mesh.runIndex
    const runIds = mesh.runOriginalID
    const numRuns = runIds?.length ?? 1

    for (let r = 0; r < numRuns; r++) {
      const start = runIdx ? runIdx[r] : 0
      const end = runIdx ? runIdx[r + 1] : tv.length
      const mat = (runIds ? materials.get(runIds[r]) : null) ?? n.part.mat ?? CLAY_MAT
      const col = mat.color
      const alpha = mat.alpha ?? 1
      for (let i = start; i < end; i += 3) {
        const i0 = tv[i] * stride, i1 = tv[i + 1] * stride, i2 = tv[i + 2] * stride
        const p0 = [vp[i0], vp[i0 + 1], vp[i0 + 2]]
        const p1 = [vp[i1], vp[i1 + 1], vp[i1 + 2]]
        const p2 = [vp[i2], vp[i2 + 1], vp[i2 + 2]]
        for (const p of [p0, p1, p2]) {
          if (p[0] < min[0]) min[0] = p[0]
          if (p[1] < min[1]) min[1] = p[1]
          if (p[2] < min[2]) min[2] = p[2]
          if (p[0] > max[0]) max[0] = p[0]
          if (p[1] > max[1]) max[1] = p[1]
          if (p[2] > max[2]) max[2] = p[2]
        }
        const fn = norm(cross(sub(p1, p0), sub(p2, p0)))
        tris.push({ p0, p1, p2, fn, col, alpha, id: nIdx + 1 })
      }
    }
    n.worldManifold.delete()
  }
  return { tris, min, max }
}

function renderViewport(buf, bufW, vx, vy, vw, vh, tris, center, radius, basis) {
  const zbuf = new Float32Array(vw * vh).fill(Infinity)
  const idbuf = new Int32Array(vw * vh)
  const scale = (Math.min(vw, vh) * 0.42) / (radius || 1)
  const lightDir = norm([-0.45, 0.78, 0.43])

  const project = p => {
    const d = sub(p, center)
    const x = dot(d, basis.right) * scale + vw * 0.5
    const y = -dot(d, basis.up) * scale + vh * 0.5
    const z = dot(d, basis.fwd)
    return [x, y, z]
  }

  const rasterize = (t, a, b, c, area, blend) => {
    const minX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])))
    const maxX = Math.min(vw - 1, Math.ceil(Math.max(a[0], b[0], c[0])))
    const minY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])))
    const maxY = Math.min(vh - 1, Math.ceil(Math.max(a[1], b[1], c[1])))

    const ndotl = Math.max(0, dot(t.fn, lightDir))
    const hemi = 0.48 + 0.14 * t.fn[1]
    const shade = Math.min(1.05, hemi + 0.52 * ndotl)
    const cr = Math.min(255, Math.round(t.col[0] * shade * 255))
    const cg = Math.min(255, Math.round(t.col[1] * shade * 255))
    const cb = Math.min(255, Math.round(t.col[2] * shade * 255))
    const alpha = t.alpha ?? 1
    const invA = 1 - alpha

    const invArea = 1 / area
    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const x = px + 0.5, y = py + 0.5
        const w0 = ((c[0] - b[0]) * (y - b[1]) - (c[1] - b[1]) * (x - b[0])) * invArea
        const w1 = ((a[0] - c[0]) * (y - c[1]) - (a[1] - c[1]) * (x - c[0])) * invArea
        const w2 = 1 - w0 - w1
        if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue
        const z = w0 * a[2] + w1 * b[2] + w2 * c[2]
        const idx = py * vw + px
        if (z >= zbuf[idx]) continue
        const off = ((vy + py) * bufW + (vx + px)) * 3
        if (!blend) {
          zbuf[idx] = z
          idbuf[idx] = t.id
          buf[off] = cr; buf[off + 1] = cg; buf[off + 2] = cb
        } else {
          buf[off] = Math.round(cr * alpha + buf[off] * invA)
          buf[off + 1] = Math.round(cg * alpha + buf[off + 1] * invA)
          buf[off + 2] = Math.round(cb * alpha + buf[off + 2] * invA)
        }
      }
    }
  }

  const transTris = []
  for (const t of tris) {
    const a = project(t.p0), b = project(t.p1), c = project(t.p2)
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    if (area >= -1e-4) continue // backface cull (CCW front in screen with Y down => area < 0)
    if ((t.alpha ?? 1) < 0.999) {
      transTris.push({ t, a, b, c, area, zAvg: (a[2] + b[2] + c[2]) / 3 })
    } else {
      rasterize(t, a, b, c, area, false)
    }
  }

  // 1px silhouette outline where opaque part ID or depth jumps
  const depthThresh = (radius || 1) * 0.08
  for (let py = 1; py < vh - 1; py++) {
    for (let px = 1; px < vw - 1; px++) {
      const idx = py * vw + px
      const id = idbuf[idx]
      if (!id) continue
      const z = zbuf[idx]
      const edge = (
        idbuf[idx + 1] !== id || idbuf[idx - 1] !== id ||
        idbuf[idx + vw] !== id || idbuf[idx - vw] !== id ||
        Math.abs(zbuf[idx + 1] - z) > depthThresh ||
        Math.abs(zbuf[idx + vw] - z) > depthThresh
      )
      if (edge) {
        const off = ((vy + py) * bufW + (vx + px)) * 3
        buf[off] = Math.round(buf[off] * 0.55)
        buf[off + 1] = Math.round(buf[off + 1] * 0.55)
        buf[off + 2] = Math.round(buf[off + 2] * 0.55)
      }
    }
  }

  // Alpha-blend translucent triangles back-to-front over opaque geometry & outlines
  transTris.sort((u, v) => v.zAvg - u.zAvg)
  for (const { t, a, b, c, area } of transTris) {
    rasterize(t, a, b, c, area, true)
  }
}

/** Render a 2x2 quad studio PNG preview (Iso, Front, Right, Top). */
export function renderPreview(model, { width = 1024, height = 768 } = {}) {
  const { tris, min, max } = extractTriangles(model)
  const rgb = Buffer.alloc(width * height * 3)
  // Fill studio background #f2f0ec
  for (let i = 0; i < rgb.length; i += 3) {
    rgb[i] = 242; rgb[i + 1] = 240; rgb[i + 2] = 236
  }

  const center = [(min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5, (min[2] + max[2]) * 0.5]
  const radius = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * 0.5 || 1

  const hw = Math.floor(width / 2), hh = Math.floor(height / 2)
  const views = [
    { x: 0, y: 0, basis: viewBasis([center[0] + 1, center[1] + 0.75, center[2] + 1], center, [0, 1, 0]) },
    { x: hw, y: 0, basis: viewBasis([center[0], center[1], center[2] + 1], center, [0, 1, 0]) },
    { x: 0, y: hh, basis: viewBasis([center[0] + 1, center[1], center[2]], center, [0, 1, 0]) },
    { x: hw, y: hh, basis: viewBasis([center[0], center[1] + 1, center[2]], center, [0, 0, -1]) }
  ]

  if (tris.length) {
    for (const v of views) renderViewport(rgb, width, v.x, v.y, hw, hh, tris, center, radius, v.basis)
  }

  // Subtle 1px divider cross between the 4 views
  for (let y = 0; y < height; y++) {
    const off = (y * width + hw) * 3
    rgb[off] = 212; rgb[off + 1] = 208; rgb[off + 2] = 202
  }
  for (let x = 0; x < width; x++) {
    const off = (hh * width + x) * 3
    rgb[off] = 212; rgb[off + 1] = 208; rgb[off + 2] = 202
  }

  return encodePng(width, height, rgb)
}
