import { z } from 'zod'
import { DIALECT_IDS, DIALECT_LABELS, DIALECT_OPTIONS, getDialectColor } from '../../../../shared/dialects'
import { connectDB } from '../../db'
import { Entry } from '../../Entry'
import { convertToHongKongTraditional } from '../../textConversion'
import type { AgentToolDefinition } from '../core/contracts'
import { buildEntryVisibilityFilter, canViewEntry } from '../policies/visibility'
import { compactEntrySummary, redactAgentPayload } from './serializers'

const EntrySearchInput = z.object({
  query: z.string().trim().max(200).optional(),
  headword: z.string().trim().max(200).optional(),
  jyutping: z.string().trim().max(100).optional(),
  dialectName: z.string().trim().max(100).optional(),
  status: z.enum(['draft', 'pending_review', 'approved', 'rejected']).optional(),
  category: z.string().trim().max(100).optional(),
  register: z.string().trim().max(50).optional(),
  page: z.number().int().min(1).default(1),
  perPage: z.number().int().min(1).max(20).default(10)
})

const EntryDetailInput = z.object({
  id: z.string().trim().min(1).max(200)
})

const DuplicateCheckInput = z.object({
  headword: z.string().trim().min(1).max(200),
  dialect: z.string().trim().min(1).max(100),
  excludeId: z.string().trim().max(200).optional()
})

const DialectListInput = z.object({})

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function normalizeDialectName(value?: string) {
  const trimmed = value?.trim()
  if (!trimmed) return undefined
  if ((DIALECT_IDS as readonly string[]).includes(trimmed)) return trimmed

  const labels = DIALECT_LABELS as Record<string, string>
  const exact = Object.entries(labels).find(([, label]) => label === trimmed)
  if (exact) return exact[0]

  const compact = trimmed.replace(/\s+/g, '')
  const compactMatch = Object.entries(labels).find(([, label]) => label.replace(/\s+/g, '') === compact)
  if (compactMatch) return compactMatch[0]

  return trimmed
}

export const listDialectsTool: AgentToolDefinition<z.infer<typeof DialectListInput>> = {
  name: 'jyutcollab.list_dialects',
  description: '列出 JyutCollab 支援的所有方言代碼、顯示名稱與顏色。支援按中文地名或方言別名自動匹配。',
  risk: 'safe',
  inputSchema: DialectListInput,
  async execute() {
    const dialects = DIALECT_OPTIONS.map(option => ({
      id: option.value,
      label: option.label,
      color: getDialectColor(option.value)
    }))

    return {
      ok: true,
      data: { dialects },
      summary: `已列出 ${dialects.length} 個方言點。`,
      nextAction: '使用方言代碼作為後續工具的 dialectName 或 region 參數。'
    }
  }
}

export const searchEntriesTool: AgentToolDefinition<z.infer<typeof EntrySearchInput>> = {
  name: 'jyutcollab.search_entries',
  description: '安全搜尋詞條，不修改資料。支援按詞頭(headword)、粵拼(jyutping)、方言(dialectName)、狀態(status)、分類主題(category)、語域(register)和通用搜尋(query)。語義搜尋（如「動物相關」「食物類」）應使用 category 欄位。',
  risk: 'safe',
  inputSchema: EntrySearchInput,
  async execute(input, ctx) {
    await connectDB()
    const filter: Record<string, any> = {}
    const trimmedQuery = input.query?.trim()

    if (trimmedQuery) {
      const regex = new RegExp(escapeRegex(trimmedQuery), 'i')
      filter.$or = [
        { id: regex },
        { lexemeId: regex },
        { 'headword.display': regex },
        { 'headword.normalized': regex },
        { 'headword.variants': regex },
        { 'phonetic.jyutping': regex },
        { 'senses.definition': regex },
        { 'senses.examples.text': regex },
        { 'meta.category': regex },
        { 'meta.register': regex }
      ]
    }

    if (input.headword) {
      const regex = new RegExp(escapeRegex(input.headword), 'i')
      filter.$and = [...(filter.$and || []), { $or: [{ 'headword.display': regex }, { 'headword.normalized': regex }, { 'headword.variants': regex }] }]
    }
    if (input.jyutping) filter['phonetic.jyutping'] = new RegExp(escapeRegex(input.jyutping), 'i')
    const dialectName = normalizeDialectName(input.dialectName)
    if (dialectName) filter['dialect.name'] = dialectName
    if (input.status) filter.status = input.status
    if (input.category) filter['meta.category'] = new RegExp(escapeRegex(input.category), 'i')
    if (input.register) filter['meta.register'] = input.register

    const visibilityFilter = buildEntryVisibilityFilter(ctx?.actor)
    if (visibilityFilter) {
      filter.$and = [...(filter.$and || []), visibilityFilter]
    }

    const [entries, total] = await Promise.all([
      Entry.find(filter).sort({ updatedAt: -1 }).skip((input.page - 1) * input.perPage).limit(input.perPage).lean(),
      Entry.countDocuments(filter)
    ])
    const summaries = entries.map(compactEntrySummary)

    if (total === 0) {
      const fallbackSuggestions: string[] = []
      if (dialectName) fallbackSuggestions.push('嘗試移除方言限制重新搜尋。')
      if (input.jyutping) fallbackSuggestions.push('嘗試只用部分粵拼（如聲母或韻母）搜尋。')
      if (input.headword) fallbackSuggestions.push('嘗試用釋義關鍵詞在 query 中搜尋。')
      if (input.category) fallbackSuggestions.push('嘗試用更短的分類關鍵詞。')
      if (!input.headword && !input.jyutping && trimmedQuery) {
        fallbackSuggestions.push('嘗試把搜尋詞拆分，分別填入 headword 或 jyutping 欄位。')
      }

      const semanticKeywords = ['動物', '植物', '食物', '身體', '顏色', '天氣', '情緒', '相關', '類', '有關', '含有', '包含']
      const isSemanticQuery = trimmedQuery && semanticKeywords.some(kw => trimmedQuery.includes(kw))
      if (isSemanticQuery) {
        fallbackSuggestions.unshift('語義搜尋建議使用 jyutcollab.plan_advanced_filter 生成進階篩選條件，再用 jyutcollab.apply_entry_filters 套用到詞條表格。')
      }

      return {
        ok: true,
        data: { entries: [], page: input.page, perPage: input.perPage, total: 0 },
        summary: '找不到符合條件的詞條。',
        warnings: fallbackSuggestions,
        nextAction: isSemanticQuery
          ? '使用 jyutcollab.plan_advanced_filter 把自然語言轉換為進階篩選條件。'
          : fallbackSuggestions.length > 0
            ? fallbackSuggestions[0]
            : '嘗試放寬搜尋條件或使用不同關鍵詞。'
      }
    }

    return {
      ok: true,
      data: { entries: summaries, page: input.page, perPage: input.perPage, total },
      summary: `找到 ${total} 個詞條，返回 ${summaries.length} 個。`,
      nextAction: '需要查看完整內容時，使用 jyutcollab.get_entry_detail。如果需要更精確的篩選，可使用 jyutcollab.plan_advanced_filter 生成進階篩選條件。'
    }
  }
}

export const getEntryDetailTool: AgentToolDefinition<z.infer<typeof EntryDetailInput>> = {
  name: 'jyutcollab.get_entry_detail',
  description: '讀取單個詞條的完整詳情，包括詞頭、方言、音系、義項、例句、分類和狀態。不修改資料。',
  risk: 'safe',
  inputSchema: EntryDetailInput,
  async execute(input, ctx) {
    await connectDB()
    const conditions: Record<string, unknown>[] = [{ id: input.id }]
    if (/^[a-f\d]{24}$/i.test(input.id)) conditions.push({ _id: input.id })
    const entry = await Entry.findOne({ $or: conditions }).lean()

    if (!entry || !canViewEntry(entry, ctx?.actor)) {
      return {
        ok: false,
        summary: '找不到指定詞條或無權訪問。',
        warnings: ['該詞條不存在或尚未公開。'],
        nextAction: '確認詞條 ID 後重試。'
      }
    }

    return {
      ok: true,
      data: { entry: redactAgentPayload(entry) },
      summary: `已讀取詞條「${entry.headword?.display ?? input.id}」。`,
      nextAction: '如需修改，後續必須經過草稿或審核確認流程。'
    }
  }
}

export const checkDuplicateTool: AgentToolDefinition<z.infer<typeof DuplicateCheckInput>> = {
  name: 'jyutcollab.check_duplicate',
  description: '檢查同方言阻塞性重複與其他方言參考詞條。',
  risk: 'safe',
  inputSchema: DuplicateCheckInput,
  async execute(input, ctx) {
    await connectDB()
    const normalizedHeadword = convertToHongKongTraditional(input.headword)
    const headwordCandidates = [...new Set([input.headword, normalizedHeadword].filter(Boolean))]
    const headwordMatch = {
      $or: [
        { 'headword.display': { $in: headwordCandidates } },
        { 'headword.normalized': { $in: headwordCandidates } }
      ]
    }

    const excludeConditions: Record<string, unknown>[] = []
    if (input.excludeId) {
      excludeConditions.push({ id: { $ne: input.excludeId } })
      if (/^[a-f\d]{24}$/i.test(input.excludeId)) excludeConditions.push({ _id: { $ne: input.excludeId } })
    }

    const dialect = normalizeDialectName(input.dialect) || input.dialect
    const visibilityFilter = buildEntryVisibilityFilter(ctx?.actor)

    const sameDialectFilter: Record<string, unknown> = {
      'dialect.name': dialect,
      $and: [headwordMatch, ...excludeConditions]
    }
    const otherDialectsFilter: Record<string, unknown> = {
      'dialect.name': { $ne: dialect },
      $and: [headwordMatch, ...excludeConditions, ...(visibilityFilter ? [visibilityFilter] : [])]
    }

    const [sameDialectRaw, otherDialectsRaw] = await Promise.all([
      Entry.find(sameDialectFilter)
        .select('id headword dialect status createdBy senses meta theme createdAt')
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      Entry.find(otherDialectsFilter)
        .select('id headword dialect status createdBy senses meta theme createdAt')
        .sort({ createdAt: -1 })
        .limit(20)
        .lean()
    ])

    const visibleSameDialect = sameDialectRaw.filter(entry => canViewEntry(entry, ctx?.actor))
    const hiddenSameDialectCount = sameDialectRaw.length - visibleSameDialect.length
    const sameDialect = visibleSameDialect.map(compactEntrySummary)
    const otherDialects = otherDialectsRaw.map(compactEntrySummary)
    const duplicateRisk = sameDialectRaw.length > 0

    const warnings: string[] = []
    if (duplicateRisk) warnings.push('同方言重複應阻止直接建立新草稿。')
    if (hiddenSameDialectCount > 0) {
      warnings.push(`其中包含 ${hiddenSameDialectCount} 個尚未公開的同方言詞條（基於權限已隱藏詳情）。`)
    }

    return {
      ok: true,
      data: {
        duplicateRisk,
        sameDialectCount: sameDialectRaw.length,
        hiddenSameDialectCount,
        sameDialect,
        otherDialects
      },
      summary: duplicateRisk
        ? `「${normalizedHeadword}」在 ${dialect} 已有 ${sameDialectRaw.length} 個同方言詞條。`
        : `「${normalizedHeadword}」在 ${dialect} 未發現同方言重複。`,
      warnings,
      nextAction: otherDialects.length > 0 ? '可參考其他方言詞條內容，但不視為阻塞性重複。' : '可繼續草稿準備流程。'
    }
  }
}

export function createReadOnlyJyutCollabTools() {
  return [
    listDialectsTool,
    searchEntriesTool,
    getEntryDetailTool,
    checkDuplicateTool
  ]
}

export function isKnownDialectId(value: string): boolean {
  return (DIALECT_IDS as readonly string[]).includes(value)
}
