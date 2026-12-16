// Recorded actions from action packs (EvolveCut's packs format, kind "action":
// docs/evolvecut/TECH.md §12.1 动作), in a folder on this machine: a checkout of
// evolvecut-packs, or any folder of <publisher>/actions/<name>/pack.json with its
// motion/ beside it. Given by --packs=<folder> or CODE2FILM_PACKS; several
// folders joined by the path delimiter (: on macOS).
//
// An action is named <pack id>:<clip id> (evolvecut/kaykit-everyday:waving). A
// scene names it in its data and the browser side asks the server for it
// (serve.mjs /__action/…; mocap.js action()). search() is what a person or an
// AI looks one up by: its words in English and Chinese (src/actions/search.mjs,
// which EvolveCut's engine searches with too).

import fs from 'node:fs'
import path from 'node:path'
import { searchActions } from '../actions/search.mjs'

const ROOT = () => process.env.CODE2FILM_PACKS
const packsOf = new Map()

// Every action pack under the folders: [{ id, dir, pack }]
export function actionPacks(root = ROOT()) {
  if (!root) throw new Error('where the action packs are: --packs=<folder> or CODE2FILM_PACKS (a checkout of evolvecut-packs)')
  if (packsOf.has(root)) return packsOf.get(root)
  const found = []
  for (const at of root.split(path.delimiter).map(r => path.resolve(r))) {
    if (!fs.existsSync(at)) throw new Error(`no such folder of packs: ${at}`)
    for (const publisher of fs.readdirSync(at, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.'))) {
      const kind = path.join(at, publisher.name, 'actions')
      if (!fs.existsSync(kind)) continue
      for (const name of fs.readdirSync(kind).sort()) {
        const file = path.join(kind, name, 'pack.json')
        if (!fs.existsSync(file)) continue
        const pack = JSON.parse(fs.readFileSync(file, 'utf8'))
        // The first folder that has a pack is where it comes from
        if (pack.kind === 'action' && !found.some(f => f.id === pack.id)) found.push({ id: pack.id, dir: path.dirname(file), pack })
      }
    }
  }
  if (!found.length) throw new Error(`no action packs in ${root} (looked for <publisher>/actions/<name>/pack.json)`)
  packsOf.set(root, found)
  return found
}

// An action by its name: { ref, pack, dir, file (its motion file), clip (a glTF animation's
// name), from, to, seconds, loop, words }
export function action(ref, root) {
  const [id, clipId] = String(ref).split(':')
  const p = actionPacks(root).find(p => p.id === id)
  if (!p) throw new Error(`no action pack ${id} (code2film actions search …)`)
  const c = p.pack.action.clips.find(c => c.id === clipId)
  if (!c) throw new Error(`${id} has no action ${clipId}`)
  const file = path.join(p.dir, 'motion', p.pack.action.format === 'gltf' ? p.pack.action.file : c.file)
  if (!fs.existsSync(file)) throw new Error(`${ref}: its motion is not there (${file}): the pack's motion/ comes with its release asset`)
  return {
    ref: `${id}:${c.id}`, pack: id, dir: p.dir, file,
    clip: p.pack.action.format === 'gltf' ? c.name : undefined,
    from: c.from, to: c.to, seconds: c.seconds, loop: c.loop, words: c.words, licence: p.pack.licence
  }
}

// Actions whose words fit the query best, of the packs here: [{ ref, seconds, loop, words, score }]
export const search = (query, { root, loop = false, most = 20 } = {}) => searchActions(actionPacks(root).map(p => p.pack), query, { loop, most })
