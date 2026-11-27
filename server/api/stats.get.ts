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

    const [approved, pending, rejected, contributors, activeContributors, recentContributions] = await Promise.all([
      Entry.countDocuments({ status: 'approved' }),
      Entry.countDocuments({ status: 'pending_review' }),
      Entry.countDocuments({ status: 'rejected' }),
      Entry.distinct('createdBy', { status: { $ne: 'draft' } }).then(userIds => userIds.filter(Boolean).length),
      EditHistory.distinct('userId', { createdAt: { $gte: sevenDaysAgo } }).then(userIds => userIds.filter(Boolean).length),
      EditHistory.countDocuments({ createdAt: { $gte: sevenDaysAgo } })
    ])

    const payload: PublicStatsPayload = {
      total: approved + pending + rejected,
      approved,
      pending,
      rejected,
      contributors,
      activeContributors,
      recentContributions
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
