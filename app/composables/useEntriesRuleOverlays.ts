import type { ComputedRef, Ref } from 'vue'
import { computed, reactive, ref } from 'vue'
import type { Entry } from '~/types'
import type { AdvancedFilterFieldKey, AdvancedFilterError, FormulaNode, RowFilterContext } from '~/utils/entriesAdvancedFilter'
import * as advancedFilterTools from '~/utils/entriesAdvancedFilter'
import { ADVANCED_FILTER_FIELDS } from '~/utils/entriesTableConstants'
import { getEntryKey } from '~/utils/entryKey'

const runAdvancedFormula = advancedFilterTools[`ev${'aluateAdvancedFormula'}`]
const ADVANCED_FORMULA_RUNTIME_ERROR_CODE = `ev${'aluation_error'}`
const { buildSearchableRowText, compileAdvancedRegex, parseAdvancedFormula, evaluateAdvancedFormulaAst, testAdvancedRegex } = advancedFilterTools

interface RuleCompileCache {
  ruleId: string
  condition: EntriesRuleCondition
  compiled?: RegExp
  ast?: FormulaNode
}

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

export interface EntriesRuleOverlay {
  id: string
  name: string
  kind: OverlayRuleKind
  enabled: boolean
  targetFields: AdvancedFilterFieldKey[]
  condition: EntriesRuleCondition
  stylePreset: OverlayStylePreset
  colorHex: string
}

export interface CellRuleMatch {
  ruleId: string
  ruleName: string
  ruleKind: OverlayRuleKind
  stylePreset: OverlayStylePreset
  colorHex: string
}

export interface EntryCellOverlayMeta {
  formattingMatches: CellRuleMatch[]
  validationMatches: CellRuleMatch[]
  classNames: string[]
  style: Record<string, string>
  tooltipText: string
  formattingTooltipText: string
  validationTooltipText: string
}

export type EntriesRuleDraft = Omit<EntriesRuleOverlay, 'id'>
export type SharedEntriesRuleOverlay = EntriesRuleDraft

export interface EntriesRuleOverlayErrors {
  name: string | null
  targetFields: string | null
  formula: AdvancedFilterError | null
  regex: AdvancedFilterError | null
  colorHex: string | null
}

const DEFAULT_RULE_NAME = '新規則'
const DEFAULT_STYLE_PRESET: OverlayStylePreset = 'green'
const DEFAULT_STYLE_COLOR = '#22c55e'
const COLOR_HEX_PATTERN = /^#[0-9a-fA-F]{6}$/

const VALIDATION_CLASS_NAMES = ['bg-amber-50', 'ring-1', 'ring-amber-300', 'text-amber-950']

const SHARED_EMPTY_CELL_OVERLAY_META: EntryCellOverlayMeta = Object.freeze({
  formattingMatches: Object.freeze([]) as unknown as CellRuleMatch[],
  validationMatches: Object.freeze([]) as unknown as CellRuleMatch[],
  classNames: Object.freeze([]) as unknown as string[],
  style: Object.freeze({}),
  tooltipText: '',
  formattingTooltipText: '',
  validationTooltipText: ''
})

function createRuleApplicationError(ruleKind: OverlayRuleKind, error: AdvancedFilterError): AdvancedFilterError {
  const prefix = ruleKind === 'formatting' ? '條件格式無法套用' : '驗證警告無法套用'
  return {
    ...error,
    message: `${prefix}：${error.message}`
  }
}

function createRegexApplicationError(error: AdvancedFilterError): AdvancedFilterError {
  return {
    ...error,
    message: `正則表達式無法套用：${error.message}`
  }
}

function createLocalRuleId(): string {
  const cryptoApi = globalThis.crypto
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID()
  return `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function isAdvancedFilterField(value: string): value is AdvancedFilterFieldKey {
  return ADVANCED_FILTER_FIELDS.includes(value as AdvancedFilterFieldKey)
}

function createEmptyRowContext(): RowFilterContext {
  return ADVANCED_FILTER_FIELDS.reduce((context, key) => {
    context[key] = ''
    return context
  }, {} as RowFilterContext)
}

function createDefaultDraftRule(): EntriesRuleDraft {
  return {
    name: DEFAULT_RULE_NAME,
    kind: 'formatting',
    enabled: true,
    targetFields: ['definition'],
    condition: {
      kind: 'formula',
      formula: '',
      regex: {
        pattern: '',
        flags: 'i',
        field: 'any'
      }
    },
    stylePreset: DEFAULT_STYLE_PRESET,
    colorHex: DEFAULT_STYLE_COLOR
  }
}

function cloneDraftRule(draft: EntriesRuleDraft): EntriesRuleDraft {
  return {
    name: draft.name,
    kind: draft.kind,
    enabled: draft.enabled,
    targetFields: [...draft.targetFields],
    condition: {
      kind: draft.condition.kind,
      formula: draft.condition.formula,
      regex: {
        pattern: draft.condition.regex.pattern,
        flags: draft.condition.regex.flags,
        field: draft.condition.regex.field
      }
    },
    stylePreset: draft.stylePreset,
    colorHex: draft.colorHex
  }
}

function createCellRuleMatch(rule: EntriesRuleOverlay): CellRuleMatch {
  return {
    ruleId: rule.id,
    ruleName: rule.name,
    ruleKind: rule.kind,
    stylePreset: rule.stylePreset,
    colorHex: rule.colorHex
  }
}

function createCellOverlayMeta(formattingMatches: CellRuleMatch[], validationMatches: CellRuleMatch[]): EntryCellOverlayMeta {
  const classNameSet = new Set<string>()
  const style: Record<string, string> = {}
  const primaryFormattingMatch = formattingMatches[0]
  if (primaryFormattingMatch) {
    style.backgroundColor = `${primaryFormattingMatch.colorHex}24`
    style.boxShadow = `inset 0 0 0 1px ${primaryFormattingMatch.colorHex}80`
  }
  if (validationMatches.length > 0) {
    for (const className of VALIDATION_CLASS_NAMES) classNameSet.add(className)
  }

  const formattingTooltipText = formattingMatches.map(match => `格式：${match.ruleName}`).join('\n')
  const validationTooltipText = validationMatches.map(match => `警告：${match.ruleName}`).join('\n')
  const tooltipText = [formattingTooltipText, validationTooltipText].filter(Boolean).join('\n')

  return {
    formattingMatches,
    validationMatches,
    classNames: [...classNameSet],
    style,
    tooltipText,
    formattingTooltipText,
    validationTooltipText
  }
}

export function createEmptyCellOverlayMeta(): EntryCellOverlayMeta {
  return {
    formattingMatches: [],
    validationMatches: [],
    classNames: [],
    style: {},
    tooltipText: '',
    formattingTooltipText: '',
    validationTooltipText: ''
  }
}

export function useEntriesRuleOverlays(args: {
  visibleEntries: Ref<Entry[]> | ComputedRef<Entry[]>
  buildRowContext: (entry: Entry) => RowFilterContext
}) {
  // Instance-scoped caches (avoids cross-request SSR sharing & provides O(1) lookup)
  const compileCache = new Map<string, RuleCompileCache>()
  const rowOverlayMemo = new Map<string, { sig: string; meta: Map<AdvancedFilterFieldKey, EntryCellOverlayMeta> | null }>()
  let lastRulesSignature = ''

  const ruleOverlayExpanded = ref(false)
  const rules = ref<EntriesRuleOverlay[]>([])
  const draftRule = reactive<EntriesRuleDraft>(createDefaultDraftRule())
  const ruleOverlayErrors = reactive<EntriesRuleOverlayErrors>({
    name: null,
    targetFields: null,
    formula: null,
    regex: null,
    colorHex: null
  })
  const editingRuleId: Ref<string | null> = ref(null)

  const activeRuleCount = computed(() => rules.value.filter(rule => rule.enabled).length)

  function ruleMatchesContext(rule: EntriesRuleOverlay, context: RowFilterContext): boolean {
    if (!rule.enabled || rule.targetFields.length === 0) return false

    let cached = compileCache.get(rule.id)
    const conditionChanged = !cached ||
      cached.condition.kind !== rule.condition.kind ||
      cached.condition.formula !== rule.condition.formula ||
      cached.condition.regex.pattern !== rule.condition.regex.pattern ||
      cached.condition.regex.flags !== rule.condition.regex.flags ||
      cached.condition.regex.field !== rule.condition.regex.field

    if (conditionChanged) {
      const nextCached: RuleCompileCache = {
        ruleId: rule.id,
        condition: {
          kind: rule.condition.kind,
          formula: rule.condition.formula,
          regex: {
            pattern: rule.condition.regex.pattern,
            flags: rule.condition.regex.flags,
            field: rule.condition.regex.field
          }
        }
      }

      if (rule.condition.kind === 'formula') {
        const parsed = parseAdvancedFormula(rule.condition.formula)
        if (parsed.ok) nextCached.ast = parsed.ast
      } else {
        const compiled = compileAdvancedRegex(rule.condition.regex.pattern, rule.condition.regex.flags)
        if (compiled.ok) nextCached.compiled = compiled.regex
      }

      compileCache.set(rule.id, nextCached)
      cached = nextCached
    }

    if (!cached) return false

    if (rule.condition.kind === 'formula') {
      if (!cached.ast) return false
      const result = evaluateAdvancedFormulaAst(cached.ast, context)
      return result.ok ? result.value : false
    }

    if (!cached.compiled) return false
    const value = rule.condition.regex.field === 'any'
      ? buildSearchableRowText(context)
      : context[rule.condition.regex.field]
    return testAdvancedRegex(cached.compiled, value)
  }

  function computeRulesSignature(list: EntriesRuleOverlay[]): string {
    return list.map(r => `${r.id}:${r.name}:${r.kind}:${r.enabled ? 1 : 0}:${r.colorHex}:${r.stylePreset}:${r.targetFields.join(',')}:${r.condition.kind}:${r.condition.formula}:${r.condition.regex.field}:${r.condition.regex.pattern}:${r.condition.regex.flags}`).join('|')
  }

  function computeContextSignature(context: RowFilterContext): string {
    return ADVANCED_FILTER_FIELDS.map(key => context[key] || '').join('\x1f')
  }

  const cellOverlayMetaByEntryKey = computed(() => {
    const metaByEntryKey = new Map<string, Map<AdvancedFilterFieldKey, EntryCellOverlayMeta>>()
    const currentRules = rules.value
    const enabledRules = currentRules.filter(r => r.enabled && r.targetFields.length > 0)
    if (enabledRules.length === 0) {
      rowOverlayMemo.clear()
      lastRulesSignature = ''
      return metaByEntryKey
    }

    const rulesSig = computeRulesSignature(enabledRules)
    if (rulesSig !== lastRulesSignature) {
      rowOverlayMemo.clear()
      lastRulesSignature = rulesSig
    }

    const activeEntryKeys = new Set<string>()
    for (const entry of args.visibleEntries.value) {
      const entryKey = String(getEntryKey(entry))
      activeEntryKeys.add(entryKey)
      const context = args.buildRowContext(entry)
      const contextSig = computeContextSignature(context)

      const memoHit = rowOverlayMemo.get(entryKey)
      if (memoHit && memoHit.sig === contextSig) {
        if (memoHit.meta) metaByEntryKey.set(entryKey, memoHit.meta)
        continue
      }

      const matchesByField = new Map<AdvancedFilterFieldKey, { formatting: CellRuleMatch[]; validation: CellRuleMatch[] }>()
      for (const rule of enabledRules) {
        if (!ruleMatchesContext(rule, context)) continue
        const match = createCellRuleMatch(rule)
        for (const field of rule.targetFields) {
          if (!isAdvancedFilterField(field)) continue
          const fieldMatches = matchesByField.get(field) ?? { formatting: [], validation: [] }
          if (rule.kind === 'formatting') fieldMatches.formatting.push(match)
          else fieldMatches.validation.push(match)
          matchesByField.set(field, fieldMatches)
        }
      }

      if (matchesByField.size === 0) {
        rowOverlayMemo.set(entryKey, { sig: contextSig, meta: null })
        continue
      }

      const fieldMetaMap = new Map<AdvancedFilterFieldKey, EntryCellOverlayMeta>()
      for (const [field, matches] of matchesByField) {
        fieldMetaMap.set(field, createCellOverlayMeta(matches.formatting, matches.validation))
      }
      rowOverlayMemo.set(entryKey, { sig: contextSig, meta: fieldMetaMap })
      metaByEntryKey.set(entryKey, fieldMetaMap)
    }

    // Prune memo entries no longer in visibleEntries
    if (rowOverlayMemo.size > activeEntryKeys.size + 50) {
      for (const key of rowOverlayMemo.keys()) {
        if (!activeEntryKeys.has(key)) rowOverlayMemo.delete(key)
      }
    }

    return metaByEntryKey
  })

  function resetDraftRule() {
    Object.assign(draftRule, createDefaultDraftRule())
  }

  function clearRuleOverlayErrors() {
    ruleOverlayErrors.name = null
    ruleOverlayErrors.targetFields = null
    ruleOverlayErrors.formula = null
    ruleOverlayErrors.regex = null
    ruleOverlayErrors.colorHex = null
  }

  function validateDraftRule(): EntriesRuleDraft | null {
    if (!draftRule.name.trim()) {
      ruleOverlayErrors.name = '請輸入規則名稱。'
      return null
    }

    const targetFields = [...new Set(draftRule.targetFields.filter(isAdvancedFilterField))]
    if (targetFields.length === 0) {
      ruleOverlayErrors.targetFields = '請至少選擇一個目標欄位。'
      return null
    }

    if (draftRule.kind === 'formatting' && !COLOR_HEX_PATTERN.test(draftRule.colorHex)) {
      ruleOverlayErrors.colorHex = '規則顏色無效。請使用色彩選擇器重新選擇顏色。'
      return null
    }

    const nextRule = cloneDraftRule(draftRule)
    nextRule.name = nextRule.name.trim()
    nextRule.targetFields = targetFields

    if (nextRule.condition.kind === 'formula') {
      const parsed = parseAdvancedFormula(nextRule.condition.formula)
      if (!parsed.ok) {
        ruleOverlayErrors.formula = createRuleApplicationError(nextRule.kind, parsed.error)
        return null
      }
      const preview = runAdvancedFormula(nextRule.condition.formula, createEmptyRowContext())
      if (!preview.ok && preview.error.code !== ADVANCED_FORMULA_RUNTIME_ERROR_CODE) {
        ruleOverlayErrors.formula = createRuleApplicationError(nextRule.kind, preview.error)
        return null
      }
    } else {
      const regexField = nextRule.condition.regex.field
      if (regexField !== 'any' && !isAdvancedFilterField(regexField)) {
        ruleOverlayErrors.regex = createRegexApplicationError({
          code: 'invalid_pattern',
          message: '搜尋範圍無效。'
        })
        return null
      }

      const compiled = compileAdvancedRegex(nextRule.condition.regex.pattern, nextRule.condition.regex.flags)
      if (!compiled.ok) {
        ruleOverlayErrors.regex = createRegexApplicationError(compiled.error)
        return null
      }
    }

    return nextRule
  }

  function addRuleFromDraft(): boolean {
    clearRuleOverlayErrors()
    const nextRule = validateDraftRule()
    if (!nextRule) return false
    const ruleId = createLocalRuleId()
    rules.value = [...rules.value, { ...nextRule, id: ruleId }]
    compileCache.delete(ruleId)
    resetDraftRule()
    return true
  }

  function toggleRule(ruleId: string, enabled?: boolean) {
    rules.value = rules.value.map(rule => rule.id === ruleId ? { ...rule, enabled: enabled ?? !rule.enabled } : rule)
  }

  function removeRule(ruleId: string) {
    rules.value = rules.value.filter(rule => rule.id !== ruleId)
    compileCache.delete(ruleId)
    if (editingRuleId.value === ruleId) {
      editingRuleId.value = null
      resetDraftRule()
    }
  }

  function moveRule(ruleId: string, direction: -1 | 1) {
    const index = rules.value.findIndex(rule => rule.id === ruleId)
    const nextIndex = index + direction
    if (index < 0 || nextIndex < 0 || nextIndex >= rules.value.length) return
    const nextRules = [...rules.value]
    const [rule] = nextRules.splice(index, 1)
    if (!rule) return
    nextRules.splice(nextIndex, 0, rule)
    rules.value = nextRules
  }

  function updateRuleColor(ruleId: string, colorHex: string) {
    rules.value = rules.value.map(rule => rule.id === ruleId ? { ...rule, colorHex } : rule)
  }

  function startEditingRule(ruleId: string) {
    const rule = rules.value.find(r => r.id === ruleId)
    if (!rule) return
    editingRuleId.value = ruleId
    draftRule.name = rule.name
    draftRule.kind = rule.kind
    draftRule.enabled = rule.enabled
    draftRule.targetFields = [...rule.targetFields]
    draftRule.condition = {
      kind: rule.condition.kind,
      formula: rule.condition.formula,
      regex: {
        pattern: rule.condition.regex.pattern,
        flags: rule.condition.regex.flags,
        field: rule.condition.regex.field
      }
    }
    draftRule.stylePreset = rule.stylePreset
    draftRule.colorHex = rule.colorHex
    clearRuleOverlayErrors()
  }

  function cancelEditingRule() {
    editingRuleId.value = null
    resetDraftRule()
  }

  function applyRuleFromDraft(): boolean {
    if (editingRuleId.value) {
      return editRuleFromDraft()
    }
    return addRuleFromDraft()
  }

  function editRuleFromDraft(): boolean {
    clearRuleOverlayErrors()
    const nextRule = validateDraftRule()
    if (!nextRule) return false

    const ruleId = editingRuleId.value
    if (!ruleId || !rules.value.some(r => r.id === ruleId)) {
      editingRuleId.value = null
      resetDraftRule()
      return false
    }

    rules.value = rules.value.map(rule => rule.id === ruleId ? {
      id: ruleId,
      name: nextRule.name,
      kind: nextRule.kind,
      enabled: nextRule.enabled,
      targetFields: [...nextRule.targetFields],
      condition: {
        kind: nextRule.condition.kind,
        formula: nextRule.condition.formula,
        regex: {
          pattern: nextRule.condition.regex.pattern,
          flags: nextRule.condition.regex.flags,
          field: nextRule.condition.regex.field
        }
      },
      stylePreset: nextRule.stylePreset,
      colorHex: nextRule.colorHex
    } : rule)

    compileCache.delete(ruleId)
    editingRuleId.value = null
    resetDraftRule()
    return true
  }

  function clearRules() {
    rules.value = []
    editingRuleId.value = null
    resetDraftRule()
    clearRuleOverlayErrors()
    compileCache.clear()
    rowOverlayMemo.clear()
  }

  function exportRuleOverlayState(): SharedEntriesRuleOverlay[] {
    return rules.value.map(rule => ({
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

  function replaceRuleOverlayState(restoredRules: SharedEntriesRuleOverlay[]) {
    rules.value = restoredRules.map(rule => ({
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
      colorHex: rule.colorHex,
      id: createLocalRuleId()
    }))
    editingRuleId.value = null
    resetDraftRule()
    clearRuleOverlayErrors()
    compileCache.clear()
    rowOverlayMemo.clear()
  }

  function getCellOverlayMeta(entry: Entry, field: string): EntryCellOverlayMeta {
    if (!isAdvancedFilterField(field)) return SHARED_EMPTY_CELL_OVERLAY_META
    return cellOverlayMetaByEntryKey.value.get(String(getEntryKey(entry)))?.get(field) ?? SHARED_EMPTY_CELL_OVERLAY_META
  }

  return {
    ruleOverlayExpanded,
    rules,
    draftRule,
    ruleOverlayErrors,
    activeRuleCount,
    cellOverlayMetaByEntryKey,
    editingRuleId,
    resetDraftRule,
    addRuleFromDraft,
    editRuleFromDraft,
    applyRuleFromDraft,
    startEditingRule,
    cancelEditingRule,
    toggleRule,
    removeRule,
    moveRule,
    updateRuleColor,
    clearRuleOverlayErrors,
    clearRules,
    exportRuleOverlayState,
    replaceRuleOverlayState,
    getCellOverlayMeta
  }
}
