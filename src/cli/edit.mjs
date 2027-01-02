// Read slices and apply ordered batches to the same sidecar as preview.
import { clock } from '../browser/shared/clock.js'
import fs from 'node:fs'
import path from 'node:path'
import { openScene } from './browser.mjs'
import { serve } from './serve.mjs'
import { read, save } from './data.mjs'

const object = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const index = n => Number.isSafeInteger(n) && n >= 0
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
function validateRange(range) {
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

function shift(data, op, names, mark) {
  if (!Number.isFinite(op.shift) || !op.shift || Object.keys(op).some(k => !['shift', 'range', 'tracks'].includes(k))) {
    throw new Error('Expected {shift,range,tracks?}')
  }
  let moved = 0
  const linked = windowRows(data, op.tracks ?? tracks(data), op.range, (name, i, row, time) => {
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
  if (!moved) throw new Error('No numeric starts in range')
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

// Only explicit --resolved queries run scene code. Return raw editable rows
// beside their clip-time intervals so anchors and inferred ends stay intact.
async function resolvedActs(file, target, rev, data, start, count, range, browser) {
  if (range) validateRange(range)
  const rows = track(data, 'acts')
  const server = await serve(file)
  let scene
  try {
    scene = await openScene(server.url, { browser })
    const times = await scene.evaluate('SF.frame(0), SF.settled().then(() => SF.acts()?.map(a => [a.from,a.to]))')
    const errors = await scene.errors()
    if (errors.length) throw new Error(JSON.stringify(errors[0]))
    if (read(target).rev !== rev) throw new Error('Scene changed. Read again.')
    if (!times || times.length !== rows.length) throw new Error('Expected a cast using the scene acts')
    const matches = []
    for (const [i, [from, to]] of times.entries()) {
      if (!Number.isFinite(from)) throw new Error('Unresolved start at acts[' + i + ']')
      const a = Number(from.toFixed(9)), b = to === null ? null : Number(to.toFixed(9))
      if (!range || (a < range[1] && (b === null || b > range[0]))) matches.push([i, a, b, rows[i]])
    }
    return { rev, length: matches.length, start, intervals: matches.slice(start, start + count) }
  } finally {
    scene?.close()
    server.close()
  }
}

export async function sceneData(file, { select, start, count, range, edit, dry, resolved, browser }) {
  if (path.extname(file) !== '.html' || !fs.statSync(file).isFile()) throw new Error('Expected scene.html')
  const target = file.slice(0, -5) + '.json'
  const { data, rev } = read(target)
  if (edit) {
    const request = JSON.parse(fs.readFileSync(0, 'utf8'))
    if (request?.rev !== rev) throw new Error('Scene changed. Read again before editing.')
    if (!Array.isArray(request.ops) || !request.ops.length) throw new Error('Expected nonempty ops')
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
    for (const [i, op] of request.ops.entries()) {
      try {
        if (object(op)) shifts.push(shift(data, op, names, mark))
        else names.add(apply(data, op, mark))
      } catch (e) { throw new Error('ops[' + i + ']: ' + e.message) }
    }
    for (const name of names) validate(name, track(data, name))
    const result = dry ? { rev, dry: true } : { rev: save(target, data, rev) }
    const sorted = [...times].sort((a, b) => a - b)
    if (sorted.length > 12) {
      result.seconds = Array.from({ length: 12 }, (_, i) => sorted[Math.round(i * (sorted.length - 1) / 11)])
      result.totalSecondsMarked = sorted.length
    } else result.seconds = sorted
    if (shifts.length) result.shifts = shifts
    return { ...result, lengths: Object.fromEntries([...names].map(n => [n, track(data, n).length])) }
  }
  if (!index(start) || !index(count)) throw new Error('Invalid slice')
  if (resolved) {
    if (select && select !== 'acts') throw new Error('--resolved only supports acts')
    return resolvedActs(file, target, rev, data, start, count, range, browser)
  }
  if (range !== undefined) {
    const rows = []
    let length = 0
    const linked = windowRows(data, select === undefined ? tracks(data) : [select], range, (name, i, row, time, at) => {
      if (length++ >= start && rows.length < count) rows.push([name, i, Number(time.back(at).toFixed(12)), row])
    })
    return { rev, length, start, linked, rows }
  }
  if (select !== undefined) {
    const rows = track(data, select)
    if (start > rows.length) throw new Error('Invalid slice')
    return { rev, length: rows.length, start, rows: rows.slice(start, start + count) }
  }
  return { rev, lengths: Object.fromEntries(tracks(data).map(n => [n, track(data, n).length])) }
}
