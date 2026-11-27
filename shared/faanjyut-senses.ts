export interface FaanjyutSense {
  index: number
  text: string
}

export interface FaanjyutSenseParseResult {
  senses: FaanjyutSense[]
  warnings: string[]
}

const closing: Record<string, string> = {
  '『': '』',
  '〔': '〕',
  '[': ']',
  '（': '）',
  '(': ')',
}

export function parseFaanjyutSenses(
  definition: string,
): FaanjyutSenseParseResult {
  const text = definition.trim().replace(/\$\s*$/, '')
  const parts: Array<{ index: number | null; text: string }> = []
  const stack: string[] = []
  let buffer = ''
  let index: number | null = null
  let numbered = false
  const flush = () => {
    const value = buffer
      .trim()
      .replace(/[；;]\s*$/, '')
      .trim()
    if (value || index !== null) parts.push({ index, text: value })
    buffer = ''
    index = null
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (stack.length && char === stack[stack.length - 1]) {
      stack.pop()
      buffer += char
      continue
    }
    if (closing[char]) {
      stack.push(closing[char]!)
      buffer += char
      continue
    }
    if (stack.length === 0) {
      const marker = char === '{' ? text.slice(i).match(/^\{(\d+)\}/) : null
      if (marker) {
        flush()
        index = Number(marker[1])
        numbered = true
        i += marker[0].length - 1
        continue
      }
      if (char === '$') {
        flush()
        continue
      }
    }
    buffer += char
  }
  flush()
  if (!numbered) {
    const unnumbered: typeof parts = []
    for (const part of parts) {
      let chunk = ''
      const nested: string[] = []
      for (const char of part.text) {
        if (nested.length && char === nested[nested.length - 1]) nested.pop()
        else if (closing[char]) nested.push(closing[char]!)
        else if (!nested.length && (char === '；' || char === ';')) {
          if (chunk.trim()) unnumbered.push({ index: null, text: chunk.trim() })
          chunk = ''
          continue
        }
        chunk += char
      }
      if (chunk.trim()) unnumbered.push({ index: null, text: chunk.trim() })
    }
    parts.splice(0, parts.length, ...unnumbered)
  }
  const warnings: string[] = []
  if (stack.length > 0) {
    warnings.push('括號未閉合')
  }
  const senses = parts.map((part, position) => {
    const senseIndex = part.index ?? position + 1
    if (!part.text) warnings.push(`義項 ${senseIndex} 沒有內容`)
    if (
      part.index !== null &&
      parts.slice(0, position).some((previous) => previous.index === part.index)
    )
      warnings.push(`義項編號 ${senseIndex} 重複`)
    if (part.index !== null && senseIndex !== position + 1)
      warnings.push(`義項編號 ${senseIndex} 與順序 ${position + 1} 不一致`)
    return { index: senseIndex, text: part.text }
  })
  return { senses, warnings }
}

export function parseFaanjyutSenseReferences(raw: string): number[] {
  const references = Array.from(raw).flatMap((character) => {
    const code = character.codePointAt(0)!
    if (code >= 0x2460 && code <= 0x2473) return [code - 0x2460 + 1]
    if (code >= 0x3251 && code <= 0x325f) return [code - 0x3251 + 21]
    if (code >= 0x32b1 && code <= 0x32bf) return [code - 0x32b1 + 36]
    return []
  })
  return [...new Set(references)]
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
