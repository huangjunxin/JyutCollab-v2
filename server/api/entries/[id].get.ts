import { canReviewDialect, getActiveAuthUserById } from '../../utils/auth'
import { getClientIp, isValidObjectId } from '../../utils/validation'

const VIEW_DEDUP_TTL_MS = 5 * 60_000
const VIEW_DEDUP_MAX_KEYS = 5_000
const recentViews = new Map<string, number>()

function shouldCountView(entryKey: string, viewerKey: string): boolean {
  const now = Date.now()
  const key = `${entryKey}:${viewerKey}`
  const lastSeen = recentViews.get(key)
  if (lastSeen && now - lastSeen < VIEW_DEDUP_TTL_MS) {
    return false
  }
  if (recentViews.size >= VIEW_DEDUP_MAX_KEYS) {
    for (const [k, ts] of recentViews) {
      if (now - ts >= VIEW_DEDUP_TTL_MS) recentViews.delete(k)
    }
    while (recentViews.size >= VIEW_DEDUP_MAX_KEYS) {
      const oldest = recentViews.keys().next().value
      if (oldest === undefined) break
      recentViews.delete(oldest)
    }
  }
  recentViews.set(key, now)
  return true
}

export default defineEventHandler(async (event) => {
  try {
    await connectDB()

    const id = getRouterParam(event, 'id')
    if (!id) {
      throw createError({
        statusCode: 400,
        message: '缺少詞條ID'
      })
    }

    const lookupConditions: Record<string, any>[] = [{ id }]
    if (isValidObjectId(id)) {
      lookupConditions.push({ _id: id })
    }

    const entry = await Entry.findOne({ $or: lookupConditions }).lean()

    if (!entry) {
      throw createError({
        statusCode: 404,
        message: '詞條不存在'
      })
    }

    const session = await getUserSession(event)
    const viewer = session?.user?.id ? await getActiveAuthUserById(session.user.id) : null
    const canReview = viewer ? canReviewDialect(viewer, entry.dialect?.name || '') : false
    const isOwner = viewer?.id === entry.createdBy
    const canSeeInternal = canReview || isOwner
    const canView = entry.status === 'approved' || canSeeInternal

    if (!canView) {
      throw createError({
        statusCode: 404,
        message: '詞條不存在'
      })
    }

    // 短時去重後異步更新瀏覽計數，避免未認證 GET 同步寫放大與爬蟲刷量
    const viewerKey = viewer?.id || getClientIp(event)
    const counted = shouldCountView(entry._id.toString(), viewerKey)
    if (counted) {
      Entry.updateOne({ _id: entry._id }, { $inc: { viewCount: 1 } })
        .exec()
        .catch(err => console.error('[Entry ViewCount] update failed:', err))
    }
    const currentViewCount = (entry.viewCount ?? 0) + (counted ? 1 : 0)

    // 解析提交者顯示名稱（優先顯示名稱，其次用戶名）
    let createdByDisplay: string | undefined
    if (entry.createdBy) {
      const creator = await User.findOne(
        isValidObjectId(entry.createdBy) ? { _id: entry.createdBy } : { username: entry.createdBy }
      )
        .select('username displayName')
        .lean()
      if (creator) {
        createdByDisplay = (creator as any).displayName || (creator as any).username
      } else if (canSeeInternal) {
        createdByDisplay = entry.createdBy
      }
    }

    return {
      success: true,
      data: {
        id: entry.id || entry._id.toString(),
        version: (entry as any).__v ?? 0,
        sourceBook: entry.sourceBook,
        lexemeId: entry.lexemeId,
        morphemeRefs: entry.morphemeRefs,
        dialect: entry.dialect,
        headword: entry.headword,
        phonetic: entry.phonetic,
        entryType: entry.entryType,
        senses: entry.senses,
        refs: entry.refs,
        theme: entry.theme,
        meta: entry.meta,
        text: entry.headword?.display,
        textNormalized: entry.headword?.normalized,
        region: entry.dialect?.name,
        themeIdL1: entry.theme?.level1Id,
        themeIdL2: entry.theme?.level2Id,
        themeIdL3: entry.theme?.level3Id,
        definition: entry.senses?.[0]?.definition,
        usageNotes: entry.meta?.usage,
        examples: entry.senses?.[0]?.examples?.map((ex: any) => ({
          sentence: ex.text,
          text: ex.text,
          jyutping: ex.jyutping,
          translation: ex.translation,
          explanation: ex.explanation,
          scenario: ex.scenario
        })),
        phoneticNotation: entry.phonetic?.jyutping?.join('; '),
        notationSystem: 'jyutping' as const,
        status: entry.status,
        createdBy: createdByDisplay,
        ...(canSeeInternal
          ? {
              contributorId: entry.createdBy,
              updatedBy: entry.updatedBy,
              reviewedBy: entry.reviewedBy,
              reviewedAt: entry.reviewedAt?.toISOString?.(),
              reviewNotes: entry.reviewNotes
            }
          : {}),
        viewCount: currentViewCount,
        likeCount: entry.likeCount,
        createdAt: entry.createdAt?.toISOString?.() || entry.createdAt,
        updatedAt: entry.updatedAt?.toISOString?.() || entry.updatedAt
      }
    }
  } catch (error: any) {
    console.error('Get entry error:', error)
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '獲取詞條失敗'
    })
  }
})
