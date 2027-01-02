// Shared by the CLI and editing hosts. Input belongs to the caller.
// Mutate only a detached copy of the scene; the host owns locks and persistence.
import { gridKeys } from '../browser/shared/grid.js'
import { validCurve } from '../browser/shared/curves.js'
import { elements, editElement } from '../browser/shared/elements.js'
import { clock } from '../browser/shared/clock.js'

const object = v => v !== null && typeof v === 'object' && !Array.isArray(v)
export const index = n => Number.isSafeInteger(n) && n >= 0
const vector = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)

function track(data, name, create = false) {
  let parent = data, key = name
  if (typeof name === 'string' && name.startsWith('objects/') && name.length > 8) {
    if (create) data.objects ??= {}
    parent = data.objects
    key = name.slice(8)
  } else if (name !== 'shots' && name !== 'acts') throw new Error('Expected shots, acts or objects/<id>')
  if (!object(parent)) throw new Error('Missing objects map')
  if (create && !Object.hasOwn(parent, key)) Object.defineProperty(parent, key, { value: [], enumerable: true })
  if (!Object.hasOwn(parent, key) || !Array.isArray(parent[key])) throw new Error('Missing track ' + name)
  return parent[key]
}

const target = v => vector(v) || (typeof v === 'string' && v.length > 0)

function validate(name, rows) {
  if (name.startsWith('objects/') && !rows.length) throw new Error(name + ' needs at least one key')
  for (const [i, row] of rows.entries()) {
    const where = name + '[' + i + ']'
    if (!object(row)) throw new Error(where + ': expected an object')
    if (name === 'acts') {
      for (const field of ['from', 'to']) {
        if (field in row && !Number.isFinite(row[field]) && !object(row[field])) throw new Error(where + ': invalid ' + field)
      }
      if (Number.isFinite(row.to) && Number.isFinite(row.from) && row.from >= row.to) throw new Error(where + ': invalid interval')
      continue
    }
    if (!Number.isFinite(row.at) || row.at < rows[i - 1]?.at) throw new Error(where + ': expected ordered seconds')
    if (row.ease !== undefined && !validCurve(row.ease) && !(name.startsWith('objects/') && row.ease === 'thrown')) throw new Error(where + ': invalid ease')
    if (name === 'shots') {
      const { eye, look, fit, fov } = row
      if (!vector(eye) || !(target(look) || (Array.isArray(look) && look.length && look.every(target)))) {
        throw new Error(where + ': expected eye and look')
      }
      if (!(Number.isFinite(fit) && fit > 0) && !(Number.isFinite(fov) && fov > 0 && fov < 180)) {
        throw new Error(where + ': expected positive fit or fov below 180')
      }
    }
    for (const field of ['place', 'turn']) {
      if (field in row && !vector(row[field])) throw new Error(where + ': invalid ' + field)
    }
    if ('size' in row && !vector(row.size) && !Number.isFinite(row.size)) throw new Error(where + ': invalid size')
    if ('shown' in row && typeof row.shown !== 'boolean') throw new Error(where + ': invalid shown')
  }
}

function tracks(data) {
  const names = ['shots', 'acts'].filter(n => n in data)
  for (const id of Object.keys(data.objects ?? {})) names.push('objects/' + id)
  return names
}

// Windows select starts in clip seconds, including the left boundary only.
// Derived times follow their anchors and are never shifted a second time.
export function validateRange(range) {
  if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite) || range[0] >= range[1]) {
    throw new Error('Expected [from,to] in increasing clip seconds')
  }
}

function windowRows(data, names, range, visit) {
  validateRange(range)
  if (!Array.isArray(names) || !names.length || new Set(names).size !== names.length) throw new Error('Expected distinct tracks')
  const speed = clock(data.speed)
  let linked = 0
  for (const name of names) {
    const time = name === 'shots' ? clock() : speed
    const rows = track(data, name)
    const [start, end] = range.map(time.at)
    for (const [i, row] of rows.entries()) {
      const at = name === 'acts' ? row.from : row.at
      if (!Number.isFinite(at)) { linked++; continue }
      if (at >= start && at < end) visit(name, i, row, time, at)
    }
  }
  return linked
}

// Change clip-time offsets while retaining beat, stagger and after anchors.
// An end shifted in this batch already moves a dependent start by the
// requested amount. Only unanchored starts need another offset.
function shiftElements(data, op, changed) {
  validateRange(op.range)
  const [start, end] = op.range
  const all = elements(data)
  const wanted = selection(op.ids, 'IDs')
  if (wanted) {
    const known = new Set(all.map(r => r.e.id))
    for (const id of wanted) if (!known.has(id)) throw new Error('Unknown element: ' + id)
  }
  const rows = all.filter(r => r.from >= start && r.from < end && (!wanted || wanted.has(r.e.id)))
  const moved = new Set(rows.map(r => r.e.id))
  const plus = n => Number((n + op.shift).toFixed(12))
  for (const { e } of rows) {
    if (!moved.has(e.after)) {
      if (e.from !== undefined) e.from = plus(e.from)
      else e.delay = plus(e.delay ?? 0)
    }
    if (e.to !== undefined) e.to = plus(e.to)
    changed.add(e.id)
  }
  return rows.length
}

function shift(data, op, names, mark, changed) {
  if (!Number.isFinite(op.shift) || !op.shift || Object.keys(op).some(k => !['shift', 'range', 'tracks', 'ids'].includes(k))) {
    throw new Error('Expected {shift,range,tracks?}')
  }
  const defaults = tracks(data)
  if (data.elements) defaults.push('elements')
  const selected = op.tracks ?? (op.ids ? ['elements'] : defaults)
  if (!Array.isArray(selected) || !selected.length || new Set(selected).size !== selected.length) throw new Error('Expected distinct tracks')
  if (op.ids !== undefined && (selected.length !== 1 || selected[0] !== 'elements')) throw new Error('ids selects elements only')
  let moved = selected.includes('elements') ? shiftElements(data, op, changed) : 0
  const other = selected.filter(n => n !== 'elements')
  let linked = 0
  if (other.length) linked = windowRows(data, other, op.range, (name, i, row, time) => {
    mark(name, row)
    const fields = name === 'acts' ? ['from', 'to'] : ['at']
    for (const field of fields) {
      if (!Number.isFinite(row[field])) continue
      const next = time.back(row[field]) + op.shift
      if (!Number.isFinite(next) || next < -1e-10) throw new Error(name + '[' + i + ']: would start before zero')
      row[field] = time.at(Math.max(0, Number(next.toFixed(12))))
    }
    mark(name, row)
    names.add(name)
    moved++
  })
  if (!moved) throw new Error('No matching starts in range')
  return { moved, linked }
}

function apply(data, op, mark) {
  if (!Array.isArray(op)) throw new Error('Expected [track,index,patch] or [track,index,deleteCount,...rows]')
  const [name, start, edit, ...items] = op
  const rows = track(data, name, edit === 0)
  if (!index(start) || start > rows.length) throw new Error(name + ': invalid index')
  if (object(edit) && !items.length && start < rows.length) {
    const next = { ...rows[start], ...edit }
    for (const k of Object.keys(edit)) if (edit[k] === null) delete next[k]
    mark(name, rows[start])
    mark(name, next)
    rows[start] = next
  } else if (index(edit) && start + edit <= rows.length && items.every(object)) {
    for (const row of rows.splice(start, edit, ...items)) mark(name, row)
    for (const row of items) mark(name, row)
  } else throw new Error(name + ': invalid edit or range')
  return name
}

export function editScene(source, ops) {
  const data = structuredClone(source)
  if (!Array.isArray(ops) || !ops.length) throw new Error('Expected nonempty ops')
  const changed = new Set()
  const names = new Set(), shifts = [], times = new Set()
  const speed = clock(data.speed)
  function mark(name, row) {
    const endpoints = name === 'acts' ? [row.from, row.to] : [row.at]
    for (const value of endpoints) {
      if (!Number.isFinite(value)) continue
      const t = name === 'shots' ? value : speed.back(value)
      if (t >= 0) times.add(Number(t.toFixed(9)))
    }
  }
  for (const [i, op] of structuredClone(ops).entries()) {
    try {
      if (object(op) && ['id', 'add', 'remove'].some(k => Object.hasOwn(op, k))) {
        changed.add(editElement(data, op))
      } else if (object(op) && Object.hasOwn(op, 'layout')) {
        const g = data.layouts?.find(group => group.id === op.layout)
        if (!g || typeof op.layout !== 'string' || !object(op.set) || Object.keys(op).some(k => k !== 'layout' && k !== 'set')) throw new Error('Expected {layout,set}')
        for (const id of g.ids) changed.add(id)
        for (const [key, value] of Object.entries(op.set)) {
          if (!['ids', 'weights', 'axis', 'gap', 'x', 'y', 'w', 'h', 'safe', 'avoid', 'avoidBand', 'align'].includes(key)) throw new Error('Unknown layout field ' + key)
          if (value === null) delete g[key]
          else g[key] = value
        }
        for (const id of g.ids) changed.add(id)
        if (g.weights) for (const key of gridKeys(g, data.bpm)) times.add(key.at)
      } else if (object(op)) shifts.push(shift(data, op, names, mark, changed))
      else names.add(apply(data, op, mark))
    } catch (e) { throw new Error('ops[' + i + ']: ' + e.message) }
  }
  for (const name of names) validate(name, track(data, name))
  const result = {}
  if (changed.size) {
    const intervals = []
    const before = elements(source), after = elements(data)
    // Insertion/removal changes implicit stagger times, even for elements
    // with no explicit dependency on the edited ID.
    const previous = new Map(before.map(r => [r.e.id, r.from]))
    for (const { e, from } of after) if (previous.get(e.id) !== from) changed.add(e.id)
    const dependents = new Map()
    function link(id, target) {
      if (id === undefined) return
      if (!dependents.has(id)) dependents.set(id, new Set())
      dependents.get(id).add(target)
    }
    for (const scene of [source, data]) {
      for (const g of scene.layouts ?? []) {
        // One shared hub avoids a quadratic graph for large layout groups.
        for (const id of [...g.ids, ...(g.avoid ?? [])]) link(id, g.ids[0])
        for (const id of g.ids) link(g.ids[0], id)
      }
    }
    for (const { e, obstacles } of [...before, ...after]) {
      for (const id of [e.follow, e.after, ...obstacles]) link(id, e.id)
    }
    // Set iteration also visits IDs added by earlier iterations.
    for (const id of changed) for (const target of dependents.get(id) ?? []) changed.add(target)
    for (const rows of [before, after]) {
      for (const { e, from, to } of rows) {
        if (!changed.has(e.id)) continue
        intervals.push([from, to])
        times.add(from)
        if (e.effect) times.add(Math.min(to, from + (e.duration ?? 1)))
        if (e.enter) times.add(from + e.enter.duration)
        if (e.exit) times.add(to - e.exit.duration)
        for (const k of e.keys ?? []) if (from + k.at <= to) times.add(from + k.at)
        if (Number.isFinite(to)) times.add(to)
      }
    }
    result.affected = [...changed]
    if (!names.size) {
      const ranges = []
      for (const [from, to] of intervals.sort((a, b) => a[0] - b[0])) {
        const last = ranges.at(-1)
        if (last && from <= last[1]) last[1] = Math.max(last[1], to)
        else ranges.push([from, to])
      }
      result.ranges = ranges.map(([a, b]) => [a, Number.isFinite(b) ? b : null])
    }
  }
  const sorted = [...new Set([...times].map(t => Number(t.toFixed(9))))].sort((a, b) => a - b)
  if (sorted.length > 12) {
    result.seconds = Array.from({ length: 12 }, (_, i) => sorted[Math.round(i * (sorted.length - 1) / 11)])
    result.totalSecondsMarked = sorted.length
  } else result.seconds = sorted
  if (shifts.length) result.shifts = shifts
  return { data, summary: { ...result, lengths: Object.fromEntries([...names].map(n => [n, track(data, n).length])) } }
}

function selection(list, name) {
  if (list === undefined) return null
  if (!Array.isArray(list) || !list.length || !list.every(v => typeof v === 'string' && v.trim())) {
    throw new Error('Expected a nonempty list of ' + name)
  }
  return new Set(list)
}

export function inspectScene(data, { select, start = 0, count = 8, range, ids, fields } = {}) {
  const wanted = selection(ids, 'IDs'), columns = selection(fields, 'fields')
  if (wanted || columns) select ??= 'elements'
  if (select !== undefined && typeof select !== 'string') throw new Error('Expected track name')
  if (!index(start) || !index(count)) throw new Error('Invalid slice')
  const layouts = select === 'layouts' || select?.startsWith('layouts/')
  const items = select === 'elements' || select?.startsWith('elements/') || (select === undefined && range && data.elements && !tracks(data).length)
  if (layouts || items) {
    const group = layouts ? 'layouts' : 'elements'
    if (range !== undefined) {
      if (layouts) throw new Error('Layouts are defined for the whole scene')
      validateRange(range)
    }
    if (select && select !== group && wanted) throw new Error('Choose ids or one named track')
    const id = select?.slice(group.length + 1)
    let rows = data.layouts ?? []
    if (items) {
      const all = elements(data)
      if (wanted) {
        const known = new Set(all.map(r => r.e.id))
        for (const key of wanted) if (!known.has(key)) throw new Error('Unknown element: ' + key)
      }
      rows = all.filter(({ from, to }) => !range || (from < range[1] && to > range[0])).sort((a, b) => a.i - b.i).map(r => r.e)
    } else if (wanted) {
      const known = new Set(rows.map(r => r.id))
      for (const key of wanted) if (!known.has(key)) throw new Error('Unknown layout: ' + key)
    }
    rows = rows.filter(row => (!id || row.id === id) && (!wanted || wanted.has(row.id)))
    const project = row => {
      if (!columns) return row
      return Object.fromEntries(Object.entries(row).filter(([k]) => k === 'id' || columns.has(k)))
    }
    return { length: rows.length, start, rows: rows.slice(start, start + count).map(project) }
  }
  if (wanted || columns) throw new Error('Use ids and fields on elements or layouts')
  if (range !== undefined) {
    const rows = []
    let length = 0
    const linked = windowRows(data, select === undefined ? tracks(data) : [select], range, (name, i, row, time, at) => {
      if (length++ >= start && rows.length < count) rows.push([name, i, Number(time.back(at).toFixed(12)), row])
    })
    return { length, start, linked, rows }
  }
  if (select !== undefined) {
    const rows = track(data, select)
    if (start > rows.length) throw new Error('Invalid slice')
    return { length: rows.length, start, rows: rows.slice(start, start + count) }
  }
  const lengths = Object.fromEntries(tracks(data).map(n => [n, track(data, n).length]))
  if (data.layouts) lengths.layouts = data.layouts.length
  if (data.elements) lengths.elements = elements(data).length
  return { lengths }
}
