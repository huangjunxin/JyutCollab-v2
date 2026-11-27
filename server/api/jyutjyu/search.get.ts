/**
 * Jyutjyu 搜尋 API 代理
 * 代理 https://jyutjyu.com/api/search?q=...
 */
import { z } from 'zod'

const QuerySchema = z.object({
  q: z.string().trim().min(1, 'Query parameter q is required').max(100, 'Query parameter q is too long')
})

export default defineEventHandler(async (event) => {
  const validated = QuerySchema.safeParse(getQuery(event))
  if (!validated.success) {
    throw createError({
      statusCode: 400,
      message: validated.error.issues[0]?.message || 'Invalid query parameter'
    })
  }

  try {
    const url = `https://jyutjyu.com/api/search?q=${encodeURIComponent(validated.data.q)}`
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'JyutCollab/2.0'
      },
      signal: AbortSignal.timeout(8000)
    })

    if (!response.ok) {
      throw createError({
        statusCode: 502,
        message: 'Jyutjyu 上游服務暫時不可用'
      })
    }

    const contentType = response.headers.get('content-type') || ''
    if (!contentType.includes('application/json')) {
      throw createError({
        statusCode: 502,
        message: 'Jyutjyu 上游回應格式無效'
      })
    }

    return await response.json()
  } catch (error: any) {
    console.error('Failed to fetch from Jyutjyu API:', error)
    if (error?.statusCode) throw error
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw createError({
        statusCode: 504,
        message: 'Jyutjyu 上游服務回應超時'
      })
    }
    throw createError({
      statusCode: 502,
      message: 'Jyutjyu 上游服務請求失敗'
    })
  }
})
