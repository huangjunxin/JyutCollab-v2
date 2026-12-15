import { collectSenseIssues, normalizeDefinition } from './faanjyut-senses'
import { isValidTheme, type ThemeValues } from './faanjyut-theme'

export const reviewGroups = {
  meta: '核心資料',
  theme: '詞場',
  domestic: '方音',
  external: '域外材料',
}

export type ReviewField = {
  id: string
  label: string
  letter?: string
  group: keyof typeof reviewGroups
  source: string
  target: string
}
export type RowValues = Record<string, string>

export function reviewRowValues(fields: ReviewField[], values: RowValues, newValues?: RowValues) {
  const definition = fields.find((field) => field.letter === 'CZ')
  const themeFields = fields.filter((field) => field.group === 'theme')
  const errors: string[] = []
  const issues = new Map<string, { id: string; message: string; side: 'left' | 'right' }>()
  function check(input: RowValues, side: 'left' | 'right', name: string) {
    const theme: ThemeValues = { DI: '', DJ: '', DK: '' }
    const cells = []
    for (const field of fields) {
      const value = input[field.id]?.trim()
      if (value === undefined) {
        errors.push(`${name}缺少「${field.label}」的結果`)
        continue
      }
      if (field.group === 'theme') theme[field.letter as keyof ThemeValues] = value
      const meta = field.group === 'meta' || field.group === 'theme'
      if (meta && value === '_' && field.source !== '_' && field.target !== '_') {
        errors.push(`${field.label}不適用「無此詞」`)
      }
      if (value.length > (meta ? 5000 : 500) && value !== field.source && value !== field.target) {
        errors.push(`${name}「${field.label}」內容過長`)
      }
      if (value && field !== definition) cells.push({ field, raw: value })
    }
    const sameTheme = (key: 'source' | 'target') =>
      themeFields.every((field) => input[field.id] === field[key])
    if (newValues && !sameTheme('source') && themeFields.some((field) => input[field.id])) {
      errors.push('請整組分配詞場')
    } else if (!sameTheme('source') && !sameTheme('target') && !isValidTheme(theme)) {
      errors.push(`${name}詞場層級不一致`)
    }
    const text = normalizeDefinition(definition && input[definition.id] || '')
    if (newValues && !text) errors.push(`請填寫${name}釋義`)
    const origins = newValues ? ['source'] as const : ['source', 'target'] as const
    for (const origin of origins) {
      const references = cells.map(({ field, raw }) => ({
        id: field.id, raw, label: field.label, previousRaw: field[origin],
      }))
      for (const issue of collectSenseIssues(text, references, definition?.[origin], !newValues)) {
        const message = `${name} · ${issue.message}`
        const id = issue.id ?? definition?.id ?? ''
        issues.set(`${id}:${message}`, { id, message, side })
      }
    }
  }
  check(values, 'left', newValues ? '原行' : '合併後')
  if (newValues) check(newValues, 'right', '新行')
  return { errors, issues: [...issues.values()] }
}
