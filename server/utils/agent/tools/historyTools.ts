import { z } from 'zod'
import { connectDB } from '../../db'
import { EditHistory } from '../../EditHistory'
import { Entry } from '../../Entry'
import { convertToHongKongTraditional } from '../../textConversion'
import { User } from '../../User'
import type { AgentToolDefinition } from '../core/contracts'
import { buildEntryVisibilityFilter, canViewEntry } from '../policies/visibility'
import { normalizeDialectName } from './readOnlyJyutCollab'

const SearchHistoriesInput = z.object({
  entryQuery: z.string().trim().max(200).optional(),
  action: z.enum(['create', 'update', 'delete', 'status_change']).optional(),
  userScope: z.enum(['me', 'all', 'specific']).default('me'),
  specificUserId: z.string().trim().max(100).optional(),
  page: z.number().int().min(1).default(1),
  perPage: z.number().int().min(1).max(20).default(10)
})

const GetEntryHistoryInput = z.object({
  entryId: z.string().trim().max(200).optional(),
  headword: z.string().trim().max(200).optional(),
  dialect: z.string().trim().max(100).optional(),
  limit: z.number().int().min(1).max(20).default(5)
})

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function compactHistorySummary(history: any) {
  const before = history.beforeSnapshot
  const after = history.afterSnapshot
  const headword = after?.headword?.display || before?.headword?.display || after?.text || before?.text || ''
  const dialect = after?.dialect?.name || before?.dialect?.name || ''
  return {
    id: String(history._id),
    entryId: history.entryId,
    action: history.action,
    headword,
    dialect,
    changedFields: history.changedFields || [],
    comment: history.comment,
    isReverted: history.isReverted || false,
    createdAt: history.createdAt?.toISOString?.() || String(history.createdAt),
    userId: history.userId
  }
}

export const searchHistoriesTool: AgentToolDefinition<z.infer<typeof SearchHistoriesInput>> = {
  name: 'jyutcollab.search_histories',
  description: '按詞頭、動作類型和用戶範圍查詢編輯歷史記錄。',
  risk: 'safe',
  inputSchema: SearchHistoriesInput,
  async execute(input, ctx) {
    await connectDB()

    const actorId = ctx.actor?.id
    if (!actorId) {
      return { ok: false, summary: '需要登入才能查詢編輯歷史。' }
    }

    const actorUser = await User.findById(actorId).select('_id role').lean()
    if (!actorUser) {
      return { ok: false, summary: '無法確認用戶身份。' }
    }

    const actorRole = actorUser.role
    const filter: Record<string, any> = {}

    if (input.entryQuery) {
      const escaped = escapeRegex(input.entryQuery)
      const searchRegex = new RegExp(escaped, 'i')
      filter.$or = [
        { entryId: searchRegex },
        { 'beforeSnapshot.id': searchRegex },
        { 'afterSnapshot.id': searchRegex },
        { 'beforeSnapshot.headword.display': searchRegex },
        { 'afterSnapshot.headword.display': searchRegex },
        { 'beforeSnapshot.text': searchRegex },
        { 'afterSnapshot.text': searchRegex }
      ]
    }

    if (input.action) {
      filter.action = input.action
    }

    if (actorRole === 'contributor') {
      filter.userId = actorId
    } else if (input.userScope === 'me') {
      filter.userId = actorId
    } else if (input.userScope === 'specific') {
      if (!input.specificUserId) {
        return {
          ok: false,
          summary: '查詢指定用戶歷史時必須提供 specificUserId。',
          nextAction: '請提供具體的用戶 ID，或將 userScope 設為 me 或 all。'
        }
      }
      filter.userId = input.specificUserId
    }

    const skip = (input.page - 1) * input.perPage
    const [histories, total] = await Promise.all([
      EditHistory.find(filter).sort({ createdAt: -1 }).skip(skip).limit(input.perPage).lean(),
      EditHistory.countDocuments(filter)
    ])

    const userIds = [...new Set(histories.map((h: any) => h.userId))]
    const users = await User.find({ _id: { $in: userIds } }).select('_id username displayName').lean()
    const userMap = new Map(users.map((u: any) => [u._id.toString(), u]))

    const summaries = histories.map((h: any) => {
      const compact = compactHistorySummary(h)
      const user = userMap.get(h.userId)
      return {
        ...compact,
        user: user ? { username: user.username, displayName: user.displayName } : undefined
      }
    })

    return {
      ok: true,
      data: { histories: summaries, page: input.page, perPage: input.perPage, total },
      summary: `找到 ${total} 條編輯歷史，返回 ${summaries.length} 條。`,
      nextAction: '可前往 /histories 查看完整歷史，或使用 jyutcollab.get_entry_history 查看單個詞條的變更。'
    }
  }
}

export const getEntryHistoryTool: AgentToolDefinition<z.infer<typeof GetEntryHistoryInput>> = {
  name: 'jyutcollab.get_entry_history',
  description: '查詢單個詞條的編輯歷史，回答「誰改過、改了什麼」。',
  risk: 'safe',
  inputSchema: GetEntryHistoryInput,
  async execute(input, ctx) {
    await connectDB()

    const actorId = ctx.actor?.id
    if (!actorId) {
      return { ok: false, summary: '需要登入才能查詢編輯歷史。' }
    }

    const actorUser = await User.findById(actorId).select('_id role').lean()
    if (!actorUser) {
      return { ok: false, summary: '無法確認用戶身份。' }
    }

    if (!input.entryId && !input.headword) {
      return {
        ok: false,
        summary: '需要提供 entryId 或 headword 才能查詢歷史。',
        nextAction: '提供詞條 ID 或詞頭。'
      }
    }

    const actorForVisibility = { id: actorId, role: actorUser.role }
    const visibilityFilter = buildEntryVisibilityFilter(actorForVisibility)
    const normalizedDialect = normalizeDialectName(input.dialect)

    let entryObjectId: string | undefined
    let entryCustomId: string | undefined
    let resolvedHeadword: string | undefined

    if (input.entryId) {
      const idConditions: Record<string, unknown>[] = [{ id: input.entryId }]
      if (/^[a-f\d]{24}$/i.test(input.entryId)) idConditions.push({ _id: input.entryId })
      const entry = await Entry.findOne({ $or: idConditions })
        .select('_id id headword dialect status createdBy')
        .lean()

      if (entry) {
        if (!canViewEntry(entry, actorForVisibility)) {
          return {
            ok: false,
            summary: '找不到指定詞條或無權訪問。',
            nextAction: '確認詞條 ID 後重試。'
          }
        }
        entryObjectId = String(entry._id)
        entryCustomId = entry.id
        resolvedHeadword = entry.headword?.display
      } else {
        // Entry may have been deleted; allow matching history records by provided ID
        if (/^[a-f\d]{24}$/i.test(input.entryId)) entryObjectId = input.entryId
        else entryCustomId = input.entryId
      }
    } else if (input.headword) {
      const traditionalHeadword = convertToHongKongTraditional(input.headword)
      const candidates = [...new Set([input.headword, traditionalHeadword].filter(Boolean))]
      const entryFilter: Record<string, unknown> = {
        $and: [
          {
            $or: [
              { 'headword.display': { $in: candidates } },
              { 'headword.normalized': { $in: candidates } }
            ]
          },
          ...(normalizedDialect ? [{ 'dialect.name': normalizedDialect }] : []),
          ...(visibilityFilter ? [visibilityFilter] : [])
        ]
      }
      const entry = await Entry.findOne(entryFilter)
        .select('_id id headword dialect status createdBy')
        .sort({ updatedAt: -1 })
        .lean()
      if (!entry) {
        return {
          ok: false,
          summary: `找不到詞頭為「${input.headword}」${normalizedDialect ? `、方言為「${normalizedDialect}」` : ''}的詞條，或您無權訪問。`,
          nextAction: '確認詞頭和方言後重試，或使用 jyutcollab.search_entries 先搜尋。'
        }
      }
      entryObjectId = String(entry._id)
      entryCustomId = entry.id
      resolvedHeadword = entry.headword?.display
    }

    const historyOrConditions: Record<string, unknown>[] = []
    if (entryObjectId) historyOrConditions.push({ entryId: entryObjectId })
    if (entryCustomId) {
      historyOrConditions.push(
        { entryId: entryCustomId },
        { 'beforeSnapshot.id': entryCustomId },
        { 'afterSnapshot.id': entryCustomId }
      )
    }

    const filter: Record<string, unknown> = { $or: historyOrConditions }
    if (actorUser.role === 'contributor') {
      filter.userId = actorId
    }

    const histories = await EditHistory.find(filter)
      .sort({ createdAt: -1 })
      .limit(input.limit)
      .lean()

    const displayEntryId = entryCustomId || entryObjectId || input.entryId || ''

    if (!histories.length) {
      return {
        ok: true,
        data: { entryId: displayEntryId, headword: resolvedHeadword, histories: [], total: 0 },
        summary: `詞條「${resolvedHeadword || displayEntryId}」沒有編輯歷史記錄。`,
        nextAction: '可能是新詞條或您無權查看其他用戶的歷史。'
      }
    }

    const userIds = [...new Set(histories.map((h: any) => h.userId))]
    const users = await User.find({ _id: { $in: userIds } }).select('_id username displayName').lean()
    const userMap = new Map(users.map((u: any) => [u._id.toString(), u]))

    const summaries = histories.map((h: any) => {
      const compact = compactHistorySummary(h)
      const user = userMap.get(h.userId)
      return {
        ...compact,
        user: user ? { username: user.username, displayName: user.displayName } : undefined
      }
    })

    const headword = resolvedHeadword || summaries[0]?.headword || displayEntryId

    return {
      ok: true,
      data: { entryId: displayEntryId, headword, histories: summaries, total: summaries.length },
      summary: `「${headword}」共 ${summaries.length} 條歷史記錄。最近一次：${summaries[0]?.user?.displayName || '未知用戶'} 在 ${summaries[0]?.createdAt} 進行了「${summaries[0]?.action}」操作。`,
      nextAction: '可前往 /histories 查看完整歷史頁面。'
    }
  }
}

export function createHistoryTools() {
  return [searchHistoriesTool, getEntryHistoryTool]
}
