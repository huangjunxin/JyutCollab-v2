import { z } from 'zod'
import { connectDB } from '../../utils/db'
import { Entry } from '../../utils/Entry'
import { getReviewableDialects } from '../../utils/auth'
import { isValidObjectId } from '../../utils/validation'

const QuerySchema = z.object({
  headword: z.string().min(1).max(200),
  dialect: z.string().min(1).max(50),
  excludeId: z.string().max(64).optional()
})

/** 同方言 / 其他方言詞條均帶 senses、theme、meta 供前端預覽釋義與分類 */
const mapEntryWithPreview = (e: any) => ({
  id: e.id || e._id?.toString(),
  headword: e.headword,
  dialect: e.dialect,
  status: e.status,
  createdAt: e.createdAt?.toISOString?.() || e.createdAt,
  senses: e.senses,
  theme: e.theme,
  meta: e.meta
})

/**
 * 檢查數據庫中是否已有相同詞頭的詞條（用於新建時重複性與參考提示）。
 * 需認證；非審核員/管理員僅能檢視已發佈或本人建立的詞條。
 */
export default defineEventHandler(async (event) => {
  try {
    const auth = event.context.auth
    if (!auth) {
      throw createError({
        statusCode: 401,
        message: '請先登錄'
      })
    }

    await connectDB()

    const query = getQuery(event)
    const validated = QuerySchema.safeParse(query)
    if (!validated.success) {
      throw createError({
        statusCode: 400,
        message: '請提供 headword 與 dialect 參數'
      })
    }

    const { headword, dialect, excludeId } = validated.data
    const displayTrimmed = headword.trim()
    if (!displayTrimmed) {
      return { sameDialect: [], otherDialects: [] }
    }

    const excludeFilter: Record<string, any> = {}
    if (excludeId) {
      excludeFilter.id = { $ne: excludeId }
      if (isValidObjectId(excludeId)) {
        excludeFilter._id = { $ne: excludeId }
      }
    }

    const reviewScope = getReviewableDialects(auth)
    const visibilityFilter: Record<string, any> = reviewScope === 'all'
      ? {}
      : reviewScope.length > 0
        ? { $or: [{ status: 'approved' }, { createdBy: auth.id }, { 'dialect.name': { $in: reviewScope } }] }
        : { $or: [{ status: 'approved' }, { createdBy: auth.id }] }

    const [sameDialectRaw, otherDialectsRaw] = await Promise.all([
      Entry.find({
        'headword.display': displayTrimmed,
        'dialect.name': dialect,
        ...excludeFilter,
        ...visibilityFilter
      })
        .select('id headword dialect status createdAt senses theme meta')
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      Entry.find({
        'headword.display': displayTrimmed,
        'dialect.name': { $ne: dialect },
        ...excludeFilter,
        ...visibilityFilter
      })
        .select('id headword dialect status createdAt senses theme meta')
        .sort({ createdAt: -1 })
        .limit(20)
        .lean()
    ])

    return {
      sameDialect: sameDialectRaw.map(mapEntryWithPreview),
      otherDialects: otherDialectsRaw.map(mapEntryWithPreview)
    }
  } catch (error: any) {
    console.error('Check duplicate error:', error.message || error)
    if (process.dev) console.error('Error stack:', error.stack)
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '重複性檢測失敗'
    })
  }
})
