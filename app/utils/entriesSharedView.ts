import { z } from 'zod'
import { ADVANCED_FILTER_FIELDS } from '~shared/entriesTableConstants'
import { compileAdvancedRegex, parseAdvancedFormula, type AdvancedFilterFieldKey, type AdvancedFilterRegexConditionPayload } from '~/utils/entriesAdvancedFilter'
import {
  ENTRIES_SHARED_VIEW_QUERY_PARAM,
  ENTRIES_SHARED_VIEW_MAX_ENCODED_LENGTH,
  RULE_KIND_VALUES,
  CONDITION_KIND_VALUES,
  VIEW_MODE_VALUES,
  createSavedViewFilterSchemas,
  cloneRegexRow,
  normalizeSavedViewFilterState,
  type EntriesSharedViewAdvancedFilterState,
  type EntriesSharedViewRule,
  type EntriesSharedViewMode,
  type EntriesSharedViewState
} from '~shared/entriesSharedView'

export const ENTRIES_SHARED_VIEW_VERSION = 1
export {
  ENTRIES_SHARED_VIEW_QUERY_PARAM,
  ENTRIES_SHARED_VIEW_MAX_ENCODED_LENGTH
}
export type {
  EntriesSharedViewAdvancedFilterState,
  EntriesSharedViewRule,
  EntriesSharedViewMode,
  EntriesSharedViewState
}

export type EntriesSharedViewDecodeCode =
  | 'missing_payload'
  | 'decode_failed'
  | 'schema_mismatch'
  | 'unsupported_field'
  | 'unsupported_rule_kind'
  | 'unsupported_condition_kind'
  | 'unsupported_version'
  | 'too_old_version'
  | 'too_large'
  | 'invalid_formula'
  | 'invalid_regex'

export type EntriesSharedViewDecodeResult =
  | { ok: true; data: EntriesSharedViewState }
  | { ok: false; reason: string; code: EntriesSharedViewDecodeCode }

export interface EntriesSharedViewSummary {
  filterCount: number
  ruleCount: number
  message: string
}

const sharedSchemas = createSavedViewFilterSchemas(false)
const viewModeSchema = z.enum(VIEW_MODE_VALUES)
const sharedViewEnvelopeSchema = sharedSchemas.envelopeSchema.extend({
  viewMode: viewModeSchema.optional()
})

const baseSharedViewSchema = z.strictObject({
  version: z.number()
}).passthrough()

function createDecodeError(code: EntriesSharedViewDecodeCode, detail?: string): EntriesSharedViewDecodeResult {
  const reasons: Record<EntriesSharedViewDecodeCode, string> = {
    missing_payload: '分享視圖資料不存在。',
    decode_failed: '分享視圖資料無法解碼。',
    schema_mismatch: '分享視圖資料格式無效，無法安全還原。',
    unsupported_field: detail ? `分享視圖包含未支援欄位：${detail}。` : '分享視圖資料格式無效，無法安全還原。',
    unsupported_rule_kind: detail ? `分享視圖包含未支援規則類型：${detail}。` : '分享視圖資料格式無效，無法安全還原。',
    unsupported_condition_kind: detail ? `分享視圖包含未支援條件模式：${detail}。` : '分享視圖資料格式無效，無法安全還原。',
    unsupported_version: '此分享視圖版本未受支援。',
    too_old_version: '此分享視圖版本太舊，無法安全還原。',
    too_large: '分享視圖資料太長，無法安全還原。',
    invalid_formula: detail ? `分享視圖中的公式無法套用：${detail}` : '分享視圖資料格式無效，無法安全還原。',
    invalid_regex: detail ? `分享視圖中的正則表達式無法套用：${detail}` : '分享視圖資料格式無效，無法安全還原。'
  }

  return { ok: false, code, reason: reasons[code] }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSupportedField(value: unknown): value is AdvancedFilterFieldKey {
  return typeof value === 'string' && ADVANCED_FILTER_FIELDS.includes(value as AdvancedFilterFieldKey)
}

function normalizeState(state: { version: number; viewMode?: EntriesSharedViewMode; filters: unknown; rules: EntriesSharedViewRule[] }): EntriesSharedViewState | null {
  const filters = normalizeSavedViewFilterState(state.filters, sharedSchemas)
  if (!filters) return null

  return {
    version: ENTRIES_SHARED_VIEW_VERSION,
    ...(state.viewMode ? { viewMode: state.viewMode } : {}),
    filters: {
      formula: {
        input: filters.formula.input,
        applied: filters.formula.applied
      },
      regexRows: filters.regexRows.map(cloneRegexRow),
      appliedRegexRows: filters.appliedRegexRows.map(cloneRegexRow)
    },
    rules: state.rules.map(rule => ({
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

function encodeUtf8Base64Url(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value))
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function decodeUtf8Base64Url(encoded: string): unknown {
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) throw new Error('invalid-base64url')
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - encoded.length % 4) % 4)
  const binary = atob(padded)
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0))
  return JSON.parse(new TextDecoder().decode(bytes))
}

function checkRegexField(value: unknown): EntriesSharedViewDecodeResult | null {
  if (typeof value === 'string' && value !== 'any' && value !== '' && !isSupportedField(value)) return createDecodeError('unsupported_field', value)
  return null
}

function findUnsupportedSemanticValue(payload: unknown): EntriesSharedViewDecodeResult | null {
  if (!isPlainObject(payload)) return null

  const filters = payload.filters
  if (isPlainObject(filters)) {
    for (const key of ['regexRows', 'appliedRegexRows']) {
      const rows = filters[key]
      if (Array.isArray(rows)) {
        for (const row of rows) {
          if (!isPlainObject(row)) continue
          const error = checkRegexField(row.field)
          if (error) return error
        }
      }
    }

    const regex = filters.regex
    if (isPlainObject(regex)) {
      const fieldError = checkRegexField(regex.field)
      if (fieldError) return fieldError
      if (isPlainObject(regex.applied)) {
        const appliedFieldError = checkRegexField(regex.applied.field)
        if (appliedFieldError) return appliedFieldError
      }
    }

    const columnRegex = filters.columnRegex
    if (isPlainObject(columnRegex)) {
      const fieldError = checkRegexField(columnRegex.field)
      if (fieldError) return fieldError
    }
  }

  const rules = payload.rules
  if (!Array.isArray(rules)) return null
  for (const rule of rules) {
    if (!isPlainObject(rule)) continue
    if (typeof rule.kind === 'string' && !RULE_KIND_VALUES.includes(rule.kind as any)) return createDecodeError('unsupported_rule_kind', rule.kind)
    const condition = rule.condition
    if (isPlainObject(condition)) {
      if (typeof condition.kind === 'string' && !CONDITION_KIND_VALUES.includes(condition.kind as any)) return createDecodeError('unsupported_condition_kind', condition.kind)
      const regex = condition.regex
      if (isPlainObject(regex)) {
        const fieldError = checkRegexField(regex.field)
        if (fieldError) return fieldError
      }
    }
    const targetFields = rule.targetFields
    if (Array.isArray(targetFields)) {
      const unsupported = targetFields.find(field => typeof field === 'string' && !isSupportedField(field))
      if (typeof unsupported === 'string') return createDecodeError('unsupported_field', unsupported)
    }
  }

  return null
}

function validateFormula(formula: string): EntriesSharedViewDecodeResult | null {
  if (!formula.trim()) return null
  const parsed = parseAdvancedFormula(formula)
  if (!parsed.ok) return createDecodeError('invalid_formula', parsed.error.message)
  return null
}

function validateRegex(pattern: string, flags: string): EntriesSharedViewDecodeResult | null {
  if (!pattern.trim()) return null
  const compiled = compileAdvancedRegex(pattern, flags)
  if (!compiled.ok) return createDecodeError('invalid_regex', compiled.error.message)
  return null
}

function validateRegexRows(rows: AdvancedFilterRegexConditionPayload[]): EntriesSharedViewDecodeResult | null {
  for (const row of rows) {
    const error = validateRegex(row.pattern, row.flags)
    if (error) return error
  }
  return null
}

function validateSharedViewSemantics(state: EntriesSharedViewState): EntriesSharedViewDecodeResult | null {
  const formulaError = validateFormula(state.filters.formula.input) ?? validateFormula(state.filters.formula.applied)
  if (formulaError) return formulaError

  const regexError = validateRegexRows(state.filters.regexRows) ?? validateRegexRows(state.filters.appliedRegexRows)
  if (regexError) return regexError

  for (const rule of state.rules) {
    if (rule.condition.kind === 'formula') {
      const error = validateFormula(rule.condition.formula)
      if (error) return error
    } else {
      const error = validateRegex(rule.condition.regex.pattern, rule.condition.regex.flags)
      if (error) return error
    }
  }

  return null
}

function sanitizeStateForEncode(state: EntriesSharedViewState): EntriesSharedViewState {
  // 若草稿公式或草稿正則語法尚未完成，回退至已套用的有效條件，避免分享連結無法解碼
  const sanitizedFormulaInput = !state.filters.formula.input.trim() || !validateFormula(state.filters.formula.input)
    ? state.filters.formula.input
    : state.filters.formula.applied

  const appliedRegexRows = state.filters.appliedRegexRows.map(cloneRegexRow)
  const validDraftRegexRows = state.filters.regexRows
    .filter(row => !row.pattern.trim() || !validateRegex(row.pattern, row.flags))
    .map(cloneRegexRow)
  const sanitizedRegexRows = validDraftRegexRows.length > 0 ? validDraftRegexRows : appliedRegexRows.map(cloneRegexRow)

  return {
    version: ENTRIES_SHARED_VIEW_VERSION,
    ...(state.viewMode ? { viewMode: state.viewMode } : {}),
    filters: {
      formula: {
        input: sanitizedFormulaInput,
        applied: state.filters.formula.applied
      },
      regexRows: sanitizedRegexRows,
      appliedRegexRows
    },
    rules: state.rules.map(rule => ({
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

export function encodeEntriesSharedView(state: EntriesSharedViewState): string {
  return encodeUtf8Base64Url(sanitizeStateForEncode(state))
}

export function decodeEntriesSharedView(payload: string | null | undefined): EntriesSharedViewDecodeResult {
  if (!payload) return createDecodeError('missing_payload')
  if (payload.length > ENTRIES_SHARED_VIEW_MAX_ENCODED_LENGTH) return createDecodeError('too_large')

  let decoded: unknown
  try {
    decoded = decodeUtf8Base64Url(payload)
  } catch {
    return createDecodeError('decode_failed')
  }

  const base = baseSharedViewSchema.safeParse(decoded)
  if (!base.success) return createDecodeError('schema_mismatch')
  if (base.data.version < ENTRIES_SHARED_VIEW_VERSION) return createDecodeError('too_old_version')
  if (base.data.version > ENTRIES_SHARED_VIEW_VERSION) return createDecodeError('unsupported_version')

  const unsupported = findUnsupportedSemanticValue(decoded)
  if (unsupported) return unsupported

  const parsed = sharedViewEnvelopeSchema.safeParse(decoded)
  if (!parsed.success) return createDecodeError('schema_mismatch')

  const normalized = normalizeState(parsed.data)
  if (!normalized) return createDecodeError('schema_mismatch')

  const semanticError = validateSharedViewSemantics(normalized)
  if (semanticError) return semanticError

  return { ok: true, data: normalized }
}

export function buildEntriesSharedViewUrl(baseUrl: string, state: EntriesSharedViewState): string {
  const encoded = encodeEntriesSharedView(state)
  if (encoded.length > ENTRIES_SHARED_VIEW_MAX_ENCODED_LENGTH) {
    throw new Error('分享視圖資料太長，無法安全產生連結。')
  }
  const url = new URL(baseUrl)
  url.searchParams.set(ENTRIES_SHARED_VIEW_QUERY_PARAM, encoded)
  return url.toString()
}

export function summarizeEntriesSharedView(state: EntriesSharedViewState): EntriesSharedViewSummary {
  const filterCount = [
    state.filters.formula.applied.trim(),
    ...state.filters.appliedRegexRows.map(row => row.pattern.trim())
  ].filter(Boolean).length
  const ruleCount = state.rules.length

  return {
    filterCount,
    ruleCount,
    message: `已還原 ${filterCount} 項篩選和 ${ruleCount} 項規則。`
  }
}
