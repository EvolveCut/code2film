// Read slices and apply ordered batches to the same sidecar as preview.
import { editScene, inspectScene, index, validateRange } from '../scene/edit.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { openScene } from './browser.mjs'
import { serve } from './serve.mjs'
import { read, save } from './data.mjs'

// Only explicit --resolved queries run scene code. Return raw editable rows
// beside their clip-time intervals so anchors and inferred ends stay intact.
async function resolvedActs(file, target, rev, data, start, count, range, browser) {
  if (range) validateRange(range)
  const rows = data.acts
  if (!Array.isArray(rows)) throw new Error('Missing acts track')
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

export async function sceneData(file, { select, start, count, range, edit, dry, resolved, browser, ids, fields }) {
  if (path.extname(file) !== '.html' || !fs.statSync(file).isFile()) throw new Error('Expected scene.html')
  const target = file.slice(0, -5) + '.json'
  const { data, rev } = read(target)
  if (edit) {
    const request = JSON.parse(fs.readFileSync(0, 'utf8'))
    if (request?.rev !== rev) throw new Error('Scene changed. Read again before editing.')
    const next = editScene(data, request.ops)
    const result = dry ? { rev, dry: true } : { rev: save(target, next.data, rev) }
    return { ...result, ...next.summary }
  }
  if (resolved) {
    if (!index(start) || !index(count)) throw new Error('Invalid slice')
    if (ids || fields) throw new Error('Element queries do not resolve actions')
    if (select && select !== 'acts') throw new Error('--resolved only supports acts')
    return resolvedActs(file, target, rev, data, start, count, range, browser)
  }
  return { rev, ...inspectScene(data, { select, start, count, range, ids, fields }) }
}
