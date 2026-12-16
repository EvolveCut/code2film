// Binary glTF 2.0 (.glb) exporter for code2film models.
// Emits one primitive per solid (using COLOR_0 when boolean parts have mixed colors)
// so Three.js GLTFLoader never wraps a solid in an extra Group and stage.js inside()
// ray-parity checks see a single closed manifold mesh.

import { CLAY_MAT, eulerToQuat } from './math.mjs'

const srgbToLinear = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const colorToLinear = rgb => [srgbToLinear(rgb[0]), srgbToLinear(rgb[1]), srgbToLinear(rgb[2])]

function matKey(mat) {
  const c = mat.color.map(v => Math.round(v * 1000))
  const e = mat.emissive ? mat.emissive.map(v => Math.round(v * 1000)).join(',') : ''
  return `${c.join(',')}|${mat.rough}|${mat.metal}|${mat.alpha}|${e}`
}

function extractPrimitives(part, materials) {
  const withNormals = part.manifold.calculateNormals(3, 50)
  const mesh = withNormals.getMesh(3)
  const stride = mesh.numProp
  const vp = mesh.vertProperties
  const tv = mesh.triVerts
  const runIdx = mesh.runIndex
  const runIds = mesh.runOriginalID
  const numRuns = runIds?.length ?? 0

  const buildAllSingle = mat => {
    const positions = new Float32Array(mesh.numVert * 3)
    const normals = new Float32Array(mesh.numVert * 3)
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]
    for (let v = 0; v < mesh.numVert; v++) {
      const off = v * stride
      const x = vp[off], y = vp[off + 1], z = vp[off + 2]
      let nx = vp[off + 3], ny = vp[off + 4], nz = vp[off + 5]
      const len = Math.hypot(nx, ny, nz)
      if (len > 1e-6) { nx /= len; ny /= len; nz /= len }
      else { nx = 0; ny = 1; nz = 0 }
      positions[v * 3] = x; positions[v * 3 + 1] = y; positions[v * 3 + 2] = z
      normals[v * 3] = nx; normals[v * 3 + 1] = ny; normals[v * 3 + 2] = nz
      if (x < min[0]) min[0] = x; if (y < min[1]) min[1] = y; if (z < min[2]) min[2] = z
      if (x > max[0]) max[0] = x; if (y > max[1]) max[1] = y; if (z > max[2]) max[2] = z
    }
    return [{ positions, normals, indices: new Uint32Array(tv), min, max, mat }]
  }

  let out
  if (numRuns <= 1) {
    const singleMat = (numRuns === 1 ? materials.get(runIds[0]) : null) ?? part.mat ?? CLAY_MAT
    out = buildAllSingle(singleMat)
  } else {
    const groups = new Map()
    for (let r = 0; r < numRuns; r++) {
      const start = runIdx[r], end = runIdx[r + 1]
      if (end <= start) continue
      const m = materials.get(runIds[r]) ?? part.mat ?? CLAY_MAT
      const key = matKey(m)
      let g = groups.get(key)
      if (!g) {
        g = {
          mat: m,
          positions: [],
          normals: [],
          indices: [],
          vertMap: new Map(),
          min: [Infinity, Infinity, Infinity],
          max: [-Infinity, -Infinity, -Infinity]
        }
        groups.set(key, g)
      }
      for (let i = start; i < end; i++) {
        const origV = tv[i]
        let mapped = g.vertMap.get(origV)
        if (mapped === undefined) {
          const off = origV * stride
          const x = vp[off], y = vp[off + 1], z = vp[off + 2]
          let nx = vp[off + 3], ny = vp[off + 4], nz = vp[off + 5]
          const len = Math.hypot(nx, ny, nz)
          if (len > 1e-6) { nx /= len; ny /= len; nz /= len }
          else { nx = 0; ny = 1; nz = 0 }
          if (x < g.min[0]) g.min[0] = x; if (y < g.min[1]) g.min[1] = y; if (z < g.min[2]) g.min[2] = z
          if (x > g.max[0]) g.max[0] = x; if (y > g.max[1]) g.max[1] = y; if (z > g.max[2]) g.max[2] = z
          mapped = g.positions.length / 3
          g.positions.push(x, y, z)
          g.normals.push(nx, ny, nz)
          g.vertMap.set(origV, mapped)
        }
        g.indices.push(mapped)
      }
    }
    if (groups.size === 1) {
      out = buildAllSingle([...groups.values()][0].mat)
    } else if (groups.size === 0) {
      out = buildAllSingle(part.mat ?? CLAY_MAT)
    } else {
      out = [...groups.values()].map(g => ({
        positions: new Float32Array(g.positions),
        normals: new Float32Array(g.normals),
        indices: new Uint32Array(g.indices),
        min: g.min,
        max: g.max,
        mat: g.mat
      }))
    }
  }

  withNormals.delete()
  return out
}

/** Serialize a built model ({ kernel, root }) into a binary glTF 2.0 (.glb) Buffer. */
export function writeGlb(model) {
  const { materials } = model.kernel
  const nodes = []
  const meshes = []
  const gltfMats = []
  const matCache = new Map()
  const bufferViews = []
  const accessors = []
  const binChunks = []
  let byteOffset = 0

  function pushBytes(typedArray) {
    const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength)
    const pad = (4 - (raw.length % 4)) % 4
    const viewIndex = bufferViews.length
    bufferViews.push({ buffer: 0, byteOffset, byteLength: raw.length })
    binChunks.push(raw)
    if (pad) binChunks.push(Buffer.alloc(pad))
    byteOffset += raw.length + pad
    return viewIndex
  }

  function getMatIndex(mat) {
    const key = matKey(mat)
    if (matCache.has(key)) return matCache.get(key)
    const lin = colorToLinear(mat.color)
    const pbr = {
      baseColorFactor: [lin[0], lin[1], lin[2], mat.alpha],
      roughnessFactor: mat.rough,
      metallicFactor: mat.metal
    }
    const def = { pbrMetallicRoughness: pbr }
    if (mat.alpha < 1) def.alphaMode = 'BLEND'
    if (mat.emissive) {
      def.emissiveFactor = colorToLinear(mat.emissive)
    }
    const idx = gltfMats.length
    gltfMats.push(def)
    matCache.set(key, idx)
    return idx
  }

  function addNode(treeNode) {
    const nodeIdx = nodes.length
    const { part } = treeNode
    const gltfNode = { name: treeNode.name }
    nodes.push(gltfNode)

    const [px, py, pz] = part.pos
    if (px !== 0 || py !== 0 || pz !== 0) gltfNode.translation = [px, py, pz]
    const [rx, ry, rz] = part.rot
    if (rx !== 0 || ry !== 0 || rz !== 0) gltfNode.rotation = eulerToQuat(part.rot)

    if (part.kind === 'solid') {
      const prims = extractPrimitives(part, materials)
      const meshPrimitives = prims.map(data => {
        const posView = pushBytes(data.positions)
        const posAcc = accessors.length
        accessors.push({
          bufferView: posView,
          componentType: 5126,
          count: data.positions.length / 3,
          type: 'VEC3',
          min: data.min,
          max: data.max
        })

        const normView = pushBytes(data.normals)
        const normAcc = accessors.length
        accessors.push({
          bufferView: normView,
          componentType: 5126,
          count: data.normals.length / 3,
          type: 'VEC3'
        })

        const idxView = pushBytes(data.indices)
        const idxAcc = accessors.length
        accessors.push({
          bufferView: idxView,
          componentType: 5125,
          count: data.indices.length,
          type: 'SCALAR'
        })

        return {
          attributes: { POSITION: posAcc, NORMAL: normAcc },
          indices: idxAcc,
          material: getMatIndex(data.mat)
        }
      })

      const meshIdx = meshes.length
      meshes.push({
        name: treeNode.name,
        primitives: meshPrimitives
      })
      gltfNode.mesh = meshIdx
    }

    if (treeNode.children.size > 0) {
      gltfNode.children = [...treeNode.children.values()].map(addNode)
    }
    return nodeIdx
  }

  const rootNodes = [...model.root.children.values()].map(addNode)
  const gltf = {
    asset: { version: '2.0', generator: 'code2film' },
    scene: 0,
    scenes: [{ nodes: rootNodes }],
    nodes,
    meshes,
    materials: gltfMats,
    accessors,
    bufferViews,
    buffers: [{ byteLength: byteOffset }]
  }

  const jsonRaw = Buffer.from(JSON.stringify(gltf), 'utf8')
  const jsonPad = (4 - (jsonRaw.length % 4)) % 4
  const jsonLen = jsonRaw.length + jsonPad
  const totalLen = 12 + 8 + jsonLen + 8 + byteOffset

  const out = Buffer.alloc(totalLen)
  let off = 0
  out.writeUInt32LE(0x46546c67, off); off += 4 // 'glTF'
  out.writeUInt32LE(2, off); off += 4          // version 2
  out.writeUInt32LE(totalLen, off); off += 4

  out.writeUInt32LE(jsonLen, off); off += 4
  out.writeUInt32LE(0x4e4f534a, off); off += 4 // 'JSON'
  jsonRaw.copy(out, off); off += jsonRaw.length
  for (let i = 0; i < jsonPad; i++) out[off++] = 0x20

  out.writeUInt32LE(byteOffset, off); off += 4
  out.writeUInt32LE(0x004e4942, off); off += 4 // 'BIN\0'
  for (const chunk of binChunks) { chunk.copy(out, off); off += chunk.length }

  return out
}
