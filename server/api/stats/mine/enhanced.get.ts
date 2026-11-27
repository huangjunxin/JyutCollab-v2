/**
 * 返回當前用戶的增強統計數據
 * 包括：按方言分布、按類型分布、最近7天活動、連續貢獻、審批通過率、每日活躍趨勢等
 */
import { Entry } from '../../../utils/Entry'
import { connectDB } from '../../../utils/db'
import { EditHistory } from '../../../utils/EditHistory'

interface DialectStat {
  dialect: string
  count: number
  approved: number
}

interface TypeStat {
  type: string
  count: number
}

interface DailyActivity {
  date: string
  created: number
  approved: number
  updated: number
}

export default defineEventHandler(async (event) => {
  if (!event.context.auth) {
    throw createError({
      statusCode: 401,
      message: '請先登錄'
    })
  }

  const userId = event.context.auth.id

  try {
    await connectDB()

    const baseFilter = { createdBy: userId }
    const now = new Date()
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)

    const [
      total,
      pending,
      approved,
      rejected,
      dialectAggregation,
      typeAggregation,
      dailyCreatedAgg,
      dailyUpdatedAgg,
      uniqueDateAgg,
      avgReviewAgg,
      entriesCreated7d,
      entriesApproved7d,
      entriesUpdated7d
    ] = await Promise.all([
      Entry.countDocuments(baseFilter),
      Entry.countDocuments({ ...baseFilter, status: 'pending_review' }),
      Entry.countDocuments({ ...baseFilter, status: 'approved' }),
      Entry.countDocuments({ ...baseFilter, status: 'rejected' }),
      Entry.aggregate([
        { $match: baseFilter },
        {
          $group: {
            _id: '$dialect.name',
            count: { $sum: 1 },
            approved: { $sum: { $cond: [{ $eq: ['$status', 'approved'] }, 1, 0] } }
          }
        },
        { $sort: { count: -1 } },
        { $limit: 10 }
      ]),
      Entry.aggregate([
        { $match: baseFilter },
        { $group: { _id: '$entryType', count: { $sum: 1 } } },
        { $sort: { count: -1 } }
      ]),
      // 最近 30 天每日建立/通過統計（數據庫端聚合）
      Entry.aggregate([
        { $match: { ...baseFilter, createdAt: { $gte: thirtyDaysAgo } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
            created: { $sum: 1 },
            approved: { $sum: { $cond: [{ $eq: ['$status', 'approved'] }, 1, 0] } }
          }
        }
      ]),
      // 最近 30 天每日更新統計
      EditHistory.aggregate([
        { $match: { userId, action: 'update', createdAt: { $gte: thirtyDaysAgo } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
            updated: { $sum: 1 }
          }
        }
      ]),
      // 按日期去重計算連續貢獻天數（避免 Entry.distinct('createdAt') 突破 16MB 上限）
      Entry.aggregate([
        { $match: { ...baseFilter, createdAt: { $type: 'date' } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }
          }
        },
        { $sort: { _id: -1 } }
      ]),
      // 平均審核時間（天）在 MongoDB 端直接計算
      Entry.aggregate([
        {
          $match: {
            ...baseFilter,
            status: { $in: ['approved', 'rejected'] },
            reviewedAt: { $type: 'date' },
            createdAt: { $type: 'date' }
          }
        },
        {
          $group: {
            _id: null,
            avgDays: {
              $avg: {
                $divide: [{ $subtract: ['$reviewedAt', '$createdAt'] }, 86400000]
              }
            }
          }
        }
      ]),
      Entry.countDocuments({ ...baseFilter, createdAt: { $gte: sevenDaysAgo } }),
      Entry.countDocuments({ ...baseFilter, status: 'approved', reviewedAt: { $gte: sevenDaysAgo } }),
      EditHistory.countDocuments({ userId, action: 'update', createdAt: { $gte: sevenDaysAgo } })
    ])

    const byDialect: DialectStat[] = dialectAggregation.map((d: any) => ({
      dialect: d._id || '未知',
      count: d.count,
      approved: d.approved
    }))

    const byType: TypeStat[] = typeAggregation.map((t: any) => ({
      type: t._id || '未知',
      count: t.count
    }))

    // 合併最近 30 天每日活動 Map
    const dailyActivityMap = new Map<string, { created: number; approved: number; updated: number }>()
    for (const row of dailyCreatedAgg) {
      if (!row._id) continue
      dailyActivityMap.set(row._id, {
        created: row.created || 0,
        approved: row.approved || 0,
        updated: 0
      })
    }
    for (const row of dailyUpdatedAgg) {
      if (!row._id) continue
      const existing = dailyActivityMap.get(row._id) || { created: 0, approved: 0, updated: 0 }
      existing.updated = row.updated || 0
      dailyActivityMap.set(row._id, existing)
    }

    const dailyActivity: DailyActivity[] = Array.from(dailyActivityMap.entries())
      .map(([date, stats]) => ({ date, ...stats }))
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-30)

    // 連續貢獻天數計算（過濾未來日期避免時區偏移誤計）
    const today = now.toISOString().split('T')[0]!
    const uniqueDates = uniqueDateAgg
      .map((d: any) => String(d._id || ''))
      .filter((d: string) => d.length === 10 && d <= today)

    let currentStreak = 0
    let longestStreak = 0

    if (uniqueDates.length > 0) {
      let tempStreak = 1
      for (let i = 1; i < uniqueDates.length; i++) {
        const prevDate = new Date(uniqueDates[i - 1]!)
        const currDate = new Date(uniqueDates[i]!)
        const diffDays = Math.round((prevDate.getTime() - currDate.getTime()) / 86400000)

        if (diffDays === 1) {
          tempStreak++
        } else {
          longestStreak = Math.max(longestStreak, tempStreak)
          tempStreak = 1
        }
      }
      longestStreak = Math.max(longestStreak, tempStreak)

      const lastContributionDate = uniqueDates[0]!
      const todayDate = new Date(today)
      const lastDate = new Date(lastContributionDate)
      const daysSinceLast = Math.round((todayDate.getTime() - lastDate.getTime()) / 86400000)

      if (daysSinceLast >= 0 && daysSinceLast <= 1) {
        let expectedDate = lastContributionDate
        for (const date of uniqueDates) {
          if (date === expectedDate) {
            currentStreak++
            const prev = new Date(expectedDate)
            prev.setUTCDate(prev.getUTCDate() - 1)
            expectedDate = prev.toISOString().split('T')[0]!
          } else {
            break
          }
        }
      }
    }

    const reviewedCount = approved + rejected
    const approvalRate = reviewedCount > 0 ? approved / reviewedCount : 0
    const avgReviewTime = avgReviewAgg[0]?.avgDays ?? 0

    const recentActivity = {
      entriesCreated: entriesCreated7d,
      entriesApproved: entriesApproved7d,
      entriesUpdated: entriesUpdated7d
    }

    return {
      total,
      pending,
      approved,
      rejected,
      byDialect,
      byType,
      recentActivity,
      streak: {
        current: currentStreak,
        longest: longestStreak
      },
      approvalRate: Math.round(approvalRate * 100) / 100,
      avgReviewTime: Math.round(avgReviewTime * 10) / 10,
      dailyActivity
    }
  } catch (error: any) {
    console.error('[Stats Mine Enhanced API]', error)
    if (error?.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '獲取增強統計失敗'
    })
  }
})
