/**
 * 返回審核員的增強統計數據
 * 包括：緊急度分桶、審核效率、按方言待審核分布等
 */
import { Entry } from '../../../utils/Entry'
import { connectDB } from '../../../utils/db'
import { getReviewableDialects } from '../../../utils/auth'

interface UrgencyBucket {
  range: string
  count: number
}

interface DialectPending {
  dialect: string
  pending: number
  total: number
}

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

    const scopeMatch: Record<string, unknown> = { sourceBook: { $ne: 'faanjyut' } }
    if (reviewScope !== 'all') {
      scopeMatch['dialect.name'] = { $in: reviewScope }
    }
    const pendingMatch = { ...scopeMatch, status: 'pending_review' }

    const now = new Date()
    const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)
    const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000)
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)

    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const weekAgo = new Date(today)
    weekAgo.setDate(weekAgo.getDate() - 7)

    const [
      pending,
      reviewedByMe,
      within24h,
      within3Days,
      within7Days,
      over7Days,
      dialectAggregation,
      dialectTotals,
      perfAgg,
      todayReviewed,
      thisWeekReviewed
    ] = await Promise.all([
      Entry.countDocuments(pendingMatch),
      Entry.countDocuments({ reviewedBy: userId }),
      Entry.countDocuments({ ...pendingMatch, createdAt: { $gte: oneDayAgo } }),
      Entry.countDocuments({ ...pendingMatch, createdAt: { $gte: threeDaysAgo, $lt: oneDayAgo } }),
      Entry.countDocuments({ ...pendingMatch, createdAt: { $gte: sevenDaysAgo, $lt: threeDaysAgo } }),
      Entry.countDocuments({ ...pendingMatch, createdAt: { $lt: sevenDaysAgo } }),
      Entry.aggregate([
        { $match: pendingMatch },
        { $group: { _id: '$dialect.name', pending: { $sum: 1 } } },
        { $sort: { pending: -1 } },
        { $limit: 10 }
      ]),
      Entry.aggregate([
        { $match: scopeMatch },
        { $group: { _id: '$dialect.name', total: { $sum: 1 } } }
      ]),
      // 在資料庫端直接聚合平均審核時長與通過率，避免將全部已審核詞條載入記憶體
      Entry.aggregate([
        {
          $match: {
            reviewedBy: userId,
            reviewedAt: { $type: 'date' },
            createdAt: { $type: 'date' }
          }
        },
        {
          $group: {
            _id: null,
            avgHours: {
              $avg: {
                $divide: [{ $subtract: ['$reviewedAt', '$createdAt'] }, 3600000]
              }
            },
            approvedCount: {
              $sum: { $cond: [{ $eq: ['$status', 'approved'] }, 1, 0] }
            },
            rejectedCount: {
              $sum: { $cond: [{ $eq: ['$status', 'rejected'] }, 1, 0] }
            }
          }
        }
      ]),
      Entry.countDocuments({ reviewedBy: userId, reviewedAt: { $gte: today } }),
      Entry.countDocuments({ reviewedBy: userId, reviewedAt: { $gte: weekAgo } })
    ])

    const urgencyBuckets: UrgencyBucket[] = [
      { range: '24小時內', count: within24h },
      { range: '1-3天', count: within3Days },
      { range: '3-7天', count: within7Days },
      { range: '7天以上', count: over7Days }
    ]

    const dialectTotalMap = new Map(dialectTotals.map((d: any) => [d._id, d.total]))
    const byDialect: DialectPending[] = dialectAggregation.map((d: any) => ({
      dialect: d._id || '未知',
      pending: d.pending,
      total: dialectTotalMap.get(d._id) || 0
    }))

    const perf = perfAgg[0] || { avgHours: 0, approvedCount: 0, rejectedCount: 0 }
    const avgReviewTime = perf.avgHours ?? 0
    const decided = (perf.approvedCount || 0) + (perf.rejectedCount || 0)
    const myApprovalRate = decided > 0 ? perf.approvedCount / decided : 0

    return {
      pending,
      reviewedByMe,
      urgencyBuckets,
      byDialect,
      myPerformance: {
        avgReviewTime: Math.round(avgReviewTime * 10) / 10,
        approvalRate: Math.round(myApprovalRate * 100) / 100,
        todayReviewed,
        thisWeekReviewed
      }
    }
  } catch (error: any) {
    console.error('[Stats Reviewer Enhanced API]', error)
    if (error?.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '獲取審核統計失敗'
    })
  }
})
