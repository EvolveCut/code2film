#!/usr/bin/env node
// code2film <command> <scene.html>
import fs from 'node:fs'
import { sceneData } from '../src/cli/edit.mjs'
import { preview } from '../src/cli/preview.mjs'
import { render } from '../src/cli/render.mjs'
import { check } from '../src/cli/check.mjs'
import { action, search } from '../src/cli/actions.mjs'
import { model, modelSpec } from '../src/cli/model.mjs'

const [command, ...rest] = process.argv.slice(2)
const flags = new Set(rest.filter(a => a.startsWith('--') && !a.includes('=')))
const option = name => rest.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const o = rest.indexOf('-o')
const out = o >= 0 ? rest[o + 1] : option('out')
const file = rest.find((a, i) => (!a.startsWith('-') || a === '-') && i !== o + 1 - (o < 0 ? rest.length : 0))
// Where the action packs are, for scenes that name actions and for `actions`
if (option('packs')) process.env.CODE2FILM_PACKS = option('packs')

const usage = `code2film preview <scene.html> [--port=4400] [--no-open]
    the scene in a browser: play it, step through it, pick its objects
code2film inspect <scene.html> [--track=shots|acts|objects/<id>] [--range=2,4] [--start=0 --count=8]
    --track=layouts or layouts/<id> returns layout groups
    --ids=title,label --fields=text,color returns only selected fields plus IDs
    --track=elements or elements/<id> returns elements overlapping the range
    --resolved runs the scene for overlapping acts [index,from,to,row] in clip seconds
    revision and lengths or slice. Range selects starts in clip seconds [from,to)
    and returns [track,index,clipSecond,row]. linked counts nonnumeric starts skipped.
code2film edit <scene.html> [--dry-run]
    stdin {"rev":"...","ops":[["shots",2,{"fov":35}],["acts",1,0,{"from":2,"look":"hero"}]]}
    {"add":{"id":"unit","text":"km"},"before":"title"} inserts, {"remove":"unit"} removes
    {"layout":"pair","set":{"weights":[2,1]}} edits a named grid
    {"id":"title","set":{"text":"Hello","color":"#fff"}} patches one element
    [track,index,patch] (null removes field) or [track,index,deleteCount,...rows]
    {"shift":0.5,"range":[2,4],"tracks":["shots","acts"]} moves starts and numeric
    ends by clip seconds. Omit tracks for all or pass ids for elements only. Relative anchors stay linked.
code2film render <scene.html> -o <file.mp4> [--crf=16]
    the scene as a video file (H.264)
code2film check <scene.html> [--frames=12,48] [--seconds=2,4.5] [--json]
    --changed reads edit JSON from stdin and checks only affected element frames
    include film.marks (seconds), listed zero-based frames and immediate neighbours
    is it a function of its time: no errors, the same frame the same picture
    in any order, a first frame with a picture, how long a frame takes
code2film model <file.model | -> -o <file.glb> [--preview=<file.png>] [--json]
    build a watertight .glb prop or architectural blockout from a .model script
code2film model spec
    print the .model language reference
code2film actions search <words…> [--loop] [--most=20] [--json]
    recorded actions whose words fit (English or Chinese), by name
    (<pack id>:<clip id>), for a scene's data and mocap.js action()
code2film actions show <pack id>:<clip id>
    one action: its words, its length, its motion file and part

--packs=<folder> or CODE2FILM_PACKS: the action packs (a checkout of
evolvecut-packs), for actions and for scenes that name actions

render and check use a Chrome, Chromium or Edge already on the machine
(--browser=<path> or CODE2FILM_BROWSER); render uses ffmpeg (--ffmpeg=<path>
or CODE2FILM_FFMPEG).`

try {
  if ((command === 'inspect' || command === 'edit') && file) {
    const allowed = command === 'edit' ? /^--dry-run$/ : /^--(resolved|(track|start|count|range|browser|ids|fields)=.+)$/
    if (rest.some(a => a !== file && !allowed.test(a))) throw new Error('Unexpected scene data option')
    console.log(JSON.stringify(await sceneData(file, {
      resolved: flags.has('--resolved'), browser: option('browser'),
      ids: option('ids')?.split(','), fields: option('fields')?.split(','),
      select: option('track'), range: option('range')?.split(',').map(v => v.trim() ? Number(v) : NaN),
      start: Number(option('start') ?? 0), count: Number(option('count') ?? 8),
      edit: command === 'edit', dry: flags.has('--dry-run')
    })))
  } else if (command === 'preview' && file) {
    await preview(file, { port: Number(option('port') ?? 4400), open: !flags.has('--no-open') })
  } else if (command === 'render' && file) {
    const tty = process.stderr.isTTY
    const r = await render(file, {
      out, browser: option('browser'), ffmpeg: option('ffmpeg'), crf: Number(option('crf') ?? 16),
      say: line => (tty ? process.stderr.write(`\r${line}   `) : null)
    })
    if (tty) process.stderr.write('\r')
    console.log(`${r.out}\n${r.film.width}×${r.film.height}, ${r.film.fps} fps, ${r.film.frames} frames in ${r.seconds.toFixed(1)} s (${r.perFrame} ms a frame)`)
  } else if (command === 'actions' && rest[0] === 'search' && rest.length > 1) {
    const words = rest.slice(1).filter(a => !a.startsWith('--')).join(' ')
    const found = search(words, { loop: flags.has('--loop'), most: Number(option('most') ?? 20) })
    if (flags.has('--json')) console.log(JSON.stringify(found, null, 2))
    else if (!found.length) console.log('none fits')
    else for (const a of found) console.log(`${a.ref}  ${a.seconds} s${a.loop ? ', loops' : ''}\n    ${a.words.en}\n    ${a.words['zh-CN'] ?? ''}`)
  } else if (command === 'actions' && rest[0] === 'show' && rest[1]) {
    const a = action(rest[1])
    console.log(JSON.stringify({ ...a, dir: undefined }, null, 2))
  } else if (command === 'check' && file) {
    const frames = option('frames')?.split(',') ?? []
    if (flags.has('--frames') || frames.some(f => !/^\d+$/.test(f))) throw new Error('expected --frames=12,48 (zero-based)')
    const seconds = option('seconds')?.split(',') ?? []
    if (flags.has('--seconds') || seconds.some(t => !t.trim() || !Number.isFinite(Number(t)))) throw new Error('expected --seconds=2,4.5')
    const change = flags.has('--changed') ? JSON.parse(fs.readFileSync(0, 'utf8')) : undefined
    const r = await check(file, { change, seconds: seconds.map(Number), browser: option('browser'), frames: frames.map(Number) })
    if (flags.has('--json')) console.log(JSON.stringify(r, null, 2))
    else {
      console.log(verdict(r))
      for (const p of r.problems) console.log(`  ${p.level} (${p.check}): ${p.message}`)
      const label = change ? r.frames.length + ' affected frames' : 'frames ' + r.frames.join(', ')
      console.log(`  ${label} each drawn three times; ${r.time.median} ms a frame (slowest ${r.time.slowest})`)
      console.log(`  ${r.objects} named object${r.objects === 1 ? '' : 's'} at the top; drawn with ${r.drawnWith ?? 'no stage'}`)
    }
    process.exitCode = r.ok ? 0 : 1
  } else if (command === 'model' && rest[0] === 'spec') {
    console.log(modelSpec)
  } else if (command === 'model' && file) {
    const r = await model(file, { out, preview: option('preview') })
    if (flags.has('--json')) console.log(JSON.stringify({ ...r, text: undefined }, null, 2))
    else console.log(r.text)
  } else {
    console.log(usage)
    process.exitCode = command ? 1 : 0
  }
} catch (e) {
  console.error(`code2film: ${e.message}`)
  process.exitCode = 1
}

// What check found, in two or three words
function verdict(r) {
  if (!r.ok) return 'not ok'
  return r.problems.length ? 'ok, with warnings' : 'ok'
}
