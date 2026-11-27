import {
  ENTRIES_SHARED_VIEW_VERSION,
  createSavedViewFilterSchemas,
  normalizeSavedViewFilterState,
  validateSavedViewFormula,
  validateSavedViewRegex,
  type EntriesSharedViewState
} from '../../../shared/entriesSharedView'
import type { AdvancedFilterRegexConditionPayload } from '../../../shared/entriesAdvancedFilter'

const {
  canonicalFilterStateSchema,
  singleRegexFilterStateSchema,
  legacyFilterStateSchema,
  envelopeSchema: savedViewStateEnvelopeSchema
} = createSavedViewFilterSchemas(true)

const filterSchemas = {
  canonicalFilterStateSchema,
  singleRegexFilterStateSchema,
  legacyFilterStateSchema
}

function validateRegexRows(rows: AdvancedFilterRegexConditionPayload[]): string | null {
  for (const row of rows) {
    const error = validateSavedViewRegex(row.pattern, row.flags)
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
  const filters = normalizeSavedViewFilterState(data.filters, filterSchemas)
  if (!filters) throwInvalidSavedViewState()

  const formulaError = validateSavedViewFormula(filters.formula.input) ?? validateSavedViewFormula(filters.formula.applied)
  const regexError = validateRegexRows(filters.regexRows) ?? validateRegexRows(filters.appliedRegexRows)

  if (formulaError || regexError) throwInvalidSavedViewState()

  for (const rule of data.rules) {
    const error = rule.condition.kind === 'formula'
      ? validateSavedViewFormula(rule.condition.formula)
      : validateSavedViewRegex(rule.condition.regex.pattern, rule.condition.regex.flags)

    if (error) throwInvalidSavedViewState()
  }

  return {
    version: ENTRIES_SHARED_VIEW_VERSION,
    ...(data.viewMode ? { viewMode: data.viewMode } : {}),
    filters: {
      formula: { ...filters.formula },
      regexRows: filters.regexRows,
      appliedRegexRows: filters.appliedRegexRows
    },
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
