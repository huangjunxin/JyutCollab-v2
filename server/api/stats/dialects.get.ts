/**
 * 返回方言覆蓋度統計（含 45 秒快取與別名貢獻者 Set 去重）
 */
import { Entry } from '../../utils/Entry'
import { connectDB } from '../../utils/db'
import { DIALECT_IDS, DIALECT_LABELS, getDialectColor, type DialectId } from '~shared/dialects'

interface DialectCoverage {
  id: string
  name: string
  entries: number
  approved: number
  contributors: number
  color: string
}

interface UserDialectStats {
  id: string
  name: string
  entries: number
  approved: number
  hasPermission: boolean
}

const DIALECT_NAME_TO_ID = new Map<string, DialectId>(
  DIALECT_IDS.map(id => [DIALECT_LABELS[id], id])
)

function resolveDialectId(value: string | undefined | null): DialectId | null {
  if (!value) return null
  if ((DIALECT_IDS as readonly string[]).includes(value)) return value as DialectId
  return DIALECT_NAME_TO_ID.get(value) || null
}

const CACHE_TTL_MS = 45_000
let dialectStatsCache: {
  dialectMap: Map<string, { entries: number; approved: number; contributors: number }>
  dialects: DialectCoverage[]
  expiresAt: number
} | null = null

async function getGlobalDialectStats() {
  const now = Date.now()
  if (dialectStatsCache && now < dialectStatsCache.expiresAt) {
    return dialectStatsCache
  }

  await connectDB()

  const dialectStats = await Entry.aggregate<{ _id: string; entries: number; approved: number; contributors: number }>([
    { $match: { sourceBook: { $ne: 'faanjyut' } } },
    {
      $group: {
        _id: { dialect: '$dialect.name', creator: { $ifNull: ['$createdBy', ''] } },
        entries: { $sum: 1 },
        approved: { $sum: { $cond: [{ $eq: ['$status', 'approved'] }, 1, 0] } }
      }
    },
    {
      $set: {
        '_id.dialect': {
          $switch: {
            branches: [...DIALECT_NAME_TO_ID].map(([label, id]) => ({
              case: { $eq: ['$_id.dialect', label] },
              then: id
            })),
            default: { $cond: [{ $in: ['$_id.dialect', DIALECT_IDS] }, '$_id.dialect', 'other'] }
          }
        }
      }
    },
    { $group: { _id: '$_id', entries: { $sum: '$entries' }, approved: { $sum: '$approved' } } },
    {
      $group: {
        _id: '$_id.dialect',
        entries: { $sum: '$entries' },
        approved: { $sum: '$approved' },
        contributors: { $sum: { $cond: [{ $ne: ['$_id.creator', ''] }, 1, 0] } }
      }
    }
  ]).allowDiskUse(true)
  const dialectMap = new Map(dialectStats.map(({ _id, ...stat }) => [_id, stat]))

  const dialects: DialectCoverage[] = []
  for (const id of DIALECT_IDS) {
    if (id === 'other') continue
    const stats = dialectMap.get(id)
    if (!stats || stats.entries === 0) continue
    dialects.push({
      id,
      name: DIALECT_LABELS[id],
      entries: stats.entries,
      approved: stats.approved,
      contributors: stats.contributors,
      color: getDialectColor(id)
    })
  }
  dialects.sort((a, b) => b.entries - a.entries)

  dialectStatsCache = { dialectMap, dialects, expiresAt: now + CACHE_TTL_MS }
  return dialectStatsCache
}

export default defineEventHandler(async (event) => {
  const auth = event.context.auth

  try {
    const { dialectMap, dialects } = await getGlobalDialectStats()

    const coveredCount = dialects.length
    const totalDialects = DIALECT_IDS.length - 1

    const userDialectPermissions: string[] = (auth?.dialectPermissions || []).map(
      (p: { dialectName: string }) => p.dialectName
    )
    const userDialects: UserDialectStats[] = auth
      ? userDialectPermissions.map((dialectName: string) => {
          const id = resolveDialectId(dialectName)
          const stats = id ? dialectMap.get(id) || { entries: 0, approved: 0 } : { entries: 0, approved: 0 }
          return {
            id: id || '',
            name: id ? DIALECT_LABELS[id] : dialectName,
            entries: stats.entries,
            approved: stats.approved,
            hasPermission: true
          }
        })
      : []

    return {
      totalDialects,
      coveredDialects: coveredCount,
      coverageRate: Math.round((coveredCount / totalDialects) * 100) / 100,
      dialects,
      userDialects
    }
  } catch (error: any) {
    console.error('[Stats Dialects API]', error)
    if (error?.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '獲取方言統計失敗'
    })
  }
})
