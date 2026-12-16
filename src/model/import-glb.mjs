// Pure-JS binary glTF 2.0 (.glb) importer for manifold-3d re-editing via load().

import fs from 'node:fs'
import { CLAY_MAT, IDENTITY_MAT4, finishSolid, mulMat4, tagSolid } from './math.mjs'

const linearToSrgb = c => (c <= 0.0031308 ? c * 12.92 : 1.055 * (c ** (1 / 2.4)) - 0.055)

function quatToMat4([x, y, z, w], t = [0, 0, 0], s = [1, 1, 1]) {
  const x2 = x + x, y2 = y + y, z2 = z + z
  const xx = x * x2, xy = x * y2, xz = x * z2
  const yy = y * y2, yz = y * z2, zz = z * z2
  const wx = w * x2, wy = w * y2, wz = w * z2
  return [
    (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
    (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
    (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
    t[0], t[1], t[2], 1
  ]
}

function nodeLocalMat(node) {
  if (node.matrix) return node.matrix
  const t = node.translation ?? [0, 0, 0]
  const r = node.rotation ?? [0, 0, 0, 1]
  const s = node.scale ?? [1, 1, 1]
  return quatToMat4(r, t, s)
}

function readAccessor(gltf, bin, accIdx) {
  const acc = gltf.accessors[accIdx]
  const view = gltf.bufferViews[acc.bufferView]
  const byteOff = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0)
  const stride = view.byteStride ?? 0
  const numComp = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[acc.type]
  const Reader = {
    5121: { arr: Uint8Array, size: 1, get: (dv, o) => dv.getUint8(o) },
    5123: { arr: Uint16Array, size: 2, get: (dv, o) => dv.getUint16(o, true) },
    5125: { arr: Uint32Array, size: 4, get: (dv, o) => dv.getUint32(o, true) },
    5126: { arr: Float32Array, size: 4, get: (dv, o) => dv.getFloat32(o, true) }
  }[acc.componentType]
  if (!Reader || !numComp) throw new Error(`unsupported glTF accessor type ${acc.type}/${acc.componentType}`)
  const out = new Reader.arr(acc.count * numComp)
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength)
  const step = stride || (numComp * Reader.size)
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < numComp; c++) {
      out[i * numComp + c] = Reader.get(dv, byteOff + i * step + c * Reader.size)
    }
  }
  return out
}

/** Load a binary .glb file into a manifold SolidPart. */
export function loadGlbPart(ctx, filePath) {
  const buf = fs.readFileSync(filePath)
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67 || buf.readUInt32LE(4) !== 2) {
    throw new Error(`${filePath}: not a valid binary glTF 2.0 (.glb) file`)
  }
  let off = 12, gltf = null, bin = Buffer.alloc(0)
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32LE(off)
    const type = buf.readUInt32LE(off + 4)
    const data = buf.subarray(off + 8, off + 8 + len)
    if (type === 0x4e4f534a) gltf = JSON.parse(data.toString('utf8'))
    else if (type === 0x004e4942) bin = data
    off += 8 + len
  }
  if (!gltf?.meshes?.length) throw new Error(`${filePath}: glTF has no meshes`)

  const { W } = ctx
  const solids = []
  let firstMat = CLAY_MAT
  let hasMat = false

  const visit = (nodeIdx, parentMat) => {
    const node = gltf.nodes[nodeIdx]
    const worldMat = mulMat4(parentMat, nodeLocalMat(node))
    if (node.mesh !== undefined) {
      const meshDef = gltf.meshes[node.mesh]
      for (const prim of meshDef.primitives) {
        if (prim.attributes.POSITION === undefined) continue
        let primMat = CLAY_MAT
        const gMat = prim.material !== undefined ? gltf.materials?.[prim.material] : null
        if (gMat) {
          const pbr = gMat.pbrMetallicRoughness ?? {}
          const f = pbr.baseColorFactor ?? [1, 1, 1, 1]
          const ef = gMat.emissiveFactor
          primMat = {
            kind: 'mat',
            color: [linearToSrgb(f[0]), linearToSrgb(f[1]), linearToSrgb(f[2])],
            rough: pbr.roughnessFactor ?? 0.85,
            metal: pbr.metallicFactor ?? 0,
            alpha: f[3] ?? 1,
            emissive: ef ? [linearToSrgb(ef[0]), linearToSrgb(ef[1]), linearToSrgb(ef[2])] : null
          }
          if (!hasMat) {
            firstMat = primMat
            hasMat = true
          }
        }
        const pos = readAccessor(gltf, bin, prim.attributes.POSITION)
        const vCount = pos.length / 3
        let triVerts
        if (prim.indices !== undefined) {
          triVerts = new Uint32Array(readAccessor(gltf, bin, prim.indices))
        } else {
          triVerts = new Uint32Array(vCount)
          for (let i = 0; i < vCount; i++) triVerts[i] = i
        }
        const mesh = new W.Mesh({ numProp: 3, vertProperties: pos, triVerts })
        mesh.merge()
        const m = W.Manifold.ofMesh(mesh).transform(worldMat)
        if (!m.isEmpty()) solids.push(tagSolid(ctx, m, primMat))
      }
    }
    for (const c of node.children ?? []) visit(c, worldMat)
  }

  const scene = gltf.scenes?.[gltf.scene ?? 0]
  for (const n of scene?.nodes ?? []) visit(n, IDENTITY_MAT4)
  if (!solids.length) throw new Error(`${filePath}: no manifold solid geometry found`)
  const combined = solids.length === 1 ? solids[0] : W.Manifold.union(solids)
  return finishSolid(ctx, combined, firstMat, null, `load("${filePath}")`)
}
