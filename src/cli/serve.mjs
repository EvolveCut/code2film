// The scene served to a browser, on this machine only (preview, render and
// check all read it from here).
//   /                    the preview page (src/preview)
//   /__frame             the scene's own page: its markup in a stage of the
//                        film's size, its module scripts handed to the runtime
//   /__script<n>.js      the scene's inline module scripts (so their relative
//                        imports resolve beside the scene)
//   /__events            told when a file beside the scene changes
//   /__data              the scene's data (the .json of the scene's name beside
//                        it): GET reads it, PUT from this server's own pages writes it
//   /__action/<ref>      an action of the action packs (actions.mjs): where its motion is
//                        and which part of it, as JSON; /@action/<pack id>/<file> its motion
//   /@sf/ /@three/       the runtime and stage, three.js
//   anything else        the scene's folder

import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { action, actionPacks } from './actions.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const BROWSER = path.join(HERE, '..', 'browser')
const PAGE = path.join(HERE, '..', 'preview')
// three's folder, from its entry (build/three.cjs): its package.json is not exported
const THREE = path.dirname(path.dirname(createRequire(import.meta.url).resolve('three')))

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm', '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.hdr': 'application/octet-stream', '.wasm': 'application/wasm',
  '.ply': 'application/octet-stream', '.splat': 'application/octet-stream', '.woff2': 'font/woff2'
}

const IMPORTS = { imports: { three: '/@three/build/three.module.js', 'three/addons/': '/@three/examples/jsm/', code2film: '/@sf/stage.js', 'code2film/': '/@sf/' } }

// The scene's file as its markup and its module scripts
function parts(html) {
  const scripts = []
  const markup = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (all, attrs, code) => {
    if (!/type\s*=\s*["']?module/i.test(attrs)) return all
    const src = attrs.match(/src\s*=\s*["']([^"']+)["']/i)?.[1]
    scripts.push(src ? { src } : { code })
    return ''
  })
  return { markup, scripts }
}

const framePage = ({ markup, scripts }) => `<!doctype html>
<meta charset="utf-8">
<style>
  html, body { margin: 0; overflow: hidden; background: transparent; }
  #stage { position: relative; overflow: hidden; }
</style>
<script type="importmap">${JSON.stringify(IMPORTS)}</script>
<!-- Inert until the runtime puts it on the stage and holds its animations in
     the same task (runtime.js): none runs on the page's clock -->
<template id="markup">${markup}</template>
<div id="stage"></div>
<script>window.__sfBoot = ${JSON.stringify({ scripts: scripts.map((s, n) => (s.src ? new URL(s.src, 'http://x/').pathname : `/__script${n}.js`)) })}</script>
<script type="module" src="/@sf/runtime.js"></script>
`

// The data as its file's text: one line for each thing in a list (a key of
// the shots, an act), so a person or an AI changes one line
function written(data) {
  const line = v => JSON.stringify(v).replace(/([,:])(?=(?:[^"]*"[^"]*")*[^"]*$)/g, '$1 ').replace(/^\{(.+)\}$/, '{ $1 }')
  const parts = Object.entries(data).map(([k, v]) =>
    Array.isArray(v) && v.length ? `  ${JSON.stringify(k)}: [\n${v.map(item => `    ${line(item)}`).join(',\n')}\n  ]` : `  ${JSON.stringify(k)}: ${line(v)}`)
  return `{\n${parts.join(',\n')}\n}\n`
}

// port 0: any free one
export async function serve(file, { port = 0 } = {}) {
  const scene = path.resolve(file)
  if (!fs.existsSync(scene)) throw new Error(`no such scene: ${scene}`)
  const folder = path.dirname(scene)
  const dataFile = path.join(folder, `${path.basename(scene, path.extname(scene))}.json`)
  const listeners = new Set()

  const send = (res, status, body, type = 'text/plain; charset=utf-8') => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' })
    res.end(body)
  }
  // A file under a folder, never above it
  const under = (base, rel) => {
    const p = path.join(base, decodeURIComponent(rel))
    return p === base || p.startsWith(base + path.sep) ? p : null
  }
  const file_ = (res, p) => {
    if (!p || !fs.existsSync(p) || !fs.statSync(p).isFile()) return send(res, 404, 'not found')
    res.writeHead(200, { 'content-type': TYPES[path.extname(p).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' })
    fs.createReadStream(p).pipe(res)
  }

  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost')
    if (pathname === '/') return file_(res, path.join(PAGE, 'preview.html'))
    if (pathname === '/__scene') return send(res, 200, JSON.stringify({ name: path.basename(scene), folder }), TYPES['.json'])
    if (pathname === '/__frame') return send(res, 200, framePage(parts(fs.readFileSync(scene, 'utf8'))), TYPES['.html'])
    const inline = pathname.match(/^\/__script(\d+)\.js$/)
    if (inline) {
      const s = parts(fs.readFileSync(scene, 'utf8')).scripts[Number(inline[1])]
      return s?.code != null ? send(res, 200, s.code, TYPES['.js']) : send(res, 404, 'not found')
    }
    if (pathname === '/__data' && req.method === 'PUT') {
      // Only this server's own pages write: another site open in the browser cannot
      const own = [`http://127.0.0.1:${server.address().port}`, `http://localhost:${server.address().port}`]
      if (!own.includes(req.headers.origin)) return send(res, 403, 'only the preview writes the scene\'s data')
      const chunks = []
      let size = 0
      req.on('data', c => { size += c.length; if (size > 4e6) req.destroy(); else chunks.push(c) })
      req.on('end', () => {
        let data = null
        try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch (e) { return send(res, 400, `not JSON: ${e.message}`) }
        if (!data || typeof data !== 'object' || Array.isArray(data)) return send(res, 400, 'the scene\'s data is one object')
        // Whole or not at all: written beside it, then put in its place
        const half = `${dataFile}.${process.pid}.tmp`
        fs.writeFileSync(half, written(data))
        fs.renameSync(half, dataFile)
        send(res, 204, '')
      })
      return
    }
    if (pathname === '/__data') {
      if (!fs.existsSync(dataFile)) return send(res, 200, '{}', TYPES['.json'])
      const text = fs.readFileSync(dataFile, 'utf8')
      try { JSON.parse(text) } catch (e) { return send(res, 422, `${path.basename(dataFile)} is not JSON: ${e.message}`) }
      return send(res, 200, text, TYPES['.json'])
    }
    if (pathname === '/__events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
      res.write('retry: 1000\n\n')
      listeners.add(res)
      req.on('close', () => listeners.delete(res))
      return
    }
    if (pathname.startsWith('/__action/')) {
      try {
        const a = action(decodeURIComponent(pathname.slice(10)))
        return send(res, 200, JSON.stringify({ url: `/@action/${a.pack}/${path.basename(a.file)}`, clip: a.clip, from: a.from, to: a.to, seconds: a.seconds, loop: a.loop }), TYPES['.json'])
      } catch (e) { return send(res, 404, e.message) }
    }
    if (pathname.startsWith('/@action/')) {
      const rest = decodeURIComponent(pathname.slice(9))
      let p = null
      try { p = actionPacks().find(p => rest.startsWith(`${p.id}/`)) } catch (e) { return send(res, 404, e.message) }
      return file_(res, p && under(path.join(p.dir, 'motion'), rest.slice(p.id.length + 1)))
    }
    if (pathname.startsWith('/@sf/')) return file_(res, under(BROWSER, pathname.slice(5)))
    if (pathname.startsWith('/@page/')) return file_(res, under(PAGE, pathname.slice(7)))
    if (pathname.startsWith('/@three/')) return file_(res, under(THREE, pathname.slice(8)))
    return file_(res, under(folder, pathname.slice(1)))
  })

  // One telling per save: editors write a file in several steps
  let last = ''
  const watcher = fs.watch(folder, { recursive: true }, (_, name) => {
    if (!name || name.endsWith('.tmp') || name.split(path.sep).some(p => p.startsWith('.') || p === 'node_modules')) return
    let stamp = ''
    try { stamp = `${name}:${fs.statSync(path.join(folder, name)).mtimeMs}` } catch { stamp = `${name}:gone` }
    if (stamp === last) return
    last = stamp
    for (const res of listeners) res.write(`data: ${JSON.stringify({ file: name })}\n\n`)
  })

  await new Promise((done, fail) => server.once('error', fail).listen(port, '127.0.0.1', done))
  const url = `http://127.0.0.1:${server.address().port}/`
  return {
    url,
    scene,
    close() {
      watcher.close()
      server.closeAllConnections()
      server.close()
    }
  }
}
