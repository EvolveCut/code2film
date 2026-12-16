// Tokenizer and recursive-descent parser for the .model declarative pipe language.

export function tokenize(src) {
  const tokens = []
  let i = 0, line = 1
  const n = src.length
  while (i < n) {
    const ch = src[i]
    if (ch === ' ' || ch === '\t' || ch === '\r') { i++; continue }
    if (ch === '#' && /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-fA-F])/.test(src.slice(i, i + 8))) {
      let j = i + 1
      while (j < n && /[0-9a-fA-F]/.test(src[j])) j++
      tokens.push({ type: 'HEX', value: src.slice(i, j), line })
      i = j
      continue
    }
    if (ch === '#') { while (i < n && src[i] !== '\n') i++; continue }
    if (ch === '\n') { tokens.push({ type: 'NL', line }); i++; line++; continue }
    if (ch === '.' && src[i + 1] === '.') { tokens.push({ type: 'DOTDOT', line }); i += 2; continue }
    if ('()[]{},=|+-*/'.includes(ch)) { tokens.push({ type: ch, line }); i++; continue }
    if (ch === '"' || ch === "'") {
      const quote = ch; i++
      let str = ''
      while (i < n && src[i] !== quote) {
        if (src[i] === '\n') throw new Error(`line ${line}: unterminated string`)
        if (src[i] === '\\' && i + 1 < n) { i++; str += src[i] }
        else str += src[i]
        i++
      }
      if (i >= n) throw new Error(`line ${line}: unterminated string`)
      i++
      tokens.push({ type: 'STR', value: str, line })
      continue
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let j = i
      while (j < n && /[0-9.]/.test(src[j])) {
        if (src[j] === '.' && src[j + 1] === '.') break
        j++
      }
      tokens.push({ type: 'NUM', value: Number(src.slice(i, j)), line })
      i = j
      continue
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i
      while (j < n && /[A-Za-z0-9_-]/.test(src[j])) {
        if (src[j] === '-' && !/[A-Za-z]/.test(src[j + 1] ?? '')) break
        j++
      }
      tokens.push({ type: 'ID', value: src.slice(i, j), line })
      i = j
      continue
    }
    throw new Error(`line ${line}: unexpected character "${ch}"`)
  }
  return tokens
}

export function parseProgram(tokens) {
  let pos = 0
  const peek = (off = 0) => tokens[pos + off]
  const skipNL = () => { while (peek()?.type === 'NL') pos++ }
  const expect = type => {
    const t = peek()
    if (!t || t.type !== type) throw new Error(`line ${t?.line ?? 'end'}: expected "${type}", got "${t?.type ?? 'EOF'}"`)
    pos++
    return t
  }

  function parseArgList(endType) {
    const args = [], kwargs = {}
    skipNL()
    while (peek() && peek().type !== endType) {
      if (peek().type === 'ID' && peek(1)?.type === '=') {
        const key = peek().value; pos += 2
        skipNL()
        kwargs[key] = parseExpr()
      } else {
        args.push(parseExpr())
      }
      skipNL()
      if (peek()?.type === ',') { pos++; skipNL() }
      else break
    }
    expect(endType)
    return { args, kwargs }
  }

  function parsePrimary() {
    skipNL()
    const t = peek()
    if (!t) throw new Error('unexpected end of file')
    if (t.type === 'NUM' || t.type === 'STR' || t.type === 'HEX') {
      pos++
      return { kind: 'lit', value: t.value, line: t.line }
    }
    if (t.type === '(') {
      pos++; skipNL()
      if (peek()?.type === ')') { pos++; return { kind: 'list', items: [], line: t.line } }
      const first = parseExpr()
      skipNL()
      if (peek()?.type === ',') {
        const items = [first]
        while (peek()?.type === ',') {
          pos++; skipNL()
          if (peek()?.type === ')') break
          items.push(parseExpr()); skipNL()
        }
        expect(')')
        return { kind: 'list', items, line: t.line }
      }
      expect(')')
      return first
    }
    if (t.type === '[') {
      pos++; skipNL()
      if (peek()?.type === ']') { pos++; return { kind: 'list', items: [], line: t.line } }
      const first = parseExpr()
      skipNL()
      if (peek()?.type === 'ID' && peek().value === 'for') {
        pos++
        const varTok = expect('ID')
        const inTok = expect('ID')
        if (inTok.value !== 'in') throw new Error(`line ${inTok.line}: expected "in" in comprehension`)
        const start = parseExpr()
        expect('DOTDOT')
        const end = parseExpr()
        skipNL()
        expect(']')
        return { kind: 'comp', expr: first, varName: varTok.value, start, end, line: t.line }
      }
      const items = [first]
      while (peek()?.type === ',') {
        pos++; skipNL()
        if (peek()?.type === ']') break
        items.push(parseExpr()); skipNL()
      }
      expect(']')
      return { kind: 'list', items, line: t.line }
    }
    if (t.type === 'ID') {
      pos++
      if (t.value === 'true') return { kind: 'lit', value: true, line: t.line }
      if (t.value === 'false') return { kind: 'lit', value: false, line: t.line }
      if (peek()?.type === '(') {
        pos++
        const { args, kwargs } = parseArgList(')')
        return { kind: 'call', name: t.value, args, kwargs, line: t.line }
      }
      return { kind: 'var', name: t.value, line: t.line }
    }
    throw new Error(`line ${t.line}: unexpected token "${t.type}"`)
  }

  function parseUnary() {
    if (peek()?.type === '-') {
      const t = peek(); pos++
      return { kind: 'neg', expr: parseUnary(), line: t.line }
    }
    return parsePrimary()
  }

  function parseMul() {
    let left = parseUnary()
    while (peek()?.type === '*' || peek()?.type === '/') {
      const op = peek().type, line = peek().line; pos++
      left = { kind: 'bin', op, left, right: parseUnary(), line }
    }
    return left
  }

  function parseAdd() {
    let left = parseMul()
    while (peek()?.type === '+' || peek()?.type === '-') {
      const op = peek().type, line = peek().line; pos++
      left = { kind: 'bin', op, left, right: parseMul(), line }
    }
    return left
  }

  function parseExpr() {
    let expr = parseAdd()
    while (true) {
      let off = 0
      while (peek(off)?.type === 'NL') off++
      if (peek(off)?.type !== '|') break
      pos += off + 1
      skipNL()
      const stage = parsePrimary()
      if (stage.kind !== 'call') throw new Error(`line ${stage.line}: pipe stage must be a function call`)
      expr = { kind: 'pipe', target: expr, stage, line: stage.line }
    }
    return expr
  }

  const stmts = []
  while (pos < tokens.length) {
    skipNL()
    if (pos >= tokens.length) break
    const first = expect('ID')
    let targetName = first.value
    while (peek()?.type === '/' || peek()?.type === '-') {
      if (peek().type === '/') {
        pos++
        targetName += '/' + expect('ID').value
      } else {
        pos++
        const next = peek()
        if (next?.type === 'NUM' || next?.type === 'ID') {
          targetName += '-' + next.value
          pos++
        } else {
          throw new Error(`line ${first.line}: invalid name in assignment`)
        }
      }
    }
    expect('=')
    skipNL()
    const expr = parseExpr()
    stmts.push({ target: targetName, expr, line: first.line })
  }
  return stmts
}
