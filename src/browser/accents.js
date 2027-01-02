// Small, local-time components for data compositions. No playback state.
import { progress } from './motion.js'

function rolling(node, e) {
  const digits = []
  const size = parseFloat(node.style.fontSize)
  node.replaceChildren()
  node.style.fontVariantNumeric = 'tabular-nums'
  node.style.whiteSpace = 'pre'
  node.style.lineHeight = '1'
  node.style.textWrap = 'nowrap'
  const target = Number(e.text.replace(/\D/g, ''))
  for (const ch of e.text) {
    const slot = document.createElement('span')
    node.append(slot)
    if (!/\d/.test(ch)) { slot.textContent = ch; slot.style.overflow = 'hidden'; continue }
    Object.assign(slot.style, { display: 'block', height: '1em', overflow: 'hidden' })
    const drum = document.createElement('span')
    Object.assign(drum.style, { display: 'block', whiteSpace: 'pre', textAlign: 'center' })
    slot.append(drum)
    digits.push(drum)
  }
  return u => {
    const v = target * (1 - (1 - u) ** 4)
    for (const [i, drum] of digits.entries()) {
      const step = 10 ** (digits.length - 1 - i)
      const integer = Math.floor(v / step)
      const fraction = Math.max(0, v - integer * step - step + 1)
      const digit = integer % 10
      drum.textContent = digit + '\n' + (digit + 1) % 10
      drum.style.transform = 'translateY(' + Math.round(-fraction * size) + 'px)'
    }
  }
}

function bars(node, e) {
  const max = Math.max(...e.values), peak = e.values.indexOf(max)
  const columns = e.values.map((_, i) => {
    const bar = document.createElement('i')
    Object.assign(bar.style, {
      position: 'absolute', bottom: '0', left: (i * 100 / e.values.length) + '%',
      width: (78 / e.values.length) + '%',
      borderRadius: '100vw', background: e.color ?? '#222'
    })
    node.append(bar)
    return bar
  })
  return u => {
    for (const [i, bar] of columns.entries()) {
      const offset = 0.58 * i / columns.length
      bar.style.height = (100 * e.values[i] / max * progress(u, offset, offset + 0.42)) + '%'
      bar.style.background = i === peak && u >= offset ? e.accent ?? '#ff521b' : e.color ?? '#222'
    }
  }
}

export function accent(node, e) {
  let draw
  if (e.effect === 'bars') draw = bars(node, e)
  if (e.effect === 'roll') draw = rolling(node, e)
  if (e.effect === 'rise') {
    const line = document.createElement('span')
    line.textContent = e.text
    node.replaceChildren(line)
    node.style.overflow = 'hidden'
    node.dataset.mask = 'rise'
    draw = u => { line.style.transform = 'translateY(' + Math.round((1 - progress(u, 0, 1, 'out')) * node.clientHeight) + 'px)' }
  }
  if (draw) return t => draw(progress(t, 0, e.duration ?? 1, 'linear'))
}
