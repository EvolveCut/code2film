// code2film render <scene.html> -o <file.mp4>: every frame drawn in a
// headless browser, captured, and handed to ffmpeg in order.

import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { serve } from './serve.mjs'
import { findFfmpeg, openScene } from './browser.mjs'

export async function render(file, { out, browser, ffmpeg, crf = 16, say = () => {} } = {}) {
  if (!out) throw new Error('where to write the video: -o <file.mp4>')
  if (path.extname(out).toLowerCase() !== '.mp4') throw new Error('only .mp4 for now (H.264)')
  const ff = findFfmpeg(ffmpeg)
  const server = await serve(file)
  let scene = null
  try {
    scene = await openScene(server.url, { browser })
    const { film } = scene
    const loadErrors = await scene.errors()
    if (loadErrors.length) throw new Error(`the scene has errors:\n  ${loadErrors.join('\n  ')}`)

    const enc = spawn(ff, [
      '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(film.fps), '-c:v', 'png', '-i', '-',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-pix_fmt', 'yuv420p',
      '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      '-movflags', '+faststart', path.resolve(out)
    ], { stdio: ['pipe', 'ignore', 'pipe'] })
    let said = ''
    enc.stderr.on('data', d => { said += d })
    const exited = new Promise(done => enc.once('exit', done))
    const encoded = exited.then(code => { if (code !== 0) throw new Error(`ffmpeg failed (code ${code}): ${said.trim()}`) })
    // ffmpeg stopping early shows as its exit, not as a broken pipe
    enc.stdin.on('error', () => {})

    const t0 = Date.now()
    for (let f = 0; f < film.frames; f++) {
      const png = await scene.frame(f)
      // A frame that threw is not a frame of the film: stop, and leave no file
      const errors = await scene.errors()
      if (errors.length) {
        // ffmpeg waits on its input before it heeds a polite stop, and its file is thrown away anyway
        enc.stdin.destroy()
        enc.kill('SIGKILL')
        await exited
        fs.rmSync(path.resolve(out), { force: true })
        throw new Error(`stopped at frame ${f}, nothing written:\n  ${errors.join('\n  ')}`)
      }
      if (!enc.stdin.write(png)) await new Promise(r => enc.stdin.once('drain', r))
      if (f % film.fps === 0 || f === film.frames - 1) say(`frame ${f + 1} of ${film.frames}`)
    }
    enc.stdin.end()
    await encoded
    const seconds = (Date.now() - t0) / 1000
    return { out: path.resolve(out), film, seconds, perFrame: Math.round((seconds * 1000) / film.frames) }
  } finally {
    scene?.close()
    server.close()
  }
}
