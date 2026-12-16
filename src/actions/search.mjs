// Actions of the action packs looked up by a sentence (docs/evolvecut/TECH.md §16 找动作):
// English by its words, Chinese two characters at a time; a word few actions have
// counts more, and an action that has every word asked for comes first. Pure: it is
// given the packs (code2film's CLI from a folder, EvolveCut's engine from its signed index)
// and reads nothing itself.

// The words a search compares: English words, and Chinese two characters at a time
const terms = text => {
  const out = []
  for (const w of String(text).toLowerCase().match(/[a-z0-9]+|[㐀-鿿]+/g) ?? []) {
    if (/^[a-z0-9]/.test(w)) { if (w.length > 1 && !STOP.has(w)) out.push(w.replace(/(ing|ed|es|s)$/, '') || w) } else if (w.length === 1) out.push(w)
    else for (let i = 0; i < w.length - 1; i++) out.push(w.slice(i, i + 2))
  }
  return out
}
const STOP = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'with', 'about', 'its', 'it', 'as', 'by', 'up', 'one', 'then', 'into', 'from', 'like', 'if'])

// Actions whose words fit the query best: [{ ref, seconds, loop, words, score }]
// packs: pack.json's of action packs ({ id, title, action }); loop: only those that loop; most: how many
export function searchActions(packs, query, { loop = false, most = 20 } = {}) {
  const asked = [...new Set(terms(query))]
  if (!asked.length) throw new Error('what to look for: some words (English or Chinese)')
  const all = []
  for (const p of packs) {
    const title = `${p.title.en} ${p.title['zh-CN'] ?? ''}`
    for (const c of p.action.clips) {
      if (loop && !c.loop) continue
      all.push({ ref: `${p.id}:${c.id}`, seconds: c.seconds, loop: c.loop, words: c.words, has: terms(`${c.words.en} ${c.words['zh-CN'] ?? ''} ${c.id}`), more: terms(title) })
    }
  }
  // How rare each word is: a word every action has tells nothing
  const df = new Map()
  for (const a of all) for (const t of new Set(a.has)) df.set(t, (df.get(t) ?? 0) + 1)
  const idf = t => Math.log(1 + all.length / (1 + (df.get(t) ?? 0)))
  for (const a of all) {
    const has = new Set(a.has), more = new Set(a.more)
    let score = 0, met = 0
    for (const t of asked) {
      if (has.has(t)) { score += idf(t); met++ } else if (more.has(t)) score += idf(t) * 0.3
    }
    // Every word asked for counts more than one asked for many times; short words fit better
    a.score = met ? (score * met) / asked.length / Math.sqrt(1 + a.has.length / 12) : score * 0.1
  }
  return all.filter(a => a.score > 0).sort((a, b) => b.score - a.score || a.ref.localeCompare(b.ref)).slice(0, most)
    .map(({ ref, seconds, loop, words, score }) => ({ ref, seconds, loop, words, score: Math.round(score * 100) / 100 }))
}
