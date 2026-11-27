import { z } from 'zod'
import { ADVANCED_FILTER_FIELDS } from '~/utils/entriesTableConstants'
import {
  compileAdvancedRegex,
  parseAdvancedFormula,
  type AdvancedFilterFieldKey,
  type FormulaNode
} from '~/utils/entriesAdvancedFilter'
import { ENTRIES_SHARED_VIEW_VERSION, type EntriesSharedViewState } from '~/utils/entriesSharedView'
import type { AdvancedFilterRegexConditionPayload } from '~/composables/useEntriesAdvancedFilters'

const MAX_FORMULA_LENGTH = 1000
const MAX_FORMULA_PAREN_DEPTH = 32
const MAX_FORMULA_TOKENS = 500
const MAX_REGEX_PATTERN_LENGTH = 200
const MAX_REGEX_ROWS = 20
const MAX_RULES = 50
const MAX_RULE_NAME_LENGTH = 100
const MAX_TARGET_FIELDS = 20

const FIELD_VALUES = ADVANCED_FILTER_FIELDS as unknown as [AdvancedFilterFieldKey, ...AdvancedFilterFieldKey[]]
const RULE_KIND_VALUES = ['formatting', 'validation'] as const
const CONDITION_KIND_VALUES = ['formula', 'regex'] as const
const STYLE_PRESET_VALUES = ['green', 'blue', 'purple', 'amber'] as const
const REGEX_FIELD_VALUES = ['any', ...ADVANCED_FILTER_FIELDS] as const

const fieldSchema = z.enum(FIELD_VALUES)
const regexFieldSchema = z.enum(REGEX_FIELD_VALUES)
const ruleKindSchema = z.enum(RULE_KIND_VALUES)
const conditionKindSchema = z.enum(CONDITION_KIND_VALUES)
const colorHexSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const flagsSchema = z.string().max(10)
const patternSchema = z.string().max(MAX_REGEX_PATTERN_LENGTH)
const formulaTextSchema = z.string().max(MAX_FORMULA_LENGTH)

const regexConditionSchema = z.strictObject({
  field: regexFieldSchema,
  pattern: patternSchema,
  flags: flagsSchema
})

const filterFormulaSchema = z.strictObject({
  input: formulaTextSchema,
  applied: formulaTextSchema
})

const canonicalFilterStateSchema = z.strictObject({
  formula: filterFormulaSchema,
  regexRows: z.array(regexConditionSchema).max(MAX_REGEX_ROWS),
  appliedRegexRows: z.array(regexConditionSchema).max(MAX_REGEX_ROWS)
})

const singleRegexFilterStateSchema = z.strictObject({
  formula: filterFormulaSchema,
  regex: z.strictObject({
    field: regexFieldSchema,
    pattern: patternSchema,
    flags: flagsSchema,
    applied: regexConditionSchema
  })
})

const legacyFilterStateSchema = z.strictObject({
  formula: filterFormulaSchema,
  globalRegex: z.strictObject({
    enabled: z.boolean(),
    input: patternSchema,
    applied: patternSchema,
    flags: flagsSchema
  }),
  columnRegex: z.strictObject({
    field: z.union([z.literal(''), fieldSchema]),
    pattern: patternSchema,
    flags: flagsSchema
  })
})

const viewModeSchema = z.enum(['flat', 'aggregated', 'lexeme'])

const savedViewStateEnvelopeSchema = z.strictObject({
  version: z.literal(ENTRIES_SHARED_VIEW_VERSION),
  viewMode: viewModeSchema.optional(),
  filters: z.unknown(),
  rules: z.array(z.strictObject({
    name: z.string().max(MAX_RULE_NAME_LENGTH),
    kind: ruleKindSchema,
    enabled: z.boolean(),
    targetFields: z.array(fieldSchema).max(MAX_TARGET_FIELDS),
    condition: z.strictObject({
      kind: conditionKindSchema,
      formula: formulaTextSchema,
      regex: z.strictObject({
        pattern: patternSchema,
        flags: flagsSchema,
        field: regexFieldSchema
      })
    }),
    stylePreset: z.enum(STYLE_PRESET_VALUES),
    colorHex: colorHexSchema
  })).max(MAX_RULES)
})

/**
 * 靜態檢測災難性回溯（ReDoS）風險：
 * - 禁止反向引用（\1..\9, \k<...>）
 * - 禁止重複量詞巢狀（如 (a+)+、(a{1,10})+、((a)+)+）
 * - 禁止含分支選擇的重複群組（如 (a|a)+、([a-z]|a)+）
 * - 限制群組深度、量詞總數、過大量詞範圍及連續萬用字元重複
 */
function isSafeRegexPattern(pattern: string): boolean {
  if (pattern.length > MAX_REGEX_PATTERN_LENGTH) return false

  // 結構化掃描群組與量詞（正確跳過轉義字元與字元集 [...]）
  interface GroupFrame {
    hasQuantifier: boolean
    hasAlternation: boolean
    isLookaround: boolean
  }

  const stack: GroupFrame[] = [{ hasQuantifier: false, hasAlternation: false, isLookaround: false }]
  let inCharClass = false
  let totalQuantifiers = 0
  let consecutiveUnboundedWildcards = 0

  const readQuantifier = (startIdx: number): { endIdx: number; repeatsMultiple: boolean; unbounded: boolean } | null => {
    const ch = pattern[startIdx]
    if (ch === '+' || ch === '*') {
      let endIdx = startIdx + 1
      if (pattern[endIdx] === '?') endIdx++
      return { endIdx, repeatsMultiple: true, unbounded: true }
    }
    if (ch === '?') {
      let endIdx = startIdx + 1
      if (pattern[endIdx] === '?') endIdx++
      return { endIdx, repeatsMultiple: false, unbounded: false }
    }
    if (ch === '{') {
      const m = pattern.slice(startIdx).match(/^\{(\d+)(?:,(\d*))?\}\??/)
      if (!m) return null
      const min = Number(m[1])
      const maxStr = m[2]
      if (min > 100) return { endIdx: -1, repeatsMultiple: true, unbounded: true }
      if (maxStr === undefined) {
        return { endIdx: startIdx + m[0].length, repeatsMultiple: min > 1, unbounded: false }
      }
      if (maxStr === '') {
        return { endIdx: startIdx + m[0].length, repeatsMultiple: true, unbounded: true }
      }
      const max = Number(maxStr)
      if (max > 100 || max < min) return { endIdx: -1, repeatsMultiple: true, unbounded: true }
      return { endIdx: startIdx + m[0].length, repeatsMultiple: max > 1, unbounded: false }
    }
    return null
  }

  const consumeAtomQuantifier = (afterAtomIdx: number, isWildcard: boolean): number => {
    const q = readQuantifier(afterAtomIdx)
    if (!q) {
      consecutiveUnboundedWildcards = 0
      return afterAtomIdx
    }
    if (q.endIdx === -1) return -1
    totalQuantifiers++
    if (totalQuantifiers > 10) return -1
    if (q.repeatsMultiple) {
      stack[stack.length - 1]!.hasQuantifier = true
    }
    if (isWildcard && q.unbounded) {
      consecutiveUnboundedWildcards++
      if (consecutiveUnboundedWildcards > 1) return -1
    } else {
      consecutiveUnboundedWildcards = 0
    }
    return q.endIdx
  }

  let i = 0
  while (i < pattern.length) {
    const ch = pattern[i]

    if (ch === '\\') {
      const next = pattern[i + 1]
      if (!next) return false
      if (inCharClass) {
        i += 2
        continue
      }
      // 禁止反向引用（\1..\9, \k<...>）
      if (/[1-9]/.test(next) || next === 'k') {
        return false
      }
      // 計算轉義原子的結束位置（含 \p{...} / \P{...} / \u{...} / \xHH / \uHHHH）
      let atomEnd = i + 2
      if ((next === 'p' || next === 'P' || next === 'u') && pattern[atomEnd] === '{') {
        const closeBrace = pattern.indexOf('}', atomEnd + 1)
        if (closeBrace === -1) return false
        atomEnd = closeBrace + 1
      } else if (next === 'x') {
        atomEnd = Math.min(pattern.length, i + 4)
      } else if (next === 'u') {
        atomEnd = Math.min(pattern.length, i + 6)
      }
      const nextIdx = consumeAtomQuantifier(atomEnd, false)
      if (nextIdx === -1) return false
      i = nextIdx
      continue
    }

    if (inCharClass) {
      if (ch === ']') {
        inCharClass = false
        const nextIdx = consumeAtomQuantifier(i + 1, false)
        if (nextIdx === -1) return false
        i = nextIdx
        continue
      }
      i++
      continue
    }

    if (ch === '[') {
      inCharClass = true
      consecutiveUnboundedWildcards = 0
      i++
      continue
    }

    if (ch === '(') {
      if (stack.length > 8) return false
      const rest = pattern.slice(i + 1)
      let isLookaround = false
      let advance = 1
      if (rest.startsWith('?<=') || rest.startsWith('?<!')) {
        isLookaround = true
        advance = 4
      } else if (rest.startsWith('?=') || rest.startsWith('?!')) {
        isLookaround = true
        advance = 3
      } else if (rest.startsWith('?:')) {
        advance = 3
      } else if (rest.startsWith('?<')) {
        const closeAngle = rest.indexOf('>', 2)
        if (closeAngle === -1) return false
        advance = closeAngle + 2
      }
      stack.push({ hasQuantifier: false, hasAlternation: false, isLookaround })
      consecutiveUnboundedWildcards = 0
      i += advance
      continue
    }

    if (ch === ')') {
      if (stack.length <= 1) return false
      const closed = stack.pop()!
      const parent = stack[stack.length - 1]!
      const q = readQuantifier(i + 1)
      if (q) {
        if (q.endIdx === -1) return false
        totalQuantifiers++
        if (totalQuantifiers > 10) return false
        if (q.repeatsMultiple) {
          // 被重複的群組內不得再含重複量詞、分支或 lookaround
          if (closed.hasQuantifier || closed.hasAlternation || closed.isLookaround) {
            return false
          }
          parent.hasQuantifier = true
        } else if (closed.hasQuantifier) {
          parent.hasQuantifier = true
        }
        i = q.endIdx
        continue
      }
      if (closed.hasQuantifier) parent.hasQuantifier = true
      i++
      continue
    }

    if (ch === '|') {
      stack[stack.length - 1]!.hasAlternation = true
      consecutiveUnboundedWildcards = 0
      i++
      continue
    }

    // 單一原子後的量詞
    const nextIdx = consumeAtomQuantifier(i + 1, ch === '.')
    if (nextIdx === -1) return false
    i = nextIdx
  }

  return stack.length === 1 && !inCharClass
}

function validateRegex(pattern: string, flags: string): string | null {
  const trimmed = pattern.trim()
  if (!trimmed) return null
  if (!/^[imu]*$/.test(flags) || new Set(flags).size !== flags.length) {
    return '無效的正則旗標'
  }
  if (!isSafeRegexPattern(trimmed)) {
    return '正則表達式存在回溯風險，請簡化重複或分支條件'
  }
  const compiled = compileAdvancedRegex(trimmed, flags)
  return compiled.ok ? null : compiled.error.message
}

/**
 * 在交給遞迴下降 FormulaParser 前先檢查括號深度與 Token 數量，杜絕深層括號造成伺服器堆疊溢位。
 */
function checkFormulaComplexity(formula: string): string | null {
  if (formula.length > MAX_FORMULA_LENGTH) return '公式過長'
  let depth = 0
  let maxDepth = 0
  let tokenCount = 0
  let inString = false

  for (let i = 0; i < formula.length; i++) {
    const ch = formula[i]
    if (inString) {
      if (ch === '\\' && i + 1 < formula.length) {
        i++
        continue
      }
      if (ch === '"') inString = false
      continue
    }

    if (ch === '"') {
      inString = true
      tokenCount++
      continue
    }
    if (ch === '(') {
      depth++
      if (depth > maxDepth) maxDepth = depth
      if (maxDepth > MAX_FORMULA_PAREN_DEPTH) return '公式括號巢狀過深'
      tokenCount++
      continue
    }
    if (ch === ')') {
      depth--
      if (depth < 0) return '公式括號不匹配'
      tokenCount++
      continue
    }
    if (ch === ',' || ch === '=' || ch === '<' || ch === '>') {
      tokenCount++
    } else if (ch && !/\s/.test(ch) && (i === 0 || /[\s(),=<>"]/.test(formula[i - 1] || ''))) {
      tokenCount++
    }
    if (tokenCount > MAX_FORMULA_TOKENS) return '公式過於複雜'
  }

  if (inString || depth !== 0) return '公式語法未閉合'
  return null
}

function validateFormulaAst(node: FormulaNode, depth = 0): string | null {
  if (depth > MAX_FORMULA_PAREN_DEPTH) return '公式巢狀過深'
  if (node.type === 'comparison') {
    return validateFormulaAst(node.left, depth + 1) ?? validateFormulaAst(node.right, depth + 1)
  }
  if (node.type === 'call') {
    if (node.name === 'REGEXMATCH') {
      const patternArg = node.args[1]
      const flagsArg = node.args[2]
      if (!patternArg || patternArg.type !== 'literal' || typeof patternArg.value !== 'string') {
        return 'REGEXMATCH 的正則參數必須為靜態字串'
      }
      const flags = flagsArg
        ? (flagsArg.type === 'literal' && typeof flagsArg.value === 'string' ? flagsArg.value : null)
        : 'i'
      if (flags === null) {
        return 'REGEXMATCH 的旗標參數必須為靜態字串'
      }
      const regexErr = validateRegex(patternArg.value, flags)
      if (regexErr) return regexErr
    }
    for (const arg of node.args) {
      const err = validateFormulaAst(arg, depth + 1)
      if (err) return err
    }
  }
  return null
}

function validateFormula(formula: string): string | null {
  if (!formula.trim()) return null
  const complexityErr = checkFormulaComplexity(formula)
  if (complexityErr) return complexityErr
  const parsed = parseAdvancedFormula(formula)
  if (!parsed.ok) return parsed.error.message
  return validateFormulaAst(parsed.ast)
}

function cloneRegexRow(row: AdvancedFilterRegexConditionPayload): AdvancedFilterRegexConditionPayload {
  return {
    field: row.field,
    pattern: row.pattern,
    flags: row.flags
  }
}

function normalizeFilters(filters: unknown): EntriesSharedViewState['filters'] | null {
  const canonical = canonicalFilterStateSchema.safeParse(filters)
  if (canonical.success) {
    return {
      formula: { ...canonical.data.formula },
      regexRows: canonical.data.regexRows.map(cloneRegexRow),
      appliedRegexRows: canonical.data.appliedRegexRows.map(cloneRegexRow)
    }
  }

  const single = singleRegexFilterStateSchema.safeParse(filters)
  if (single.success) {
    return {
      formula: { ...single.data.formula },
      regexRows: [cloneRegexRow(single.data.regex)],
      appliedRegexRows: single.data.regex.applied.pattern.trim() ? [cloneRegexRow(single.data.regex.applied)] : []
    }
  }

  const legacy = legacyFilterStateSchema.safeParse(filters)
  if (legacy.success) {
    const regexRows: AdvancedFilterRegexConditionPayload[] = []
    const appliedRegexRows: AdvancedFilterRegexConditionPayload[] = []
    const col = legacy.data.columnRegex
    const glob = legacy.data.globalRegex

    if (col.field && col.pattern) {
      const row = { field: col.field, pattern: col.pattern, flags: col.flags }
      regexRows.push(row)
      appliedRegexRows.push(row)
    } else if (glob.enabled && glob.applied) {
      const row = { field: 'any' as const, pattern: glob.applied, flags: glob.flags }
      regexRows.push(row)
      appliedRegexRows.push(row)
    } else if (glob.input) {
      regexRows.push({ field: 'any', pattern: glob.input, flags: glob.flags })
    }

    return {
      formula: { ...legacy.data.formula },
      regexRows,
      appliedRegexRows
    }
  }

  return null
}

function validateRegexRows(rows: AdvancedFilterRegexConditionPayload[]): string | null {
  for (const row of rows) {
    const error = validateRegex(row.pattern, row.flags)
    if (error) return error
  }
  return null
}

function throwInvalidSavedViewState(): never {
  throw createError({
    statusCode: 400,
    message: '分享視圖資料格式無效，無法安全還原。'
  })
}

export function validateSavedViewState(state: unknown): EntriesSharedViewState {
  const parsed = savedViewStateEnvelopeSchema.safeParse(state)
  if (!parsed.success) throwInvalidSavedViewState()

  const data = parsed.data
  const filters = normalizeFilters(data.filters)
  if (!filters) throwInvalidSavedViewState()

  const formulaError = validateFormula(filters.formula.input) ?? validateFormula(filters.formula.applied)
  const regexError = validateRegexRows(filters.regexRows) ?? validateRegexRows(filters.appliedRegexRows)

  if (formulaError || regexError) throwInvalidSavedViewState()

  for (const rule of data.rules) {
    const error = rule.condition.kind === 'formula'
      ? validateFormula(rule.condition.formula)
      : validateRegex(rule.condition.regex.pattern, rule.condition.regex.flags)

    if (error) throwInvalidSavedViewState()
  }

  return {
    version: ENTRIES_SHARED_VIEW_VERSION,
    ...(data.viewMode ? { viewMode: data.viewMode } : {}),
    filters,
    rules: data.rules.map(rule => ({
      name: rule.name,
      kind: rule.kind,
      enabled: rule.enabled,
      targetFields: [...rule.targetFields],
      condition: {
        kind: rule.condition.kind,
        formula: rule.condition.formula,
        regex: {
          pattern: rule.condition.regex.pattern,
          flags: rule.condition.regex.flags,
          field: rule.condition.regex.field
        }
      },
      stylePreset: rule.stylePreset,
      colorHex: rule.colorHex
    }))
  }
}
