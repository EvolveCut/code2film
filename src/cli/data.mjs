import fs from 'node:fs'
import { createHash } from 'node:crypto'

export function revision(text) {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

export function read(file) {
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '{}'
  const data = JSON.parse(text)
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected a scene data object')
  return { data, rev: revision(text) }
}

export function save(file, data, expected) {
  const text = written(data)
  if (!expected || read(file).rev !== expected) throw new Error('Scene changed. Read again before editing.')
  const temp = file + '.edit.tmp'
  const fd = fs.openSync(temp, 'wx')
  try {
    try { fs.writeFileSync(fd, text) } finally { fs.closeSync(fd) }
    if (read(file).rev !== expected) throw new Error('Scene changed. Read again before editing.')
    fs.renameSync(temp, file)
  } catch (error) {
    fs.unlinkSync(temp)
    throw error
  }
  return revision(text)
}

// The data as its file's text: one line for each thing in a list (a key of
// the shots, an act), so a person or an AI changes one line
function written(data) {
  const line = v => JSON.stringify(v).replace(/"(?:\\.|[^"\\])*"|[,:]/g, token => token.length === 1 ? token + ' ' : token).replace(/^\{(.+)\}$/, '{ $1 }')
  const parts = Object.entries(data).map(([k, v]) =>
    Array.isArray(v) && v.length ? `  ${JSON.stringify(k)}: [\n${v.map(item => `    ${line(item)}`).join(',\n')}\n  ]` : `  ${JSON.stringify(k)}: ${line(v)}`)
  return `{\n${parts.join(',\n')}\n}\n`
}
