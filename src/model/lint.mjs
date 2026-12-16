// Spatial lint and compact ~100-token geometry report for code2film models.
// Catches floating props, solid overlaps, narrow doorways, and steep stairs.

import { bboxOf, mulMat4, trsToMat4 } from './math.mjs'

const IDENTITY = [
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1
]

const round = v => Math.round(v * 1000) / 1000

function boxesOverlap(a, b, eps = 0.002) {
  return (
    a.min[0] < b.max[0] - eps && a.max[0] > b.min[0] + eps &&
    a.min[1] < b.max[1] - eps && a.max[1] > b.min[1] + eps &&
    a.min[2] < b.max[2] - eps && a.max[2] > b.min[2] + eps
  )
}

/** Collect flat list of all nodes with their full world transform and world Manifold. */
export function collectWorldNodes(model) {
  const out = []
  function walk(treeNode, prefix, parentMat, parentId) {
    for (const child of treeNode.children.values()) {
      const id = prefix ? `${prefix}/${child.name}` : child.name
      const localMat = trsToMat4(child.part.pos, child.part.rot)
      const worldMat = mulMat4(parentMat, localMat)
      let worldManifold = null
      let box = null
      let triangles = 0
      if (child.part.kind === 'solid') {
        worldManifold = child.part.manifold.transform(worldMat)
        box = bboxOf(worldManifold)
        triangles = worldManifold.numTri()
      }
      const pos = [round(worldMat[12]), round(worldMat[13]), round(worldMat[14])]
      out.push({
        id,
        parentId,
        kind: child.part.kind,
        part: child.part,
        worldMat,
        worldManifold,
        box,
        pos,
        triangles
      })
      walk(child, id, worldMat, id)
    }
  }
  walk(model.root, '', IDENTITY, null)
  return out
}

/** Run spatial & scale checks across all world-space nodes. */
export function lintModel(model) {
  const nodes = collectWorldNodes(model)
  const solids = nodes.filter(n => n.kind === 'solid')
  const warnings = []

  // 1. Floating check: solid above floor (minY > 0.02 m) with no support beneath/touching
  for (let i = 0; i < solids.length; i++) {
    const a = solids[i]
    if (a.part.floating || a.box.min[1] <= 0.02) continue
    let supported = false
    for (let j = 0; j < solids.length; j++) {
      if (i === j) continue
      const b = solids[j]
      // Coarse AABB expansion check before calling exact minGap
      const expand = 0.05
      const near = (
        a.box.min[0] <= b.box.max[0] + expand && a.box.max[0] >= b.box.min[0] - expand &&
        a.box.min[1] <= b.box.max[1] + expand && a.box.max[1] >= b.box.min[1] - expand &&
        a.box.min[2] <= b.box.max[2] + expand && a.box.max[2] >= b.box.min[2] - expand
      )
      if (near && a.worldManifold.minGap(b.worldManifold, 0.05) <= 0.015) {
        supported = true
        break
      }
    }
    if (!supported) {
      warnings.push(`${a.id} floats ${round(a.box.min[1])} m above the floor (nothing touches it)`)
    }
  }

  // 2. Overlap check between solids
  for (let i = 0; i < solids.length; i++) {
    const a = solids[i]
    for (let j = i + 1; j < solids.length; j++) {
      const b = solids[j]
      if (!boxesOverlap(a.box, b.box, 0.005)) continue
      const inter = a.worldManifold.intersect(b.worldManifold)
      const vol = inter.isEmpty() ? 0 : inter.volume()
      inter.delete()
      const minVol = Math.min(a.worldManifold.volume(), b.worldManifold.volume())
      if (vol > 1e-4 && vol > 0.02 * minVol) {
        warnings.push(`${a.id} overlaps ${b.id} (${round(vol)} m³)`)
      }
    }
  }

  // 3. Human-scale checks for doorways and stairs (matching acts.js STEP = 0.45 m)
  for (const n of solids) {
    const meta = n.part.meta
    if (!meta) continue
    for (const op of meta.openings ?? []) {
      if (op.sill <= 0.25 && (op.w < 0.6 || op.h < 1.8)) {
        warnings.push(`${n.id} ${op.face} doorway (${op.w}×${op.h} m) may be too small for a figure`)
      }
    }
    if (meta.kind === 'stairs' && meta.riser > 0.42) {
      warnings.push(`${n.id} step height (${round(meta.riser)} m) exceeds acts.js STEP (0.45 m)`)
    }
  }

  const totalTriangles = solids.reduce((s, n) => s + n.triangles, 0)
  const objects = nodes.map(n => ({
    id: n.id,
    kind: n.kind,
    pos: n.pos,
    size: n.box ? n.box.size.map(round) : [0, 0, 0],
    triangles: n.triangles
  }))

  for (const n of solids) n.worldManifold.delete()

  return {
    ok: true,
    wt: 'ok',
    parts: solids.length,
    spots: nodes.filter(n => n.kind === 'spot').length,
    triangles: totalTriangles,
    warnings,
    objects
  }
}

/** Format a compact textual report (~100 tokens) for CLI/agent consumption. */
export function formatReport(lint, outPath, byteLength) {
  const lines = [
    `${outPath} (${(byteLength / 1024).toFixed(1)} KB)  WT=${lint.wt}  ${lint.parts} parts, ${lint.spots} spots, ${lint.triangles} tris`
  ]
  for (const o of lint.objects) {
    const dim = o.kind === 'solid' ? `  size=[${o.size.join(', ')}]` : ''
    lines.push(`  ${o.id} (${o.kind})  at=[${o.pos.join(', ')}]${dim}`)
  }
  for (const w of lint.warnings) lines.push(`  warning: ${w}`)
  return lines.join('\n')
}
