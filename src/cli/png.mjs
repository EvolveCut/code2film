// A PNG's pixels (8-bit RGB or RGBA, not interlaced: what a browser's
// screenshot is), enough to ask whether a frame has a picture in it.

import zlib from 'node:zlib'

export function pixels(png) {
  let at = 8, width = 0, height = 0, channels = 0
  const data = []
  while (at < png.length) {
    const len = png.readUInt32BE(at), type = png.toString('latin1', at + 4, at + 8)
    const body = png.subarray(at + 8, at + 8 + len)
    if (type === 'IHDR') {
      width = body.readUInt32BE(0); height = body.readUInt32BE(4)
      const depth = body[8], colour = body[9]
      if (depth !== 8 || (colour !== 2 && colour !== 6) || body[12] !== 0) throw new Error('a PNG of a kind not read here')
      channels = colour === 6 ? 4 : 3
    } else if (type === 'IDAT') data.push(body)
    at += 12 + len
  }
  const raw = zlib.inflateSync(Buffer.concat(data))
  const stride = width * channels
  const out = Buffer.alloc(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[y * stride + x - channels] : 0
      const b = y ? out[(y - 1) * stride + x] : 0
      const c = y && x >= channels ? out[(y - 1) * stride + x - channels] : 0
      let v = row[x]
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) v += paeth(a, b, c)
      out[y * stride + x] = v & 255
    }
  }
  return { width, height, channels, data: out }
}

// Nothing to see: every pixel the same as the first
export function blank(png) {
  const { data, channels } = pixels(png)
  for (let i = channels; i < data.length; i++) if (data[i] !== data[i % channels]) return false
  return true
}

// PNG's Paeth predictor: of left, up and up-left, the one nearest left + up - up-left
function paeth(a, b, c) {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  return pb <= pc ? b : c
}
