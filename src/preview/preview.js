// The preview page: the scene in a frame of its own, a transport under it,
// a camera of the viewer's own and the scene's named objects beside it. It only drives window.SF of the scene's
// frame (src/browser/runtime.js); everything shown is also said in words.

const $ = id => document.getElementById(id)
const frameEl = $('scene'), fit = $('fit'), viewer = $('viewer')
const status = (text, bad = false) => { $('status').textContent = text; $('status').classList.toggle('bad', bad) }

let SF = null
let film = null
let at = 0          // the frame shown
let chosen = null   // the chosen object's id
let playing = null  // { from: the page's time at frame 0 of this run }

const info = await (await fetch('/__scene')).json()
$('name').textContent = info.name
document.title = `${info.name} · code2film`

// --- The scene's frame ---------------------------------------------------------

function layout() {
  if (!film) return
  const room = viewer.getBoundingClientRect()
  const k = Math.min((room.width - 32) / film.width, (room.height - 32) / film.height)
  Object.assign(fit.style, { width: `${film.width * k}px`, height: `${film.height * k}px` })
  Object.assign(frameEl.style, { width: `${film.width}px`, height: `${film.height}px`, transform: `scale(${k})` })
}
new ResizeObserver(layout).observe(viewer)

async function open(note) {
  status('Loading the scene…')
  // The viewer's camera is the page's: kept across the reload, put back after it
  kept = SF?.state() ?? kept
  SF = null
  const loaded = new Promise(done => frameEl.addEventListener('load', done, { once: true }))
  frameEl.src = `/__frame?${Date.now()}`
  await loaded
  const sf = frameEl.contentWindow.SF
  if (!sf) return status('The scene did not start: see the browser console', true)
  await sf.ready
  SF = sf
  film = SF.film
  $('film').textContent = `${film.width}×${film.height} · ${film.fps} fps · ${film.seconds} s · ${film.frames} frames`
  $('time').max = film.frames - 1
  layout()
  at = Math.min(at, film.frames - 1)
  await readData()
  // The view held before the scene's file changed is held still
  if (kept) SF.restore(kept)
  show(at)
  listObjects()
  choose(chosen && SF.describe(chosen) ? chosen : null)
  report(note ?? 'Ready')
}

function report(ok) {
  const errors = SF?.errors ?? []
  if (!errors.length) return status(ok)
  const more = errors.length > 1 ? ` (and ${errors.length - 1} more)` : ''
  status(`Error: ${errors[0]}${more}`, true)
}

// --- Time ------------------------------------------------------------------------

function show(f) {
  at = f
  SF?.frame(f)
  $('time').value = f
  $('clock').textContent = film ? `frame ${f} of ${film.frames - 1} · ${(f / film.fps).toFixed(2)} s` : ''
  if (chosen) facts()
  markKey()
}
const step = n => { stop(); show(Math.max(0, Math.min(film.frames - 1, at + n))) }

function tick(now) {
  if (!playing) return
  const f = Math.floor(((now - playing.from) / 1000) * film.fps)
  if (f >= film.frames) { playing.from = now; show(0) } else if (f !== at) show(f)
  requestAnimationFrame(tick)
}
function play() {
  if (!SF) return
  playing = { from: performance.now() - (at / film.fps) * 1000 }
  $('play').textContent = 'Pause'
  $('play').setAttribute('aria-pressed', 'true')
  requestAnimationFrame(tick)
}
function stop() {
  playing = null
  $('play').textContent = 'Play'
  $('play').setAttribute('aria-pressed', 'false')
}
$('play').onclick = () => (playing ? stop() : play())
$('back').onclick = () => step(-1)
$('forward').onclick = () => step(1)
$('time').oninput = e => { stop(); show(Number(e.target.value)) }

// --- Objects ---------------------------------------------------------------------

function listObjects() {
  const tree = SF.objects()
  const build = items => {
    const ul = document.createElement('ul')
    ul.setAttribute('role', 'group')
    for (const o of items) {
      const li = document.createElement('li')
      li.setAttribute('role', 'none')
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'object'
      b.dataset.id = o.id
      b.setAttribute('role', 'treeitem')
      b.setAttribute('aria-selected', 'false')
      const name = document.createElement('span'); name.textContent = o.name
      const kind = document.createElement('span'); kind.className = 'kind'; kind.textContent = o.visible ? o.kind : `${o.kind}, hidden`
      b.append(name, kind)
      b.onclick = () => choose(o.id)
      li.append(b)
      if (o.children.length) li.append(build(o.children))
      ul.append(li)
    }
    return ul
  }
  $('objects').replaceChildren(...build(tree).children)
  $('hint').textContent = tree.length ? 'Click an object in the scene, or its name here.' : 'This scene has no named objects: give an object a name to choose it.'
}

function facts() {
  const d = SF.describe(chosen)
  if (!d) return
  const rows = [['Name', d.id], ['Kind', d.visible ? d.kind : `${d.kind}, hidden`], ['Position', d.position.join(', ')], ['Size', d.size.join(' × ')]]
  $('facts').replaceChildren(...rows.flatMap(([k, v]) => {
    const dt = document.createElement('dt'); dt.textContent = k
    const dd = document.createElement('dd'); dd.textContent = v
    return [dt, dd]
  }))
}

function choose(id) {
  chosen = id
  SF?.select(id)
  for (const b of document.querySelectorAll('.object')) b.setAttribute('aria-selected', String(b.dataset.id === id))
  $('chosen').hidden = !id
  $('follow').disabled = !id
  if (!id && SF?.viewing().following) { SF.follow(false); looked() }
  if (id) { facts(); document.querySelector(`.object[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' }) }
}
$('clear').onclick = () => choose(null)

// --- The camera ------------------------------------------------------------------
// The viewer's own view of the scene, worked out in the scene's page
// (src/browser/viewer.js): free, follow, held moves, drags and the wheel are
// sent to it as commands. It is never part of the film.

const held = new Set()   // what is held down now: keys and buttons, by what they do
let driven = 0           // the page's time the held ones last moved the view, 0: not running
let kept = null          // the view across a reload of the scene (SF.state)

// The viewer's camera is the scene page's (viewer.js): this page only sends it commands
const sayCamera = () => {
  const v = SF?.viewing() ?? { free: false, following: null }
  $('camera').textContent = cameraWords(v)
  $('free').setAttribute('aria-pressed', String(v.free))
  $('follow').setAttribute('aria-pressed', String(!!v.following))
}
// Which camera draws the picture, in words
function cameraWords(v) {
  if (!v.free) return 'The scene\'s camera'
  if (v.following) return `Free camera, following ${v.following}`
  return 'Free camera'
}
// After a command to the camera: say it, and the chosen object's place
const looked = () => { sayCamera(); if (chosen) facts() }
const release = () => { SF.release(); looked() }

function drive(now) {
  if (!held.size || !SF) { driven = 0; return }
  const dt = Math.min(0.1, (now - driven) / 1000)
  driven = now
  for (const what of held) SF.move(what, dt, chosen)
  looked()
  requestAnimationFrame(drive)
}
const hold = what => { held.add(what); if (!driven) { driven = performance.now(); requestAnimationFrame(drive) } }
const let_go = what => held.delete(what)

for (const b of document.querySelectorAll('[data-hold]')) {
  const what = b.dataset.hold
  b.addEventListener('pointerdown', e => { b.setPointerCapture(e.pointerId); hold(what) })
  for (const end of ['pointerup', 'pointercancel', 'blur']) b.addEventListener(end, () => let_go(what))
  // Enter or Space on the button: one step
  b.addEventListener('click', e => { if (e.detail === 0 && SF) { SF.move(what, 0.12, chosen); looked() } })
}
$('free').onclick = () => { if (SF.viewing().free) release(); else { SF.free(chosen); looked() } }
$('follow').onclick = () => { SF.follow(!SF.viewing().following, chosen); looked() }
// On the picture: a click chooses what is under it, a drag turns the view (Shift or the right button: slides it)
const touch = $('touch')
let drag = null
touch.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, moved: false }; touch.setPointerCapture(e.pointerId) })
touch.addEventListener('pointermove', e => {
  if (!drag || !SF) return
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y
  if (!drag.moved && Math.hypot(dx, dy) < 4) return
  drag = { x: e.clientX, y: e.clientY, moved: true }
  touch.classList.add('held')
  const h = touch.clientHeight
  SF.drag(dx / h, dy / h, e.shiftKey || e.buttons === 2, chosen)
  looked()
})
touch.addEventListener('pointerup', e => {
  touch.classList.remove('held')
  if (drag && !drag.moved && SF) {
    const box = touch.getBoundingClientRect()
    choose(SF.pick(((e.clientX - box.left) / box.width) * film.width, ((e.clientY - box.top) / box.height) * film.height))
  }
  drag = null
})
touch.addEventListener('contextmenu', e => e.preventDefault())
touch.addEventListener('wheel', e => {
  e.preventDefault()
  if (!SF) return
  SF.zoom(e.deltaY, chosen)
  looked()
}, { passive: false })

// --- The scene's data: its shots --------------------------------------------------
// The scene's data is a file beside it (/__data). A scene that keeps shots
// there (shots.js) has them listed here; Key here writes the view on the
// page as the key of this moment. Every writing can be undone.

let data = {}, revision = null
let wrote = null   // what to say when the scene comes back from a writing of ours
const undone = [], redone = []   // the data's texts before each writing, and after each undoing
const seconds = f => Math.round((f / film.fps) * 1000) / 1000

async function readData() {
  const got = await fetch('/__data')
  const next = got.headers.get('x-revision')
  if (next !== revision) undone.length = redone.length = 0
  revision = got.ok ? next : null
  data = got.ok ? await got.json() : {}
  listKeys()
}
async function write(next, said, remember) {
  const got = await fetch('/__data', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-revision': revision }, body: JSON.stringify(next) })
  if (!got.ok) return status(`Not written: ${await got.text()}`, true)
  remember()
  revision = got.headers.get('x-revision')
  data = next
  listKeys()
  wrote = said
}
function change(next, said) {
  return write(next, said, () => {
    undone.push(JSON.stringify(data))
    redone.length = 0
  })
}
function back(from, to, said) {
  if (!from.length) return
  return write(JSON.parse(from.at(-1)), said, () => {
    to.push(JSON.stringify(data))
    from.pop()
  })
}
$('undo').onclick = () => back(undone, redone, 'Undone')
$('redo').onclick = () => back(redone, undone, 'Done again')

function listKeys() {
  const shots = Array.isArray(data.shots) ? data.shots : null
  $('shots').hidden = !shots
  strip(shots)
  $('undo').disabled = !undone.length
  $('redo').disabled = !redone.length
  if (!shots) return
  $('keys').replaceChildren(...shots.map((k, i) => {
    const li = document.createElement('li')
    const go = document.createElement('button')
    go.type = 'button'; go.className = 'object'; go.dataset.at = k.at
    const when = document.createElement('span'); when.textContent = `${k.at} s`
    const what = document.createElement('span'); what.className = 'kind'
    what.textContent = [k.by && `with ${k.by.split('/').at(-1)}`, typeof k.look === 'string' && `at ${k.look.split('/').at(-1)}`, `${Math.round(k.fov)}°`].filter(Boolean).join(' · ')
    go.append(when, what)
    go.onclick = () => { stop(); release(); show(Math.min(film.frames - 1, Math.round(k.at * film.fps))) }
    const cut = document.createElement('button')
    cut.type = 'button'; cut.className = 'small'; cut.textContent = 'Cut'
    cut.setAttribute('aria-pressed', String(!!k.cut))
    cut.setAttribute('aria-label', `The camera jumps to the key at ${k.at} s, not moves to it`)
    cut.disabled = i === 0
    cut.onclick = () => change({ ...data, shots: shots.map((o, n) => { if (n !== i) return o; const { cut: was, ...rest } = o; return was ? rest : { ...rest, cut: true } }) }, k.cut ? `The camera moves to ${k.at} s` : `The camera cuts at ${k.at} s`)
    const gone = document.createElement('button')
    gone.type = 'button'; gone.className = 'small'; gone.textContent = 'Remove'
    gone.setAttribute('aria-label', `Remove the key at ${k.at} s`)
    gone.disabled = shots.length === 1
    gone.onclick = () => change({ ...data, shots: shots.filter((_, n) => n !== i) }, `Removed the key at ${k.at} s`)
    li.append(go, cut, gone)
    return li
  }))
  markKey()
}
// Along the time: the film's picture at each key (where two keys share a time, a cut, the one cut to)
function strip(shots) {
  const el = $('strip')
  el.hidden = !shots || !SF
  if (el.hidden) return el.replaceChildren()
  const last = Math.max(1, film.frames - 1)
  el.replaceChildren(...shots.filter((k, i) => shots[i + 1]?.at !== k.at).flatMap(k => {
    const f = Math.min(last, Math.round(k.at * film.fps)), left = `${(f / last) * 100}%`
    const tick = document.createElement('i'); tick.style.left = left
    const b = document.createElement('button')
    b.type = 'button'; b.dataset.at = k.at; b.style.left = `clamp(40px, ${left}, calc(100% - 40px))`
    b.classList.toggle('cut', !!k.cut)
    b.setAttribute('aria-label', `${k.cut ? 'The camera cuts' : 'The camera\'s key'} at ${k.at} s: go there`)
    const img = document.createElement('img'); img.alt = ''; img.src = SF.picture(f, 108) ?? ''
    const when = document.createElement('span'); when.textContent = `${k.at} s`
    b.append(img, when)
    b.onclick = () => { stop(); release(); show(f) }
    return [b, tick]
  }))
}
// The key the camera is at or last passed
function markKey() {
  const t = film ? seconds(at) : 0
  for (const within of ['#keys .object', '#strip button']) {
    const all = [...document.querySelectorAll(within)]
    const now = all.findLast(b => Number(b.dataset.at) <= t)
    for (const b of all) b.setAttribute('aria-current', String(b === now))
  }
}

// The view on the page as the key of this moment: in place of the key already at this time, else put in by its time
$('keep').onclick = () => {
  if (!SF || !Array.isArray(data.shots)) return
  SF.free(chosen)
  const t = seconds(at), key = SF.keyAt(t)
  if (!key) return
  const shots = [...data.shots]
  const same = shots.findLastIndex(k => k.at === t)
  if (same >= 0) shots[same] = shots[same].cut ? { ...key, cut: true } : key
  else shots.splice(shots.findLastIndex(k => k.at <= t) + 1, 0, key)
  release()
  change({ ...data, shots }, `Kept as the key at ${t} s`)
}

// --- Keys ------------------------------------------------------------------------

const HELD = { w: 'forth', s: 'back', a: 'west', d: 'east', q: 'sink', e: 'rise', j: 'left', l: 'right', i: 'up', k: 'down', '=': 'closer', '+': 'closer', '-': 'farther', x: 'tighter', z: 'wider' }
addEventListener('keyup', e => let_go(HELD[e.key.toLowerCase()]))
addEventListener('blur', () => held.clear())

addEventListener('keydown', e => {
  if (e.target instanceof HTMLInputElement || !film) return
  if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); playing ? stop() : play() }
  else if (e.key === 'ArrowLeft') step(-1)
  else if (e.key === 'ArrowRight') step(1)
  else if (e.key === 'Home') step(-at)
  else if (e.key === 'Escape') choose(null)
  else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); $(e.shiftKey ? 'redo' : 'undo').click() }
  else if (e.metaKey || e.ctrlKey || e.altKey) return
  else if (e.key.toLowerCase() === 'n') $('keep').click()
  else if (HELD[e.key.toLowerCase()]) { e.preventDefault(); hold(HELD[e.key.toLowerCase()]) }
  else if (e.key.toLowerCase() === 'c') $('free').click()
  else if (e.key.toLowerCase() === 'f') $('follow').click()
})

// --- The scene's files change ------------------------------------------------------

new EventSource('/__events').onmessage = e => { open(wrote ?? `Reloaded: ${JSON.parse(e.data).file} changed`); wrote = null }

open()
