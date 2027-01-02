// A headless browser to draw scenes in, driven over the DevTools protocol
// (no browser is bundled or downloaded: one already on the machine is used).

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'

const PLACES = {
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
  ],
  linux: ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome-headless-shell'],
  win32: [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  ]
}

const onPath = name => {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.split('\n')[0].trim() : null
}

// A place to look: an absolute path that is there, or a name on the PATH
function located(p) {
  if (!path.isAbsolute(p)) return onPath(p)
  return fs.existsSync(p) ? p : null
}

export function findBrowser(given) {
  const named = given ?? process.env.CODE2FILM_BROWSER
  if (named) {
    if (!fs.existsSync(named)) throw new Error(`no browser at ${named}`)
    return named
  }
  for (const p of PLACES[process.platform] ?? []) {
    const found = located(p)
    if (found) return found
  }
  throw new Error('no Chrome, Chromium or Edge found: install one, or name it with --browser=<path> (or CODE2FILM_BROWSER)')
}

export function findFfmpeg(given) {
  const named = given ?? process.env.CODE2FILM_FFMPEG
  if (named) {
    if (!fs.existsSync(named)) throw new Error(`no ffmpeg at ${named}`)
    return named
  }
  const found = onPath('ffmpeg')
  if (!found) throw new Error('ffmpeg not found: install it, or name it with --ffmpeg=<path> (or CODE2FILM_FFMPEG)')
  return found
}

// A page of a headless browser: { send(method, params), evaluate(expression), close() }
export async function openBrowser({ browser, timeout = 30000 } = {}) {
  const bin = findBrowser(browser)
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'code2film-'))
  const child = spawn(bin, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio',
    // Pin CSS rasterization for repeatable downsampled photos across
    // page loads. WebGL still uses the selected graphics device.
    '--disable-gpu-rasterization', '--force-device-scale-factor=1', '--disable-extensions', 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] })

  const close = () => {
    child.kill()
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
  }

  const wsUrl = await new Promise((done, fail) => {
    let said = ''
    // timer: give-up — a browser that never says where its DevTools listen
    const late = setTimeout(() => fail(new Error(`the browser did not start in ${timeout / 1000} s: ${bin}\n${said.slice(-400)}`)), timeout)
    child.stderr.on('data', d => {
      said += d
      const m = said.match(/DevTools listening on (ws:\/\/\S+)/)
      if (m) { clearTimeout(late); done(m[1]) }
    })
    child.once('exit', code => { clearTimeout(late); fail(new Error(`the browser stopped as it started (code ${code}): ${bin}\n${said.slice(-400)}`)) })
  }).catch(e => { close(); throw e })

  const ws = new WebSocket(wsUrl)
  await new Promise((done, fail) => { ws.onopen = done; ws.onerror = () => fail(new Error('could not reach the browser')) })
  let next = 0
  const waiting = new Map()
  const heard = new Map() // event name → listeners, once each
  ws.onmessage = e => {
    const m = JSON.parse(e.data)
    if (m.id != null) {
      const w = waiting.get(m.id)
      waiting.delete(m.id)
      m.error ? w?.fail(new Error(`${w.method}: ${m.error.message}`)) : w?.done(m.result)
    } else if (heard.has(m.method)) {
      for (const fn of heard.get(m.method)) fn(m.params)
      heard.delete(m.method)
    }
  }
  const raw = (method, params = {}, sessionId) => new Promise((done, fail) => {
    const id = ++next
    waiting.set(id, { done, fail, method })
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })

  const { targetId } = await raw('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await raw('Target.attachToTarget', { targetId, flatten: true })
  const send = (method, params) => raw(method, params, sessionId)
  const once = name => new Promise(done => heard.set(name, [...(heard.get(name) ?? []), done]))
  await send('Page.enable')
  await send('Runtime.enable')

  // The value of an expression in the page (a promise's, when it gives one)
  async function evaluate(expression) {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }

  async function goto(url) {
    const loaded = once('Page.loadEventFired')
    await send('Page.navigate', { url })
    await loaded
  }

  return { send, evaluate, goto, close: () => { ws.close(); close() } }
}

// A scene's page, loaded and set up, at the film's size:
// { film, frame(f) → the frame's PNG, errors(), evaluate, close }
export async function openScene(url, opts) {
  const page = await openBrowser(opts)
  try {
    await page.goto(`${url}__frame`)
    const film = await page.evaluate(`window.SF ? SF.ready.then(() => SF.film) : Promise.reject(new Error('the scene did not start'))`)
    await page.send('Emulation.setDeviceMetricsOverride', { width: film.width, height: film.height, deviceScaleFactor: 1, mobile: false })
    const errors = () => page.evaluate('SF.errors')
    async function frame(f) {
      await page.evaluate(`SF.frame(${f}), SF.settled()`)
      // These lossless frames go straight to the checker or encoder.
      // Spend less time compressing them in exchange for larger local messages.
      const { data } = await page.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, clip: { x: 0, y: 0, width: film.width, height: film.height, scale: 1 } })
      return Buffer.from(data, 'base64')
    }
    return { ...page, film, frame, errors }
  } catch (e) {
    page.close()
    throw e
  }
}
