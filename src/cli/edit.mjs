// Read slices and apply ordered batches to the same sidecar as preview.
import fs from 'node:fs'
import path from 'node:path'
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

function apply(data, op) {
  if (!Array.isArray(op)) throw new Error('Expected [track,index,patch] or [track,index,deleteCount,...rows]')
  const [name, start, edit, ...items] = op
  const rows = track(data, name, edit === 0)
  if (!index(start) || start > rows.length) throw new Error(name + ': invalid index')
  if (object(edit) && !items.length && start < rows.length) {
    const next = { ...rows[start], ...edit }
    for (const k of Object.keys(edit)) if (edit[k] === null) delete next[k]
    rows[start] = next
  } else if (index(edit) && start + edit <= rows.length && items.every(object)) {
    rows.splice(start, edit, ...items)
  } else throw new Error(name + ': invalid edit or range')
  return name
}

export function sceneData(file, { select, start, count, edit, dry }) {
  if (path.extname(file) !== '.html' || !fs.statSync(file).isFile()) throw new Error('Expected scene.html')
  const target = file.slice(0, -5) + '.json'
  const { data, rev } = read(target)
  if (edit) {
    const request = JSON.parse(fs.readFileSync(0, 'utf8'))
    if (request?.rev !== rev) throw new Error('Scene changed. Read again before editing.')
    if (!Array.isArray(request.ops) || !request.ops.length) throw new Error('Expected nonempty ops')
    const names = new Set()
    for (const [i, op] of request.ops.entries()) {
      try { names.add(apply(data, op)) } catch (e) { throw new Error('ops[' + i + ']: ' + e.message) }
    }
    for (const name of names) validate(name, track(data, name))
    const result = dry ? { rev, dry: true } : { rev: save(target, data, rev) }
    return { ...result, lengths: Object.fromEntries([...names].map(n => [n, track(data, n).length])) }
  }
  if (select !== undefined) {
    const rows = track(data, select)
    if (!index(start) || !index(count) || start > rows.length) throw new Error('Invalid slice')
    return { rev, length: rows.length, start, rows: rows.slice(start, start + count) }
  }
  const names = ['shots', 'acts'].filter(n => n in data)
  for (const id of Object.keys(data.objects ?? {})) names.push('objects/' + id)
  return { rev, lengths: Object.fromEntries(names.map(n => [n, track(data, n).length])) }
}
