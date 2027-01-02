// Pure scene data shared by renderers, editor and CLI. Bounds and offsets
// are fractions of the stage. All resolved times are clip seconds.
import { validCurve } from './curves.js'
import { groups } from './layout.js'

const finite = Number.isFinite
const record = v => v && typeof v === 'object' && !Array.isArray(v)
const properties = ['x', 'y', 'scale', 'rotate', 'opacity']
const fields = new Set(['id', 'fit', 'focus', 'ease', 'effect', 'duration', 'values', 'accent', 'tracking', 'avoid', 'avoidBand', 'safe', 'gap', 'text', 'image', 'color', 'background', 'font', 'weight', 'align', 'radius', 'w', 'h', ...properties,
  'from', 'to', 'enter', 'exit', 'loop', 'keys', 'follow', 'after', 'delay', 'beat'])

export function elements(data) {
  if (data.frame !== undefined && !['stage', 'safe', 'aboveCaptions'].includes(data.frame)) throw new Error('Expected stage, safe or aboveCaptions')
  if (data.background !== undefined && typeof data.background !== 'string') throw new Error('Expected a background colour')
  if (!Array.isArray(data.elements)) throw new Error('Expected elements array')
  const { bpm = 120, stagger = 0 } = data
  if (!finite(bpm) || bpm <= 0 || !finite(stagger) || stagger < 0) throw new Error('Invalid bpm or stagger')
  const byId = new Map()
  for (const [i, e] of data.elements.entries()) {
    const id = e?.id
    if (!record(e) || typeof id !== 'string' || !id.trim() || byId.has(id)) throw new Error('Invalid or duplicate element id at ' + i)
    const fail = detail => { throw new Error(id + ': ' + detail) }
    for (const field of Object.keys(e)) if (!fields.has(field)) fail('unknown field ' + field)
    for (const field of ['text', 'image', 'color', 'background', 'follow', 'after']) {
      if (field in e && typeof e[field] !== 'string') fail('invalid ' + field)
    }
    if ('tracking' in e && !finite(e.tracking)) fail('invalid tracking')
    if ('ease' in e && !validCurve(e.ease)) fail('invalid ease')
    if (e.effect !== undefined) {
      if (!['rise', 'roll', 'bars'].includes(e.effect) || e.image) fail('invalid effect')
      if ('duration' in e && (!finite(e.duration) || e.duration <= 0)) fail('invalid duration')
      if (e.effect === 'rise' && !e.text) fail('rise requires text')
      if (e.effect === 'roll' && (!e.text || !/^[0-9,.]+$/.test(e.text) || !/\d/.test(e.text) || e.text.length > 15)) fail('roll requires numeric text')
      if (e.effect === 'bars' && (e.text || !Array.isArray(e.values) || !e.values.length || e.values.length > 2048 || !e.values.every(v => finite(v) && v >= 0) || !e.values.some(v => v > 0))) fail('bars requires nonnegative values and a positive peak')
    }
    if (e.fit !== undefined && (!e.image || !['contain', 'cover'].includes(e.fit))) fail('expected image fit contain or cover')
    if (e.focus !== undefined && (!e.image || !Array.isArray(e.focus) || e.focus.length !== 2 || !e.focus.every(n => finite(n) && n >= 0 && n <= 1))) fail('expected focus [x,y] in 0..1')
    if (e.image && e.text !== undefined) fail('choose text or image')
    if (e.image && /^(?:[a-z]+:|[/\\])|(?:^|[/\\])\.\.(?:[/\\]|$)/i.test(e.image)) fail('use a local image path')
    if (e.align !== undefined && !['left', 'center', 'right'].includes(e.align)) fail('invalid alignment')
    for (const field of ['w', 'h', 'font', 'weight', 'loop']) if (field in e && !(finite(e[field]) && e[field] > 0)) fail('invalid ' + field)
    for (const field of [...properties, 'radius', 'from', 'to', 'delay', 'beat']) if (field in e && !finite(e[field])) fail('invalid ' + field)
    if (['from', 'after', 'beat'].filter(k => k in e).length > 1) fail('choose from, after or beat')
    for (const field of ['enter', 'exit']) {
      const fx = e[field]
      if (fx === undefined) continue
      if (!record(fx) || !finite(fx.duration) || fx.duration <= 0) fail(field + ' needs a positive duration')
      if ('ease' in fx && !validCurve(fx.ease)) fail('invalid ' + field + '.ease')
      for (const k of Object.keys(fx)) if (k !== 'ease' && (!['duration', ...properties].includes(k) || !finite(fx[k]))) fail('invalid ' + field + '.' + k)
    }
    if (e.keys !== undefined) {
      if (!Array.isArray(e.keys) || !e.keys.length) fail('expected keys')
      for (const [j, key] of e.keys.entries()) {
        if (!finite(key?.at) || key.at < 0 || (j && key.at <= e.keys[j - 1].at)) fail('keys need increasing local seconds')
        if ('ease' in key && !validCurve(key.ease)) fail('invalid key ease')
        for (const k of Object.keys(key)) if (k !== 'at' && k !== 'ease' && (!properties.includes(k) || !finite(key[k]))) fail('invalid key.' + k)
      }
    }
    byId.set(id, { e, i, fail })
  }
  const sorted = [], busy = new Set()
  function resolve(id) {
    const row = byId.get(id)
    if (!row) throw new Error('Unknown element: ' + id)
    if (busy.has(id)) row.fail('cyclic dependency')
    if (row.from !== undefined) return row
    busy.add(id)
    const { e, i, fail } = row
    let start = e.from ?? i * stagger
    if (e.beat !== undefined) start = e.beat * 60 / bpm
    if (e.after !== undefined) start = resolve(e.after).to
    if (e.follow !== undefined) resolve(e.follow)
    if (e.avoid !== 'auto' && !Array.isArray(e.avoid ?? [])) fail('avoid must be auto or list element IDs')
    if ('gap' in e && (!finite(e.gap) || e.gap < 0)) fail('invalid gap')
    // Automatic labels avoid foreground content regardless of paint order.
    // Earlier automatic labels have priority. A background filling the
    // stage is a surface, not an obstacle.
    row.obstacles = e.avoid ?? []
    if (e.avoid === 'auto') {
      row.obstacles = data.elements.filter((other, j) => {
        if (j === i || other.follow === id || other.after === id) return false
        if (other.avoid === 'auto' && j > i) return false
        return other.text || other.image || other.effect || (other.background && (other.w ?? 1) * (other.h ?? 1) < 0.8)
      }).map(other => other.id)
    }
    for (const other of row.obstacles) resolve(other)
    const from = start + (e.delay ?? 0), to = e.to ?? Infinity
    if (!finite(from) || from < 0 || to <= from) fail('invalid interval, after requires a finite end')
    if (e.exit && !finite(to)) fail('exit needs to')
    if ((e.enter?.duration ?? 0) + (e.exit?.duration ?? 0) > to - from + 1e-9) fail('entry and exit overlap at ' + from + 's')
    Object.assign(row, { from, to })
    sorted.push(row)
    busy.delete(id)
    return row
  }
  for (const id of byId.keys()) resolve(id)
  groups(data)
  return sorted
}

export function editElement(data, op) {
  if (!Array.isArray(data.elements)) throw new Error('Expected an elements track')
  const rows = data.elements
  if (Object.hasOwn(op, 'add')) {
    if (!record(op.add) || Object.keys(op).some(k => !['add', 'before'].includes(k))) throw new Error('Expected {add:{id,...},before?}')
    if (rows.some(e => e.id === op.add.id)) throw new Error('Duplicate element: ' + op.add.id)
    const at = op.before === undefined ? rows.length : rows.findIndex(e => e.id === op.before)
    if (at < 0) throw new Error('Missing insertion anchor: ' + op.before)
    rows.splice(at, 0, op.add)
    return op.add.id
  }
  if (Object.hasOwn(op, 'remove')) {
    if (Object.keys(op).length !== 1) throw new Error('Expected {remove:id}')
    const at = rows.findIndex(e => e.id === op.remove)
    if (at < 0) throw new Error('Unknown element: ' + op.remove)
    rows.splice(at, 1)
    return op.remove
  }
  const { id, set } = op
  if (Object.keys(op).some(k => !['id', 'set'].includes(k)) || !record(set) || 'id' in set) throw new Error('Expected {id,set} with stable id')
  const i = data.elements?.findIndex(e => e.id === id) ?? -1
  if (i < 0) throw new Error('Unknown element: ' + id)
  const next = { ...data.elements[i], ...set }
  for (const [k, v] of Object.entries(set)) if (v === null) delete next[k]
  data.elements[i] = next
  return id
}
