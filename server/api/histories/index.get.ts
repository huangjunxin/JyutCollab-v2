import { z } from 'zod'
import type { EditHistory as EditHistoryType, PaginatedResponse } from '../../../shared/history'
import { DIALECT_IDS, DIALECT_LABELS } from '../../../shared/dialects'
import { isValidObjectId } from '../../utils/validation'

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const QuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(20),
  query: z.string().max(100, '搜尋關鍵字過長').optional(),
  entryId: z.string().max(100).optional(),
  action: z.enum(['create', 'update', 'delete', 'status_change']).optional(),
  userId: z.string().max(64).optional(),
  dialectName: z.string().max(50).optional(),
  themeIdL3: z.coerce.number().int().optional()
})

export default defineEventHandler(async (event): Promise<PaginatedResponse<EditHistoryType>> => {
  try {
    if (!event.context.auth) {
      throw createError({
        statusCode: 401,
        message: '請先登錄'
      })
    }

    await connectDB()

    const rawQuery = getQuery(event)
    const validated = QuerySchema.safeParse(rawQuery)

    if (!validated.success) {
      const issues = validated.error?.issues ?? []
      console.error('[Histories API] Validation error:', issues)
      throw createError({
        statusCode: 400,
        message: issues[0]?.message || '查詢參數無效'
      })
    }

    const { page, perPage, query: searchQuery, entryId, action, userId: userIdParam, dialectName, themeIdL3 } = validated.data

    const userRole = event.context.auth.role
    const userId = event.context.auth.id

    const filter: Record<string, unknown> = {}

    const trimmedSearch = searchQuery?.trim()
    if (trimmedSearch) {
      const escaped = escapeRegex(trimmedSearch)
      filter.$or = [
        { entryId: { $regex: escaped, $options: 'i' } },
        { 'beforeSnapshot.id': { $regex: escaped, $options: 'i' } },
        { 'afterSnapshot.id': { $regex: escaped, $options: 'i' } },
        { 'beforeSnapshot.headword.display': { $regex: escaped, $options: 'i' } },
        { 'afterSnapshot.headword.display': { $regex: escaped, $options: 'i' } },
        { 'beforeSnapshot.headword.normalized': { $regex: escaped, $options: 'i' } },
        { 'afterSnapshot.headword.normalized': { $regex: escaped, $options: 'i' } },
        { 'beforeSnapshot.headword.variants': { $regex: escaped, $options: 'i' } },
        { 'afterSnapshot.headword.variants': { $regex: escaped, $options: 'i' } },
        { 'beforeSnapshot.text': { $regex: escaped, $options: 'i' } },
        { 'afterSnapshot.text': { $regex: escaped, $options: 'i' } }
      ]
    }

    if (entryId && !trimmedSearch) {
      const escapedEntryId = escapeRegex(entryId)
      const searchRegex = new RegExp(escapedEntryId, 'i')
      filter.$or = [
        { entryId },
        { 'beforeSnapshot.id': entryId },
        { 'afterSnapshot.id': entryId },
        { 'beforeSnapshot.headword.display': searchRegex },
        { 'afterSnapshot.headword.display': searchRegex },
        { 'beforeSnapshot.headword.normalized': searchRegex },
        { 'afterSnapshot.headword.normalized': searchRegex },
        { 'beforeSnapshot.headword.variants': searchRegex },
        { 'afterSnapshot.headword.variants': searchRegex },
        { 'beforeSnapshot.text': searchRegex },
        { 'afterSnapshot.text': searchRegex }
      ]
    }

    if (action && ['create', 'update', 'delete', 'status_change'].includes(action)) {
      filter.action = action
    }

    if (userRole === 'contributor') {
      filter.userId = userId
    } else if (userIdParam === 'me') {
      filter.userId = userId
    } else if (userIdParam) {
      filter.userId = userIdParam
    }

    if (dialectName) {
      const trimmedDialect = dialectName.trim()
      if (trimmedDialect && trimmedDialect !== '全部方言') {
        const dialectLabelToId = new Map(Object.entries(DIALECT_LABELS).map(([id, label]) => [label, id]))
        const resolvedDialect = DIALECT_IDS.includes(trimmedDialect as any)
          ? trimmedDialect
          : dialectLabelToId.get(trimmedDialect)
        if (!resolvedDialect) {
          throw createError({
            statusCode: 400,
            message: `無效的方言篩選值：${trimmedDialect}`
          })
        }
        const dialectOr = [
          { 'beforeSnapshot.dialect.name': resolvedDialect },
          { 'afterSnapshot.dialect.name': resolvedDialect }
        ]
        if (filter.$or) {
          filter.$and = [
            { $or: filter.$or },
            { $or: dialectOr }
          ]
          delete filter.$or
        } else {
          filter.$or = dialectOr
        }
      }
    }

    if (themeIdL3) {
      const themeOr = [
        { 'beforeSnapshot.theme.level3Id': themeIdL3 },
        { 'afterSnapshot.theme.level3Id': themeIdL3 }
      ]
      if (filter.$or) {
        filter.$and = [
          { $or: filter.$or },
          { $or: themeOr }
        ]
        delete filter.$or
      } else if (Array.isArray(filter.$and)) {
        filter.$and.push({ $or: themeOr })
      } else {
        filter.$or = themeOr
      }
    }

    const skip = (page - 1) * perPage
    const [histories, total] = await Promise.all([
      EditHistory.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(perPage)
        .lean(),
      EditHistory.countDocuments(filter)
    ])

    // 過濾非 ObjectId 字串（例如 system:faanjyut_import），避免 Mongoose CastError
    const validUserIds = [...new Set(histories.map(h => h.userId).filter(isValidObjectId))]
    const users = validUserIds.length > 0
      ? await User.find({ _id: { $in: validUserIds } })
          .select('_id username displayName')
          .lean()
      : []
    const userMap = new Map(users.map(u => [u._id.toString(), u]))
    const entryObjectIds = [...new Set(histories.map(h => h.entryId).filter(Boolean))]
    const validEntryObjectIds = entryObjectIds.filter(id => /^[a-f\d]{24}$/i.test(id))
    const currentEntries = validEntryObjectIds.length > 0
      ? await Entry.find({ _id: { $in: validEntryObjectIds } }).select('_id status').lean()
      : []
    const entryStatusMap = new Map(currentEntries.map((entry: any) => [entry._id.toString(), entry.status]))

    const data = histories.map(h => {
      const u = userMap.get(h.userId)
      return {
        id: h._id.toString(),
        entryId: h.entryId,
        entryStatus: entryStatusMap.get(h.entryId),
        userId: h.userId,
        beforeSnapshot: h.beforeSnapshot,
        afterSnapshot: h.afterSnapshot,
        changedFields: h.changedFields,
        action: h.action,
        comment: h.comment,
        createdAt: h.createdAt.toISOString(),
        isReverted: h.isReverted || false,
        revertedAt: h.revertedAt?.toISOString(),
        revertedBy: h.revertedBy,
        user: u ? {
          id: u._id.toString(),
          username: u.username,
          displayName: u.displayName
        } : undefined
      }
    })

    return {
      data,
      total,
      page,
      perPage,
      totalPages: Math.ceil(total / perPage)
    }
  } catch (error: any) {
    console.error('Get histories error:', error)
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '獲取歷史記錄失敗'
    })
  }
})
