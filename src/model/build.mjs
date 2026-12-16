// Public entry point for compiling .model scripts into binary .glb + spatial lint + PNG preview.
// Shared by code2film's CLI (src/cli/model.mjs) and EvolveCut's engine (engine/evolvecut/project/model3d.mjs).

import { writeGlb } from './glb.mjs'
import { SPEC, buildModel } from './lang.mjs'
import { formatReport, lintModel } from './lint.mjs'
import { renderPreview } from './preview.mjs'

export { SPEC }

/** Compile .model source text into { glb, png, lint, text }. */
export async function compileModel(source, { baseDir = null, rootDir = null, outLabel = 'model.glb', preview = false } = {}) {
  const built = await buildModel(source, { baseDir, rootDir })
  const lint = lintModel(built)
  const glb = writeGlb(built)
  const png = preview ? renderPreview(built) : null
  return {
    glb,
    png,
    lint,
    text: formatReport(lint, outLabel, glb.length)
  }
}
