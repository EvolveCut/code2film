// Sample rendered geometry only during review. Text is measured line by
// line so two overlapping containers do not imply one word hides another.
export function inspectLayout(root, time) {
  const problems = []
  for (const layer of root.querySelectorAll('[data-composition]')) {
    const area = layer.getBoundingClientRect()
    const entries = []
    const report = (check, id, detail) => problems.push({ check, id, time, detail })
    for (const node of layer.children) {
      const style = getComputedStyle(node)
      const rect = node.getBoundingClientRect()
      if (style.visibility === 'hidden' || Number(style.opacity) < 0.01 || !rect.width || !rect.height) continue
      const id = node.dataset.element
      if (node.dataset.conflict) report('avoid', id, 'no room around ' + node.dataset.conflict)
      const text = node.textContent.trim()
      const image = node.tagName === 'IMG'
      const lines = []
      if (text) {
        const range = document.createRange()
        range.selectNodeContents(node)
        if (style.overflow === 'hidden' || node.children.length) lines.push(rect)
        else lines.push(...range.getClientRects())
      }
      const solid = node.querySelector('i') !== null || !['rgba(0, 0, 0, 0)', 'transparent'].includes(style.backgroundColor)
      if (!text && !image && !solid) continue
      if ([rect, ...lines].some(r => r.left < area.left - 1 || r.top < area.top - 1 || r.right > area.right + 1 || r.bottom > area.bottom + 1) ||
          (text && ((node.dataset.mask === 'rise' ? node.firstElementChild.offsetHeight : node.scrollHeight) > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1))) {
        report('overflow', id, 'outside frame or text box')
      }
      if (Number(style.opacity) > 0.9) {
        const covers = solid || image ? [rect] : lines
        for (const previous of entries) {
          if (previous.lines.some(line => covers.some(r => {
            const w = Math.min(line.right, r.right) - Math.max(line.left, r.left)
            const h = Math.min(line.bottom, r.bottom) - Math.max(line.top, r.top)
            return w > 1 && h > 1 && w * h > 0.1 * line.width * line.height
          }))) report('overlap', previous.id, 'covered by ' + id)
        }
      }
      if (text || image) entries.push({ id, lines: image ? [rect] : lines })
    }
  }
  return problems
}
