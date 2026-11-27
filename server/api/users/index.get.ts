import { z } from 'zod'
import { formatZodErrorToMessage } from '../../utils/validation'
import { User } from '../../utils/User'
import { Entry } from '../../utils/Entry'
import { connectDB } from '../../utils/db'

const QuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
  role: z.enum(['contributor', 'reviewer', 'admin', 'all']).default('all'),
  isActive: z.enum(['true', 'false', 'all']).default('all'),
  sortBy: z.enum(['createdAt', 'username', 'contributionCount', 'reviewCount']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc')
})

export default defineEventHandler(async (event) => {
  try {
    if (!event.context.auth) {
      throw createError({
        statusCode: 401,
        message: '請先登錄'
      })
    }

    const currentUser = event.context.auth
    if (currentUser.role !== 'admin') {
      throw createError({
        statusCode: 403,
        message: '無權訪問用戶列表'
      })
    }

    await connectDB()

    const query = getQuery(event)
    const validated = QuerySchema.safeParse(query)

    if (!validated.success) {
      const message = formatZodErrorToMessage(validated.error)
      throw createError({
        statusCode: 400,
        message: message || '查詢參數無效'
      })
    }

    const { page, perPage, search, role, isActive, sortBy, sortOrder } = validated.data

    const filter: Record<string, any> = {}

    if (search) {
      const searchRegex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
      filter.$or = [
        { username: searchRegex },
        { email: searchRegex },
        { displayName: searchRegex }
      ]
    }

    if (role !== 'all') {
      filter.role = role
    }

    if (isActive !== 'all') {
      filter.isActive = isActive === 'true'
    }

    const skip = (page - 1) * perPage
    const sortDir = sortOrder === 'asc' ? 1 : -1

    // 實時聚合各用戶的貢獻數與審核數，確保與 /api/auth/me 口徑一致且排序準確
    const [contribAgg, reviewAgg, total] = await Promise.all([
      Entry.aggregate([
        { $match: { createdBy: { $nin: [null, ''] } } },
        { $group: { _id: '$createdBy', count: { $sum: 1 } } }
      ]),
      Entry.aggregate([
        { $match: { reviewedBy: { $nin: [null, ''] } } },
        { $group: { _id: '$reviewedBy', count: { $sum: 1 } } }
      ]),
      User.countDocuments(filter)
    ])

    const contribMap = new Map<string, number>(contribAgg.map((r: any) => [String(r._id), r.count]))
    const reviewMap = new Map<string, number>(reviewAgg.map((r: any) => [String(r._id), r.count]))

    let users: any[]
    if (sortBy === 'contributionCount' || sortBy === 'reviewCount') {
      const allMatched = await User.find(filter).select('-passwordHash').lean()
      const countMap = sortBy === 'contributionCount' ? contribMap : reviewMap
      allMatched.sort((a: any, b: any) => {
        const ca = countMap.get(a._id.toString()) ?? 0
        const cb = countMap.get(b._id.toString()) ?? 0
        if (ca !== cb) return (ca - cb) * sortDir
        return (new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      })
      users = allMatched.slice(skip, skip + perPage)
    } else {
      const sort: Record<string, 1 | -1> = { [sortBy]: sortDir }
      users = await User.find(filter)
        .select('-passwordHash')
        .sort(sort)
        .skip(skip)
        .limit(perPage)
        .lean()
    }

    const data = users.map(user => {
      const id = user._id.toString()
      return {
        id,
        username: user.username,
        email: user.email,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        role: user.role,
        dialectPermissions: user.dialectPermissions,
        contributionCount: contribMap.get(id) ?? 0,
        reviewCount: reviewMap.get(id) ?? 0,
        isActive: user.isActive,
        createdAt: user.createdAt?.toISOString?.() || user.createdAt,
        updatedAt: user.updatedAt?.toISOString?.() || user.updatedAt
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
    console.error('Get users error:', error)
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '獲取用戶列表失敗'
    })
  }
})
