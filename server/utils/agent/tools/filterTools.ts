import { z } from 'zod'
import { THEME_ID_MAP } from '../../themeMapping'
import { normalizeDialectName } from './readOnlyJyutCollab'
import { ADVANCED_FILTER_FIELDS } from '../../../../shared/entriesTableConstants'
import { ADVANCED_REGEX_MAX_PATTERN_LENGTH } from '../../../../shared/entriesAdvancedFilter'
import type { AgentToolDefinition } from '../core/contracts'

const MAX_REGEX_PATTERN_LENGTH = ADVANCED_REGEX_MAX_PATTERN_LENGTH

const PlanAdvancedFilterInput = z.object({
  userGoal: z.string().trim().min(1).max(500)
})

const ALLOWED_FILTER_FIELDS = ADVANCED_FILTER_FIELDS

const FilterRow = z.object({
  field: z.enum(ALLOWED_FILTER_FIELDS),
  pattern: z.string().trim().min(1).max(MAX_REGEX_PATTERN_LENGTH),
  flags: z.string().regex(/^[imu]*$/).optional()
})

const FILTERABLE_FIELDS: Record<(typeof ALLOWED_FILTER_FIELDS)[number], string> = {
  headword: '詞頭（顯示文字）',
  dialect: '方言（中文顯示名）',
  phonetic: '粵拼（phonetic.jyutping）',
  entryType: '類型（字／詞／短語）',
  theme: '分類（主題名稱）',
  definition: '釋義（senses.definition）',
  register: '語域（口語／書面／粗俗／文雅／中性）',
  status: '狀態（草稿／待審核／已發佈／已拒絕）'
}

const THEME_QUERY_GROUPS: Array<{ keywords: string[], categoryPrefixes: string[] }> = [
  { keywords: ['身體部位', '人體部位', '身體', '人體', '器官'], categoryPrefixes: ['二B'] },
  { keywords: ['身體狀況', '健康', '疾病', '病痛', '症狀'], categoryPrefixes: ['二C9', '二C10', '二C11', '二C12', '二C13', '二C14', '二C15'] },
  { keywords: ['動物'], categoryPrefixes: ['二D'] },
  { keywords: ['植物'], categoryPrefixes: ['二E'] },
  { keywords: ['食物', '飲食', '菜式'], categoryPrefixes: ['三B', '七B2', '七B3'] },
  { keywords: ['顏色'], categoryPrefixes: ['九A11', '九A12'] },
  { keywords: ['天氣', '氣象', '氣候'], categoryPrefixes: ['二A3'] },
  { keywords: ['情緒', '感情', '心情'], categoryPrefixes: ['五A'] }
]

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function joinEscapedWithinLimit(terms: string[], maxLen = MAX_REGEX_PATTERN_LENGTH): { pattern: string, truncated: boolean } {
  const parts: string[] = []
  let length = 0
  let truncated = false

  for (const term of terms) {
    const escaped = escapeRegex(term)
    if (!escaped) continue
    const added = parts.length > 0 ? escaped.length + 1 : escaped.length
    if (length + added > maxLen) {
      truncated = true
      break
    }
    parts.push(escaped)
    length += added
  }

  return { pattern: parts.join('|'), truncated }
}

function normalizeSearchText(value: string) {
  return value.toLowerCase().replace(/[\s，、,。；;：「」『』（）()【】\[\]《》〈〉的和與跟及有關相关相關類詞語詞条詞條找查搜尋顯示列出所有]/g, '')
}

function getThemeDisplayName(category: string) {
  return category.replace(/^[一二三四五六七八九十]+[A-Z]\d+/, '')
}

function findThemeCategories(goal: string) {
  const normalizedGoal = normalizeSearchText(goal)
  if (!normalizedGoal) return []

  const groupedCategories = THEME_QUERY_GROUPS
    .filter(group => group.keywords.some(keyword => normalizedGoal.includes(normalizeSearchText(keyword))))
    .flatMap(group => Object.keys(THEME_ID_MAP).filter(category => group.categoryPrefixes.some(prefix => category.startsWith(prefix))))

  if (groupedCategories.length > 0) {
    return groupedCategories
      .map(category => ({ category, displayName: getThemeDisplayName(category), score: 100 }))
  }

  const scored = Object.keys(THEME_ID_MAP)
    .map(category => {
      const displayName = getThemeDisplayName(category)
      const normalizedCategory = normalizeSearchText(displayName)
      const score = normalizedCategory.includes(normalizedGoal)
        ? normalizedGoal.length * 4
        : normalizedGoal.includes(normalizedCategory)
          ? normalizedCategory.length * 3
          : [...normalizedGoal].filter(char => normalizedCategory.includes(char)).length
      return { category, displayName, score }
    })
    .filter(item => item.score >= Math.min(2, normalizedGoal.length))
    .sort((a, b) => b.score - a.score || a.category.localeCompare(b.category, 'zh-Hant'))

  return scored.slice(0, 8)
}

function buildFilterFromGoal(goal: string): {
  formula: string | null
  regexRows: Array<{ field: (typeof ALLOWED_FILTER_FIELDS)[number], pattern: string, flags: string }>
  humanExplanation: string
  warnings: string[]
} {
  const regexRows: Array<{ field: (typeof ALLOWED_FILTER_FIELDS)[number], pattern: string, flags: string }> = []
  const conditions: string[] = []
  const warnings: string[] = []
  const explanations: string[] = []

  const g = goal.toLowerCase()

  // Detect phonetic/jyutping patterns
  const jyutpingMatch = goal.match(/粵拼.*?([a-z]{1,6}[1-6]?)/i)
    || goal.match(/jyutping.*?([a-z]{1,6}[1-6]?)/i)
    || goal.match(/讀音.*?([a-z]{1,6}[1-6]?)/i)
  if (jyutpingMatch?.[1]) {
    const jp = escapeRegex(jyutpingMatch[1])
    if (goal.includes('開頭') || goal.includes('begin') || goal.includes('start')) {
      regexRows.push({ field: 'phonetic', pattern: `^${jp}`, flags: 'i' })
      explanations.push(`粵拼以「${jyutpingMatch[1]}」開頭`)
    } else if (goal.includes('結尾') || goal.includes('end')) {
      regexRows.push({ field: 'phonetic', pattern: `${jp}[1-6]?$`, flags: 'i' })
      explanations.push(`粵拼以「${jyutpingMatch[1]}」結尾`)
    } else {
      regexRows.push({ field: 'phonetic', pattern: jp, flags: 'i' })
      explanations.push(`粵拼包含「${jyutpingMatch[1]}」`)
    }
  }

  const matchedThemes = findThemeCategories(goal)
  if (matchedThemes.length > 0) {
    const { pattern, truncated } = joinEscapedWithinLimit(matchedThemes.map(theme => theme.displayName))
    if (pattern) {
      regexRows.push({ field: 'theme', pattern, flags: 'i' })
      explanations.push(`分類匹配「${matchedThemes.slice(0, 6).map(theme => theme.displayName).join('」「')}${matchedThemes.length > 6 ? '…' : ''}」`)
      if (truncated) {
        warnings.push('匹配主題較多，正則條件已截斷至 200 字符上限。')
      }
    }
  }

  // Detect status using frontend STATUS_LABELS display values (entriesTableConstants.ts)
  const statusPatterns: Array<{ match: string[], displayLabel: string }> = [
    { match: ['草稿', 'draft'], displayLabel: '草稿' },
    { match: ['待審核', '待審', 'pending_review'], displayLabel: '待審核' },
    { match: ['已發佈', '已通過', '已批准', 'approved'], displayLabel: '已發佈' },
    { match: ['已拒絕', '已退回', '被拒絕', 'rejected'], displayLabel: '已拒絕' }
  ]
  for (const item of statusPatterns) {
    if (item.match.some(token => g.includes(token))) {
      conditions.push(`status = "${item.displayLabel}"`)
      explanations.push(`狀態為「${item.displayLabel}」`)
      break
    }
  }

  // Detect entry type using frontend ENTRY_TYPE_LABELS display values (字 / 詞 / 短語)
  const typePatterns: Array<{ match: string[], displayLabel: string }> = [
    { match: ['短語', 'phrase'], displayLabel: '短語' },
    { match: ['字', 'character'], displayLabel: '字' },
    { match: ['詞', 'word'], displayLabel: '詞' }
  ]
  if (g.includes('類型') || g.includes('只找') || g.includes('只要') || g.includes('單字')) {
    if (g.includes('單字')) {
      conditions.push('entryType = "字"')
      explanations.push('詞條類型為「字」')
    } else {
      for (const item of typePatterns) {
        if (item.match.some(token => g.includes(token))) {
          conditions.push(`entryType = "${item.displayLabel}"`)
          explanations.push(`詞條類型為「${item.displayLabel}」`)
          break
        }
      }
    }
  }

  // Detect definition length constraints (Excel-style LEN(definition) < N)
  const shortDefMatch = goal.match(/釋義.{0,5}少於?\s*(\d+)\s*個?字/)
    || goal.match(/definition.{0,10}less.{0,5}(\d+)/i)
  if (shortDefMatch?.[1]) {
    const len = parseInt(shortDefMatch[1], 10)
    conditions.push(`LEN(definition) < ${len}`)
    explanations.push(`釋義少於 ${len} 個字`)
  }

  // Detect register/formality
  const registerLabels = ['口語', '書面', '粗俗', '文雅', '中性'] as const
  for (const reg of registerLabels) {
    if (goal.includes(reg)) {
      regexRows.push({ field: 'register', pattern: reg, flags: 'i' })
      explanations.push(`語域為「${reg}」`)
    }
  }
  if (!goal.includes('口語') && g.includes('spoken')) {
    regexRows.push({ field: 'register', pattern: '口語', flags: 'i' })
    explanations.push('語域為「口語」')
  }
  if (!goal.includes('書面') && g.includes('written')) {
    regexRows.push({ field: 'register', pattern: '書面', flags: 'i' })
    explanations.push('語域為「書面」')
  }

  // Fallback generic definition search (with regex escaping and 200-char cap)
  if (!regexRows.length && !conditions.length) {
    const words = goal
      .replace(/[找查搜尋顯示列出所有跟和與有關相关的含有包含包括]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(w => w.length > 0)
    if (words.length > 0) {
      const { pattern, truncated } = joinEscapedWithinLimit(words)
      if (pattern) {
        regexRows.push({ field: 'definition', pattern, flags: 'i' })
        explanations.push(`釋義包含「${words.join('」「')}」`)
        warnings.push('自動推斷的搜尋條件可能不夠精確，請確認是否符合預期。')
        if (truncated) warnings.push('關鍵詞過長，正則條件已截斷至 200 字符上限。')
      }
    }
  }

  // Excel-style formula syntax: AND(cond1, cond2) for multiple conditions
  const formula = conditions.length > 1
    ? `AND(${conditions.join(', ')})`
    : conditions.length === 1
      ? conditions[0]!
      : null

  const humanExplanation = explanations.length > 0
    ? `將套用以下篩選：${explanations.join('；')}。`
    : '未能從描述中提取明確的篩選條件。'

  if (!regexRows.length && !formula) {
    warnings.push('無法生成篩選條件，請嘗試更具體的描述。')
  }

  return { formula, regexRows, humanExplanation, warnings }
}

export const planAdvancedFilterTool: AgentToolDefinition<z.infer<typeof PlanAdvancedFilterInput>> = {
  name: 'jyutcollab.plan_advanced_filter',
  description: '把用戶的自然語言搜尋意圖轉換為前端進階篩選公式（Excel 語法如 status = "草稿"、AND(...)、LEN(definition) < 5）和正則條件。可處理語義搜尋（動物、食物）、粵拼模式、狀態篩選、釋義長度等。',
  risk: 'safe',
  inputSchema: PlanAdvancedFilterInput,
  async execute(input) {
    const result = buildFilterFromGoal(input.userGoal)

    return {
      ok: true,
      data: {
        formula: result.formula,
        regexRows: result.regexRows,
        humanExplanation: result.humanExplanation,
        warnings: result.warnings,
        availableFields: FILTERABLE_FIELDS
      },
      summary: result.humanExplanation,
      warnings: result.warnings,
      nextAction: '使用 jyutcollab.apply_entry_filters 套用這些篩選條件到當前頁面（僅 /entries 詞條表格支援進階篩選，/review 和 /histories 只支援基本搜尋和分類篩選）。'
    }
  }
}

const ApplyEntryFiltersInput = z.object({
  query: z.string().trim().max(200).optional(),
  dialect: z.string().trim().max(100).optional(),
  status: z.string().trim().max(50).optional(),
  theme: z.string().trim().max(100).optional(),
  createdBy: z.string().trim().max(100).optional(),
  view: z.enum(['flat', 'aggregated', 'lexeme']).optional(),
  formula: z.string().trim().max(500).optional(),
  regexRows: z.array(FilterRow).max(10).optional(),
  openAdvancedFilter: z.boolean().default(false),
  clearAll: z.boolean().default(false)
})

export const applyEntryFiltersTool: AgentToolDefinition<z.infer<typeof ApplyEntryFiltersInput>> = {
  name: 'jyutcollab.apply_entry_filters',
  description: '在前端頁面（詞條列表、審核隊列、編輯歷史）套用或清除搜尋、方言、狀態、主題分類、用戶等篩選條件。只修改前端狀態，不修改伺服器資料。系統會根據當前頁面自動決定可用篩選：/entries 支援全部（含進階篩選）；/review 支援 query/dialect/status/theme/createdBy；/histories 支援 query/dialect/theme/createdBy（無狀態篩選）。',
  risk: 'local_ui',
  inputSchema: ApplyEntryFiltersInput,
  async execute(input, ctx) {
    const route = (ctx?.pageContext as any)?.route as string || '/entries'
    const isReview = route === '/review' || route.startsWith('/review')
    const isHistory = route === '/histories' || route.startsWith('/histories')
    const isEntries = !isReview && !isHistory
    const targetRoute = isReview ? '/review' : isHistory ? '/histories' : '/entries'

    const applied: string[] = []
    const dialect = normalizeDialectName(input.dialect)
    if (input.query) applied.push(`搜尋「${input.query}」`)
    if (dialect) applied.push(`方言：${dialect}`)
    if (input.status && !isHistory) applied.push(`狀態：${input.status}`)
    if (input.theme) applied.push(`主題分類：${input.theme}`)
    if (input.createdBy) applied.push(`用戶：${input.createdBy}`)
    if (input.view && isEntries) applied.push(`視圖：${input.view}`)
    if (input.formula && isEntries) applied.push(`公式：${input.formula}`)
    if (input.regexRows?.length && isEntries) applied.push(`正則條件 ${input.regexRows.length} 條`)

    const shouldClearAll = input.clearAll || applied.length === 0
    const filters: Record<string, unknown> = shouldClearAll
      ? { clearAll: true }
      : {
          ...(input.query !== undefined ? { query: input.query } : {}),
          ...(dialect ? { dialect } : {})
        }

    if (!shouldClearAll) {
      if (!isHistory && input.status) filters.status = input.status
      if (input.theme) filters.theme = input.theme
      if (input.createdBy) filters.createdBy = input.createdBy

      if (isEntries) {
        if (input.view) filters.view = input.view
        if (input.formula) filters.formula = input.formula
        if (input.regexRows?.length) filters.regexRows = input.regexRows
        if (input.openAdvancedFilter) filters.openAdvancedFilter = input.openAdvancedFilter
      }
    }

    const pageLabel = isReview ? '審核隊列' : isHistory ? '編輯歷史' : '詞條列表'

    return {
      ok: true,
      data: {
        action: {
          kind: 'apply_filters',
          label: !shouldClearAll ? `套用篩選（${pageLabel}）：${applied.join('、')}` : `清除${pageLabel}所有篩選`,
          targetRoute,
          filters
        }
      },
      summary: !shouldClearAll ? `已在${pageLabel}套用 ${applied.length} 項篩選條件。` : `已清除${pageLabel}所有篩選條件。`
    }
  }
}

export function createFilterTools() {
  return [planAdvancedFilterTool, applyEntryFiltersTool]
}
