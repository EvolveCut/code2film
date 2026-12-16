// code2film preview <scene.html>: the scene in a browser page (src/preview)

import path from 'node:path'
import { spawn } from 'node:child_process'
import { serve } from './serve.mjs'

// What opens a link in the person's browser
const OPENER = { darwin: 'open', win32: 'start' }

export async function preview(file, { port = 4400, open = true } = {}) {
  const { url, scene } = await serve(file, { port })
  console.log(`code2film: ${path.basename(scene)} at ${url}  (Ctrl+C to stop)`)
  if (open) spawn(OPENER[process.platform] ?? 'xdg-open', [url], { stdio: 'ignore', detached: true, shell: process.platform === 'win32' }).unref()
}
