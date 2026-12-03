/**
 * 返回詞條統計：總數、已發佈、待審核、已拒絕。
 * 供左側欄統計數據使用，無需登入；附帶 45 秒記憶體快取避免高頻全表掃描。
 */
import { Entry } from '../utils/Entry'
import { EditHistory } from '../utils/EditHistory'
import { connectDB } from '../utils/db'

interface PublicStatsPayload {
  total: number
  approved: number
  pending: number
  rejected: number
  contributors: number
  activeContributors: number
  recentContributions: number
}

const CACHE_TTL_MS = 45_000
let statsCache: { data: PublicStatsPayload; expiresAt: number } | null = null

export default defineEventHandler(async () => {
  try {
    const now = Date.now()
    if (statsCache && now < statsCache.expiresAt) {
      return statsCache.data
    }

    await connectDB()

    const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000)

    const [statusTotals, contributorTotals, recentTotals] = await Promise.all([
      Entry.aggregate<{ _id: string; count: number }>([
        { $match: { status: { $in: ['approved', 'pending_review', 'rejected'] } } },
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ]),
      Entry.aggregate<{ count: number }>([
        { $match: { status: { $ne: 'draft' }, createdBy: { $nin: [null, ''] } } },
        { $group: { _id: '$createdBy' } },
        { $count: 'count' }
      ]).allowDiskUse(true),
      EditHistory.aggregate<{ activeContributors: number; recentContributions: number }>([
        { $match: { createdAt: { $gte: sevenDaysAgo } } },
        { $group: { _id: { $ifNull: ['$userId', ''] }, count: { $sum: 1 } } },
        {
          $group: {
            _id: null,
            activeContributors: { $sum: { $cond: [{ $ne: ['$_id', ''] }, 1, 0] } },
            recentContributions: { $sum: '$count' }
          }
        }
      ]).allowDiskUse(true)
    ])

    const byStatus = new Map(statusTotals.map(row => [row._id, row.count]))
    const approved = byStatus.get('approved') ?? 0
    const pending = byStatus.get('pending_review') ?? 0
    const rejected = byStatus.get('rejected') ?? 0
    const payload: PublicStatsPayload = {
      total: approved + pending + rejected,
      approved,
      pending,
      rejected,
      contributors: contributorTotals[0]?.count ?? 0,
      activeContributors: recentTotals[0]?.activeContributors ?? 0,
      recentContributions: recentTotals[0]?.recentContributions ?? 0
    }

    statsCache = { data: payload, expiresAt: now + CACHE_TTL_MS }
    return payload
  } catch (error: any) {
    console.error('[Stats API]', error)
    if (error?.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '獲取統計失敗'
    })
  }
})
