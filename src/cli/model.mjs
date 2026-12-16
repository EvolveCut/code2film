// CLI handler for `code2film model <file.model | -> -o <file.glb> [--preview=<file.png>] [--json]`
// and `code2film model spec`.

import fs from 'node:fs'
import path from 'node:path'
import { SPEC, compileModel } from '../model/build.mjs'

export { SPEC as modelSpec }

function writeAtomic(filePath, buf) {
  const abs = path.resolve(filePath)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  const tmp = `${abs}.${process.pid}.tmp`
  fs.writeFileSync(tmp, buf)
  fs.renameSync(tmp, abs)
  return abs
}

export async function model(input, { out, preview = null } = {}) {
  if (!out) throw new Error('model needs -o <file.glb>')
  const isStdin = input === '-'
  const absInput = isStdin ? null : path.resolve(input)
  const source = isStdin ? fs.readFileSync(0, 'utf8') : fs.readFileSync(absInput, 'utf8')
  const baseDir = absInput ? path.dirname(absInput) : process.cwd()

  const compiled = await compileModel(source, {
    baseDir,
    rootDir: baseDir,
    outLabel: out,
    preview: !!preview
  })
  const outAbs = writeAtomic(out, compiled.glb)
  const previewAbs = compiled.png && preview ? writeAtomic(preview, compiled.png) : null

  return {
    out: outAbs,
    preview: previewAbs,
    bytes: compiled.glb.length,
    ...compiled.lint,
    text: compiled.text
  }
}
