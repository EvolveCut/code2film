// Evaluator for .model scripts: connects parsed AST to manifold-3d shapes and ops.

import fs from 'node:fs'
import path from 'node:path'
import { loadGlbPart } from './import-glb.mjs'
import { IDENTITY_MAT4, invertMat4, makeMat, makePart, mulMat4, trsToMat4, wasm } from './math.mjs'
import * as ops from './ops.mjs'
import { parseProgram, tokenize } from './parse.mjs'
import * as shapes from './shapes.mjs'

export const SPEC = `code2film model — .glb prop & architectural blockout generator (Y-up, metres, floor at y=0, front +z)

SYNTAX
  name = prim(...) | op(...) | op(...)     # top-level named object in .glb
  parent/child = prim(...) | op(...)       # child node (id: parent/child in stage.js / keys.js)
  _tmp = ...                               # local variable (not exported)
  [expr for i in 0..4]                     # list comprehension (0..4 => 0,1,2,3)
  #rrggbb                                  # hex color literal

PRIMITIVES (resting at y=0, centered on X/Z unless center=true)
  box(w, h, d, r=0, center=false)          cyl(r, h, rTop=r, segs=32, center=false)
  cone(r, h, segs=32)                      sphere(r, segs=32, center=false)
  pipe(rOut, rIn, h, segs=32)              ramp(w, h, d)        gable(w, h, d)
  extrude([[x,z],...], h, holes=[], r=0, axis=y)
  revolve([[r,y],...], segs=32, angle=360)
  loft([[y, [[x,z],...]], ...], axis=y, r=0)
  sweep(profile2d, path3d, scaleEnd=1, twist=0, closed=false)
  tube(path3d, r=0.04, segs=16, scaleEnd=1, closed=false)
  room(w, h, d, wall=0.18, floor=0, roof=false)
  arch(w, h, d, leg=0.35)                  stairs(w, h, d, steps=auto)
  table(w=1.4, h=0.75, d=0.7)              chair(w=0.46, seat=0.45, back=0.88)
  cup(r=0.045, h=0.10, handle=true)        door(w=0.92, h=2.04, side=left, handle=true, handleMat=)
  load("prop.glb")                         # import binary .glb for boolean/placement
  mat(#hex, rough=0.85, metal=0, alpha=1)  group()              spot(x, y, z, turn=0)

PIPE OPS
  cut(part, at=)      add(part, at=)       intersect(part)      shell(t, open=top)
  opening(front|back|left|right, w=0.95, h=2.1, offset=0, sill=0, arch=false, frame=0, frameMat=)
  window(front|back|left|right, w=1.2, h=1.0, sill=0.9, offset=0, frame=0, frameMat=)
  bevel(width, edges=all|vertical|horizontal|top|bottom, segs=1)
  simplify(tol=0.005) / decimate(tol=0.005)
  mat(m | #hex, rough=, metal=, alpha=)
  move(x, y, z)       turn(degY)           rot(rx, ry, rz)      scale(sx, sy, sz)
  mirror(x|y|z)       array(n, [dx,dy,dz]) radial(n, r=0)
  on: on(base, x=0, z=0, gap=0)                align(x|y|z, min|center|max, ref|val)
  against(ref, front|back|left|right, offset=0, gap=0)
  fit(room, front|back|left|right, side=center|left|right, index=0, gap=0.006)
  hinge(left|right|front|back|top|bottom)  pivot(x, y, z)       float()

CLI
  code2film model <file.model | -> -o <out.glb> [--preview=<out.png>] [--json]`

const SELECTORS = new Set([
  'front', 'back', 'left', 'right', 'top', 'bottom',
  'x', 'y', 'z', 'min', 'center', 'max', 'none',
  'all', 'vertical', 'horizontal'
])

const MATH = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  sqrt: Math.sqrt,
  abs: Math.abs,
  min: Math.min,
  max: Math.max,
  rad: deg => (deg * Math.PI) / 180,
  deg: rad => (rad * 180) / Math.PI
}

const HIDDEN = /^(\.evolvecut|out|\.git|node_modules)(\/|$)/i

function safeLoadPath(relPath, baseDir, rootDir) {
  if (!baseDir) throw new Error('load() is unavailable without a base directory')
  const guard = rootDir ?? baseDir
  const abs = path.resolve(baseDir, relPath)
  const rel = path.relative(guard, abs).split(path.sep).join('/')
  if (rel === '..' || rel.startsWith('../') || path.isAbsolute(rel) || HIDDEN.test(rel)) {
    throw new Error(`load("${relPath}"): path is outside the allowed folder`)
  }
  if (!fs.existsSync(abs)) throw new Error(`load("${relPath}"): file does not exist`)
  const realRel = path.relative(fs.realpathSync(guard), fs.realpathSync(abs)).split(path.sep).join('/')
  if (realRel === '..' || realRel.startsWith('../') || path.isAbsolute(realRel) || HIDDEN.test(realRel)) {
    throw new Error(`load("${relPath}"): symlink resolves outside the allowed folder`)
  }
  return abs
}

function worldMatOf(node) {
  const chain = []
  let cur = node
  while (cur && cur.parent) { chain.push(cur); cur = cur.parent }
  let mat = IDENTITY_MAT4
  for (let i = chain.length - 1; i >= 0; i--) {
    mat = mulMat4(mat, trsToMat4(chain[i].part.pos, chain[i].part.rot))
  }
  return mat
}

/** Build a scene model from .model source text. */
export async function buildModel(source, { baseDir = null, rootDir = null } = {}) {
  const W = await wasm()
  const ctx = { W, materials: new Map() }
  const stmts = parseProgram(tokenize(source))

  const locals = new Map()
  const root = { name: '', part: null, parent: null, children: new Map() }

  function getParentAndLeaf(pathStr) {
    const segs = pathStr.split('/')
    let cur = root
    for (let i = 0; i < segs.length - 1; i++) {
      const seg = segs[i]
      if (!cur.children.has(seg)) {
        cur.children.set(seg, { name: seg, part: ops.group(), parent: cur, children: new Map() })
      }
      cur = cur.children.get(seg)
    }
    return { parent: cur, leaf: segs.at(-1) }
  }

  function resolvePartInParent(node, currentParent) {
    if (node === currentParent) return { ...node.part, pos: [0, 0, 0], rot: [0, 0, 0] }
    if (node.parent === currentParent) return node.part
    if (node.part.kind !== 'solid') return node.part
    const relMat = mulMat4(invertMat4(worldMatOf(currentParent)), worldMatOf(node))
    return makePart(node.part.manifold.transform(relMat), node.part.mat, node.part.meta)
  }

  function resolveVar(name, env, currentParent) {
    if (env.has(name)) return env.get(name)
    if (locals.has(name)) return locals.get(name)
    for (let cur = currentParent; cur; cur = cur.parent) {
      if (cur !== root && cur.name === name) return resolvePartInParent(cur, currentParent)
      if (cur.children.has(name)) return resolvePartInParent(cur.children.get(name), currentParent)
    }
    if (name === 'pi') return Math.PI
    if (SELECTORS.has(name)) return name
    throw new Error(`unknown name "${name}"`)
  }

  function evalArgs(call, env, parent) {
    const args = call.args.map(a => evalNode(a, env, parent))
    const kwargs = {}
    for (const [key, val] of Object.entries(call.kwargs)) kwargs[key] = evalNode(val, env, parent)
    return { args, kwargs }
  }

  function runCall(name, args, kwargs) {
    if (MATH[name]) return MATH[name](...args)
    if (name === 'mat') return makeMat(args[0], kwargs)
    if (name === 'group') return ops.group(kwargs)
    if (name === 'spot') return ops.spot(args[0] ?? 0, args[1] ?? 0, args[2] ?? 0, kwargs)
    if (name === 'load') return loadGlbPart(ctx, safeLoadPath(args[0], baseDir, rootDir))
    const ctors = {
      box: () => shapes.box(ctx, args[0], args[1], args[2], kwargs),
      cyl: () => shapes.cyl(ctx, args[0], args[1], kwargs),
      cone: () => shapes.cone(ctx, args[0], args[1], kwargs),
      sphere: () => shapes.sphere(ctx, args[0], kwargs),
      pipe: () => shapes.pipe(ctx, args[0], args[1], args[2], kwargs),
      extrude: () => shapes.extrude(ctx, args[0], args[1], kwargs),
      revolve: () => shapes.revolve(ctx, args[0], kwargs),
      ramp: () => shapes.ramp(ctx, args[0], args[1], args[2]),
      gable: () => shapes.gable(ctx, args[0], args[1], args[2]),
      loft: () => shapes.loft(ctx, args[0], kwargs),
      sweep: () => shapes.sweep(ctx, args[0], args[1], kwargs),
      tube: () => shapes.tube(ctx, args[0], args[1], kwargs),
      room: () => shapes.room(ctx, args[0], args[1], args[2], kwargs),
      arch: () => shapes.arch(ctx, args[0], args[1], args[2], kwargs),
      stairs: () => shapes.stairs(ctx, args[0], args[1], args[2], kwargs),
      table: () => shapes.table(ctx, args[0], args[1], args[2], kwargs),
      chair: () => shapes.chair(ctx, args[0], kwargs),
      cup: () => shapes.cup(ctx, args[0], args[1], kwargs),
      door: () => shapes.door(ctx, args[0], args[1], kwargs)
    }
    if (!ctors[name]) throw new Error(`unknown function "${name}"`)
    return ctors[name]()
  }

  function runPipe(target, stageName, args, kwargs, parent) {
    if (stageName === 'mat') {
      const m = args[0]?.kind === 'mat' ? args[0] : makeMat(args[0], kwargs)
      return ops.paint(ctx, target, m)
    }
    if (stageName === 'float') return { ...target, floating: true }
    const pipeOps = {
      cut: () => ops.cut(target, args[0], kwargs),
      add: () => ops.add(target, args[0], kwargs),
      intersect: () => ops.intersect(target, args[0]),
      shell: () => ops.shell(ctx, target, args[0], kwargs),
      opening: () => ops.opening(ctx, target, args[0], kwargs),
      window: () => ops.windowCut(ctx, target, args[0], kwargs),
      bevel: () => ops.bevel(ctx, target, args[0], kwargs),
      simplify: () => ops.simplify(target, args[0]),
      decimate: () => ops.simplify(target, args[0]),
      move: () => ops.move(target, args[0], args[1], args[2]),
      turn: () => ops.turn(target, args[0]),
      rot: () => ops.rot(target, args[0], args[1], args[2]),
      scale: () => ops.scale(target, args[0], args[1], args[2]),
      mirror: () => ops.mirror(target, args[0]),
      array: () => ops.array(ctx, target, args[0], args[1]),
      radial: () => ops.radial(ctx, target, args[0], kwargs),
      on: () => ops.on(ctx, target, args[0], kwargs),
      align: () => ops.align(target, args[0], args[1], args[2]),
      against: () => ops.against(target, args[0], args[1], kwargs),
      fit: () => ops.fit(target, args[0], args[1], { ...kwargs, isChild: parent?.part === args[0] }),
      hinge: () => ops.hinge(target, args[0]),
      pivot: () => ops.pivot(target, args[0], args[1], args[2])
    }
    if (!pipeOps[stageName]) throw new Error(`unknown pipe op "${stageName}"`)
    return pipeOps[stageName]()
  }

  function evalNode(node, env, parent) {
    if (node.kind === 'lit') return node.value
    if (node.kind === 'var') return resolveVar(node.name, env, parent)
    if (node.kind === 'neg') return -evalNode(node.expr, env, parent)
    if (node.kind === 'list') return node.items.map(it => evalNode(it, env, parent))
    if (node.kind === 'comp') {
      const a = Math.trunc(evalNode(node.start, env, parent))
      const b = Math.trunc(evalNode(node.end, env, parent))
      const out = []
      for (let i = a; i < b; i++) {
        const sub = new Map(env)
        sub.set(node.varName, i)
        out.push(evalNode(node.expr, sub, parent))
      }
      return out
    }
    if (node.kind === 'bin') {
      const l = evalNode(node.left, env, parent), r = evalNode(node.right, env, parent)
      if (node.op === '+') return l + r
      if (node.op === '-') return l - r
      if (node.op === '*') return l * r
      return l / r
    }
    if (node.kind === 'call') {
      const { args, kwargs } = evalArgs(node, env, parent)
      return runCall(node.name, args, kwargs)
    }
    if (node.kind === 'pipe') {
      const target = evalNode(node.target, env, parent)
      const { args, kwargs } = evalArgs(node.stage, env, parent)
      return runPipe(target, node.stage.name, args, kwargs, parent)
    }
    throw new Error(`unexpected AST node "${node.kind}"`)
  }

  for (const stmt of stmts) {
    try {
      const isLocal = stmt.target.startsWith('_')
      const { parent, leaf } = isLocal ? { parent: root, leaf: stmt.target } : getParentAndLeaf(stmt.target)
      const val = evalNode(stmt.expr, new Map(), parent)
      if (isLocal) {
        locals.set(leaf, val)
      } else if (val && (val.kind === 'solid' || val.kind === 'group' || val.kind === 'spot')) {
        const prev = parent.children.get(leaf)
        parent.children.set(leaf, { name: leaf, part: val, parent, children: prev?.children ?? new Map() })
      } else {
        locals.set(stmt.target, val)
      }
    } catch (err) {
      throw new Error(`line ${stmt.line} (${stmt.target}): ${err.message}`, { cause: err })
    }
  }

  return { kernel: ctx, root }
}
