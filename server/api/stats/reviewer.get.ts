/**
 * 返回審核相關統計：待審核總數、我已審核數量。
 * 僅審核員、管理員或擁有方言審核權限的用戶可調用。
 */
import { getReviewableDialects } from '../../utils/auth'

export default defineEventHandler(async (event) => {
  if (!event.context.auth) {
    throw createError({
      statusCode: 401,
      message: '請先登錄'
    })
  }

  const user = event.context.auth
  const reviewScope = getReviewableDialects(user)
  if (reviewScope !== 'all' && reviewScope.length === 0) {
    throw createError({
      statusCode: 403,
      message: '無權訪問審核統計'
    })
  }

  const userId = user.id

  try {
    await connectDB()

    const pendingFilter: Record<string, unknown> = {
      status: 'pending_review',
      sourceBook: { $ne: 'faanjyut' }
    }
    if (reviewScope !== 'all') {
      pendingFilter['dialect.name'] = { $in: reviewScope }
    }

    const [pending, reviewedByMe] = await Promise.all([
      Entry.countDocuments(pendingFilter),
      Entry.countDocuments({ reviewedBy: userId })
    ])

    return { pending, reviewedByMe }
  } catch (error: any) {
    console.error('[Stats Reviewer API]', error)
    if (error?.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '獲取審核統計失敗'
    })
  }
})
