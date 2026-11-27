/**
 * 泛粵典字表 API 代理
 * 代理 https://jyutdict.org/api/v0.9/sheet
 */
import { z } from 'zod'

const QuerySchema = z.object({
  query: z.string().trim().max(100, 'Query parameter is too long').optional()
})

export default defineEventHandler(async (event) => {
  const rawQuery = getQuery(event)
  const isHeaderRequest = 'header' in rawQuery
  const validated = QuerySchema.safeParse({ query: rawQuery.query })

  if (!validated.success) {
    throw createError({
      statusCode: 400,
      message: validated.error.issues[0]?.message || 'Invalid query parameter'
    })
  }

  const char = validated.data.query || ''
  if (!isHeaderRequest && !char) {
    throw createError({
      statusCode: 400,
      message: 'Query parameter is required'
    })
  }

  try {
    const jyutdictUrl = isHeaderRequest
      ? `https://jyutdict.org/api/v0.9/sheet?query=${encodeURIComponent(char)}&header`
      : `https://jyutdict.org/api/v0.9/sheet?query=${encodeURIComponent(char)}&fuzzy`

    const response = await fetch(jyutdictUrl, {
      headers: {
        'User-Agent': 'JyutCollab/2.0'
      },
      signal: AbortSignal.timeout(8000)
    })

    if (!response.ok) {
      throw createError({
        statusCode: 502,
        message: '泛粵典上游服務暫時不可用'
      })
    }

    const contentType = response.headers.get('content-type') || ''
    if (!contentType.includes('application/json')) {
      throw createError({
        statusCode: 502,
        message: '泛粵典上游回應格式無效'
      })
    }

    return await response.json()
  } catch (error: any) {
    console.error('Failed to fetch from Jyutdict sheet API:', error)
    if (error?.statusCode) throw error
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw createError({
        statusCode: 504,
        message: '泛粵典上游服務回應超時'
      })
    }
    throw createError({
      statusCode: 502,
      message: '泛粵典上游服務請求失敗'
    })
  }
})
