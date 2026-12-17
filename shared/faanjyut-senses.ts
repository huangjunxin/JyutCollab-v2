export interface FaanjyutSense {
  index: number
  text: string
}

export interface FaanjyutSenseParseResult {
  senses: FaanjyutSense[]
  warnings: string[]
  quotedSeparators: number
}

const closing: Record<string, string> = {
  '『': '』', '「': '」', '〔': '〕', '[': ']', '（': '）', '(': ')',
  '⟨': '⟩', '«': '»', '〖': '〗', '《': '》', '〈': '〉', '【': '】',
}

export function normalizeDefinition(value: string): string {
  const text = value.trim().replace(/\$(?=\s*(?:[；;]|$))/gu, '').trimEnd()
  if (!text.includes('$')) return text
  const stack: string[] = []
  let result = ''
  for (const char of text) {
    if (char === stack.at(-1)) stack.pop()
    else if (closing[char]) stack.push(closing[char]!)
    result += char === '$' && !stack.length && !/\d/.test(text[result.length + 1] ?? '') ? '；' : char
  }
  return result
}

function senseGloss(text: string): string {
  const stack: string[] = []
  let gloss = ''
  for (const char of text) {
    if (!stack.length && (char === '：' || char === '『' || (char === ':' && !/\d$/.test(gloss)))) break
    if (char === stack.at(-1)) {
      const example = stack[0] === '〕'
      stack.pop()
      if (example) continue
    } else if (closing[char]) stack.push(closing[char]!)
    if (stack[0] !== '〕') gloss += char
  }
  return stack.length ? text : gloss.trim()
}

export function definitionLines(text: string, brief = false) {
  let { senses, warnings } = parseFaanjyutSenses(text)
  if (brief && warnings.length) {
    const repaired = text.replace(/〔([^〔〕；：]*～[^〔〕；：]*?)[］）]/gu, '〔$1〕')
      .replace(/〔([^〔〕；：（～]+)）/gu, '（$1）')
      .replace(/⟨([^⟨⟩；：]+)〉/gu, '⟨$1⟩')
      .replace(/[(（]([^()（）；：]+)[）〕]/gu, '（$1）')
    senses = parseFaanjyutSenses(repaired).senses
  }
  if (!senses.length || (!brief && warnings.length)) return [{ index: null, text: normalizeDefinition(text) }]
  const lines = brief ? senses.map(s => ({ index: s.index, text: senseGloss(s.text) })).filter(s => s.text) : senses
  if (!lines.length) return [{ index: null, text: '' }]
  const numbered = lines.length > 1 || /\{\d+\}/.test(text)
  return lines.map(s => ({ index: numbered ? s.index : null, text: s.text }))
}

export function parseFaanjyutSenses(definition: string): FaanjyutSenseParseResult {
  const text = normalizeDefinition(definition)
  const senses: FaanjyutSense[] = []
  const warnings: string[] = []
  const stack: string[] = []
  const seen = new Set<number>()
  let start = 0
  let marker: number | undefined
  let numbered = false
  let implicit = false
  let quotedSeparators = 0

  function finish(end: number) {
    const value = text.slice(start, end).trim()
    if (!value && marker === undefined) return
    const position = senses.length + 1
    const index = marker ?? position
    if (marker === undefined) implicit = true
    else numbered = true
    if (!value) warnings.push(`義項 ${index} 沒有內容`)
    if (seen.has(index)) warnings.push(`義項編號 ${index} 重複`)
    if (index !== position) warnings.push(`義項編號 ${index} 與順序 ${position} 不一致`)
    seen.add(index)
    senses.push({ index, text: value })
    marker = undefined
  }

  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (char === stack.at(-1)) stack.pop()
    else if (closing[char]) stack.push(closing[char]!)
    else if (stack.length && (char === '；' || char === ';' || char === '$')) quotedSeparators++
    else if (!stack.length && (char === '；' || char === ';')) {
      finish(i)
      start = i + 1
    } else if (!stack.length && char === '{') {
      const match = /^\{(\d+)\}/.exec(text.slice(i))
      if (!match) continue
      finish(i)
      marker = Number(match[1])
      start = i + match[0].length
      i = start - 1
    }
  }
  finish(text.length)
  if (stack.length) warnings.push('括號未閉合')
  if (numbered && implicit) warnings.push('部分義項缺少編號，請核對分隔位置')
  return { senses, warnings, quotedSeparators }
}

export function senseReferenceSpans(raw: string) {
  return Array.from(raw.matchAll(/[①-⑳㉑-㉟㊱-㊿]/gu), match => {
    const code = match[0].charCodeAt(0)
    const index = code <= 0x2473 ? code - 0x2460 + 1
      : code <= 0x325f ? code - 0x3251 + 21 : code - 0x32b1 + 36
    return { index, symbol: match[0], start: match.index, end: match.index + 1 }
  })
}

export function parseFaanjyutSenseReferences(raw: string): number[] {
  return [...new Set(senseReferenceSpans(raw).map(ref => ref.index))]
}

export function getFaanjyutSenseReferenceWarnings(
  raw: string,
  senses: FaanjyutSense[],
): string[] {
  const known = new Set(senses.map((sense) => sense.index))
  return parseFaanjyutSenseReferences(raw)
    .filter((index) => !known.has(index))
    .map((index) => `引用的義項 ${index} 不存在`)
}

interface SenseCell {
  id?: string
  label: string
  raw: string
  previousRaw?: string
}

export function collectSenseIssues(
  definition: string,
  cells: SenseCell[],
  previousDefinition?: string,
  merging = false,
) {
  const { senses, warnings } = parseFaanjyutSenses(definition)
  const previous = previousDefinition === undefined
    ? undefined
    : parseFaanjyutSenses(previousDefinition).senses
  const notices = new Map<number, string>()
  const countChanged = previous && previous.length !== senses.length
  if (previous) {
    for (const old of previous) {
      const current = senses.find((sense) => sense.index === old.index)
      if (current?.text === old.text) continue
      const moved = senses.find((sense) => sense.text === old.text && sense.index !== old.index)
      if (moved || countChanged || merging) {
        const note = moved ? `已移至第 ${moved.index} 義` : ''
        const now = current ? `，現為「${current.text.slice(0, 36)}」` : ''
        notices.set(old.index, `原第 ${old.index} 義「${old.text.slice(0, 36)}」${note}${now}`)
      }
    }
  }
  const result: Array<{ id?: string; message: string }> = warnings.map((message) => ({ message }))
  let retainedReferences = false
  for (const cell of cells) {
    const issues = getFaanjyutSenseReferenceWarnings(cell.raw, senses)
    if (notices.size || countChanged) {
      const prior = cell.previousRaw === undefined ? null : parseFaanjyutSenseReferences(cell.previousRaw)
      for (const index of parseFaanjyutSenseReferences(cell.raw)) {
        if (prior && !prior.includes(index)) continue
        retainedReferences = true
        const notice = notices.get(index)
        if (notice) issues.push(notice)
      }
    }
    if (issues.length) result.push({ id: cell.id, message: `${cell.label}「${cell.raw}」：${issues.join('、')}` })
  }
  if (countChanged && retainedReferences) {
    result.unshift({ message: `義項數由 ${previous.length} 改為 ${senses.length}，請核對沿用的圈號` })
  }
  return result
}

export function getFaanjyutSenseWarnings(
  definition: string,
  cells: SenseCell[],
  previousDefinition?: string,
): string[] {
  return collectSenseIssues(definition, cells, previousDefinition).map(({ message }) => message)
}
