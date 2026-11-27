import type { Entry } from '~/types'

/**
 * 檢測鍵盤事件是否處於輸入法（IME）組合輸入中（含 Safari compositionend 後 keyCode 229）。
 */
export function isImeComposing(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229
}

/**
 * 將詞條主詞頭與異形詞格式化為單行編輯字串：`主詞頭 [異形1; 異形2]`。
 */
export function formatHeadwordWithVariants(entry: Pick<Entry, 'headword' | 'text'>): string {
  const hw = entry.headword
  const main = hw?.display || entry.text || ''
  const variants = (hw?.variants || []).map(v => v.trim()).filter(Boolean)
  if (!main) return ''
  if (!variants.length) return main
  return `${main} [${variants.join('; ')}]`
}

/**
 * 解析單行詞頭編輯字串 `主詞頭 [異形1; 異形2]`，返回主詞頭與去重異形詞陣列。
 */
export function parseHeadwordWithVariants(value: string): { main: string; variants: string[] } {
  const raw = (value || '').trim()
  let outside = raw
  let inside = ''
  const bracketMatch = raw.match(/^(.*?)(?:[\[\uFF3B](.*)[\]\uFF3D])\s*$/)
  if (bracketMatch) {
    outside = (bracketMatch[1] || '').trim()
    inside = (bracketMatch[2] || '').trim()
  }
  const main = outside.trim()
  const variants = inside
    ? [...new Set(inside.split(/[;,，；]/).map(token => token.trim()).filter(token => token && token !== main))]
    : []
  return { main, variants }
}

/**
 * 將詞條粵拼陣列格式化為單行編輯字串（分號分隔）。
 */
export function formatJyutpingReadings(entry: Pick<Entry, 'phonetic' | 'phoneticNotation'>): string {
  const arr = entry.phonetic?.jyutping
  if (Array.isArray(arr) && arr.length > 0) {
    return arr.map(s => (s || '').trim()).filter(Boolean).join('; ')
  }
  return entry.phoneticNotation || ''
}

/**
 * 解析單行粵拼輸入（支援中英文逗號、分號分隔）。
 */
export function parseJyutpingReadings(value: string): string[] {
  return (value || '').trim().split(/[;,，；]/).map(s => s.trim()).filter(Boolean)
}
