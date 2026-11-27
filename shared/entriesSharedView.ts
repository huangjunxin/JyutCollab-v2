/**
 * 分享視圖與 SavedView 前後端共用契約、Schema 與純規範化函數
 */
import { z } from 'zod'
import { ADVANCED_FILTER_FIELDS } from './entriesTableConstants'
import {
  ADVANCED_FORMULA_MAX_LENGTH,
  ADVANCED_FORMULA_MAX_PAREN_DEPTH,
  ADVANCED_REGEX_MAX_PATTERN_LENGTH,
  compileAdvancedRegex,
  parseAdvancedFormula,
  type AdvancedFilterFieldKey,
  type AdvancedFilterRegexConditionPayload,
  type FormulaNode
} from './entriesAdvancedFilter'

export const ENTRIES_SHARED_VIEW_VERSION = 1
export const ENTRIES_SHARED_VIEW_QUERY_PARAM = 'view'
export const ENTRIES_SHARED_VIEW_MAX_ENCODED_LENGTH = 6000

export const SAVED_VIEW_LIMITS = {
  maxFormulaLength: ADVANCED_FORMULA_MAX_LENGTH,
  maxFormulaParenDepth: ADVANCED_FORMULA_MAX_PAREN_DEPTH,
  maxRegexPatternLength: ADVANCED_REGEX_MAX_PATTERN_LENGTH,
  maxFlagsLength: 10,
  maxRegexRows: 20,
  maxRules: 50,
  maxRuleNameLength: 100,
  maxTargetFields: 20
} as const

export type OverlayRuleKind = 'formatting' | 'validation'
export type OverlayConditionKind = 'formula' | 'regex'
export type OverlayStylePreset = 'green' | 'blue' | 'purple' | 'amber'
export type OverlayRegexField = AdvancedFilterFieldKey | 'any'

export interface EntriesRuleCondition {
  kind: OverlayConditionKind
  formula: string
  regex: {
    pattern: string
    flags: string
    field: OverlayRegexField
  }
}

export interface EntriesRuleDraft {
  name: string
  kind: OverlayRuleKind
  enabled: boolean
  targetFields: AdvancedFilterFieldKey[]
  condition: EntriesRuleCondition
  stylePreset: OverlayStylePreset
  colorHex: string
}

export type EntriesSharedViewMode = 'flat' | 'aggregated' | 'lexeme'
export type EntriesSharedViewRule = EntriesRuleDraft

export interface EntriesSharedViewAdvancedFilterState {
  formula: {
    input: string
    applied: string
  }
  regexRows: AdvancedFilterRegexConditionPayload[]
  appliedRegexRows: AdvancedFilterRegexConditionPayload[]
}

export interface EntriesSharedViewState {
  version: typeof ENTRIES_SHARED_VIEW_VERSION
  viewMode?: EntriesSharedViewMode
  filters: EntriesSharedViewAdvancedFilterState
  rules: EntriesSharedViewRule[]
}

export const FIELD_VALUES = ADVANCED_FILTER_FIELDS as unknown as [AdvancedFilterFieldKey, ...AdvancedFilterFieldKey[]]
export const RULE_KIND_VALUES = ['formatting', 'validation'] as const
export const CONDITION_KIND_VALUES = ['formula', 'regex'] as const
export const STYLE_PRESET_VALUES = ['green', 'blue', 'purple', 'amber'] as const
export const REGEX_FIELD_VALUES = ['any', ...ADVANCED_FILTER_FIELDS] as const
export const VIEW_MODE_VALUES = ['flat', 'aggregated', 'lexeme'] as const

export function createSavedViewFilterSchemas(bounded: boolean) {
  const fieldSchema = z.enum(FIELD_VALUES)
  const regexFieldSchema = z.enum(REGEX_FIELD_VALUES)
  const ruleKindSchema = z.enum(RULE_KIND_VALUES)
  const conditionKindSchema = z.enum(CONDITION_KIND_VALUES)
  const colorHexSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/)
  const flagsSchema = bounded ? z.string().max(SAVED_VIEW_LIMITS.maxFlagsLength) : z.string()
  const patternSchema = bounded ? z.string().max(SAVED_VIEW_LIMITS.maxRegexPatternLength) : z.string()
  const formulaTextSchema = bounded ? z.string().max(SAVED_VIEW_LIMITS.maxFormulaLength) : z.string()

  const regexConditionSchema = z.strictObject({
    field: regexFieldSchema,
    pattern: patternSchema,
    flags: flagsSchema
  })

  const filterFormulaSchema = z.strictObject({
    input: formulaTextSchema,
    applied: formulaTextSchema
  })

  const regexRowsSchema = bounded
    ? z.array(regexConditionSchema).max(SAVED_VIEW_LIMITS.maxRegexRows)
    : z.array(regexConditionSchema)

  const canonicalFilterStateSchema = z.strictObject({
    formula: filterFormulaSchema,
    regexRows: regexRowsSchema,
    appliedRegexRows: regexRowsSchema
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

  const targetFieldsSchema = bounded
    ? z.array(fieldSchema).max(SAVED_VIEW_LIMITS.maxTargetFields)
    : z.array(fieldSchema)

  const ruleSchema = z.strictObject({
    name: bounded ? z.string().max(SAVED_VIEW_LIMITS.maxRuleNameLength) : z.string(),
    kind: ruleKindSchema,
    enabled: z.boolean(),
    targetFields: targetFieldsSchema,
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
  })

  const viewModeSchema = z.enum(VIEW_MODE_VALUES)

  const envelopeSchema = z.strictObject({
    version: z.literal(ENTRIES_SHARED_VIEW_VERSION),
    viewMode: viewModeSchema.optional(),
    filters: z.unknown(),
    rules: bounded ? z.array(ruleSchema).max(SAVED_VIEW_LIMITS.maxRules) : z.array(ruleSchema)
  })

  return {
    canonicalFilterStateSchema,
    singleRegexFilterStateSchema,
    legacyFilterStateSchema,
    envelopeSchema
  }
}

export function cloneRegexRow(row: AdvancedFilterRegexConditionPayload): AdvancedFilterRegexConditionPayload {
  return {
    field: row.field,
    pattern: row.pattern,
    flags: row.flags
  }
}

export function normalizeSavedViewFilterState(
  filters: unknown,
  schemas: Pick<
    ReturnType<typeof createSavedViewFilterSchemas>,
    'canonicalFilterStateSchema' | 'singleRegexFilterStateSchema' | 'legacyFilterStateSchema'
  >
): EntriesSharedViewAdvancedFilterState | null {
  const canonical = schemas.canonicalFilterStateSchema.safeParse(filters)
  if (canonical.success) {
    return {
      formula: { ...canonical.data.formula },
      regexRows: canonical.data.regexRows.map(cloneRegexRow),
      appliedRegexRows: canonical.data.appliedRegexRows.map(cloneRegexRow)
    }
  }

  const single = schemas.singleRegexFilterStateSchema.safeParse(filters)
  if (single.success) {
    return {
      formula: { ...single.data.formula },
      regexRows: [cloneRegexRow(single.data.regex)],
      appliedRegexRows: single.data.regex.applied.pattern.trim() ? [cloneRegexRow(single.data.regex.applied)] : []
    }
  }

  const legacy = schemas.legacyFilterStateSchema.safeParse(filters)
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

export function validateSavedViewRegex(pattern: string, flags: string): string | null {
  const trimmed = pattern.trim()
  if (!trimmed) return null
  const compiled = compileAdvancedRegex(trimmed, flags)
  return compiled.ok ? null : compiled.error.message
}

function validateFormulaAst(node: FormulaNode, depth = 0): string | null {
  if (depth > SAVED_VIEW_LIMITS.maxFormulaParenDepth) return '公式巢狀過深'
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
      const regexErr = validateSavedViewRegex(patternArg.value, flags)
      if (regexErr) return regexErr
    }
    for (const arg of node.args) {
      const err = validateFormulaAst(arg, depth + 1)
      if (err) return err
    }
  }
  return null
}

export function validateSavedViewFormula(formula: string): string | null {
  if (!formula.trim()) return null
  const parsed = parseAdvancedFormula(formula)
  if (!parsed.ok) return parsed.error.message
  return validateFormulaAst(parsed.ast)
}
