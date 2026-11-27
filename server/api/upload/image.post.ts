import { getHeader } from 'h3'
import { detectImageMime, uploadImageBuffer, getOptimizedImageUrl } from '../../utils/cloudinary'

const MAX_SIZE = 5 * 1024 * 1024 // 5MB
const MAX_CONTENT_LENGTH = 6 * 1024 * 1024 // 含 multipart 邊界開銷上限 6MB
const DAILY_UPLOAD_LIMIT = 50
const DAY_MS = 24 * 60 * 60 * 1000
const MAX_QUOTA_KEYS = 5_000

const ALLOWED_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/heic',
  'image/heif'
])

const dailyUploadQuota = new Map<string, { count: number; resetAt: number }>()

function checkDailyQuota(userId: string): boolean {
  const now = Date.now()
  const entry = dailyUploadQuota.get(userId)
  if (!entry || now >= entry.resetAt) {
    if (!entry && dailyUploadQuota.size >= MAX_QUOTA_KEYS) {
      for (const [k, v] of dailyUploadQuota) {
        if (now >= v.resetAt) dailyUploadQuota.delete(k)
      }
      while (dailyUploadQuota.size >= MAX_QUOTA_KEYS) {
        const oldest = dailyUploadQuota.keys().next().value
        if (oldest === undefined) break
        dailyUploadQuota.delete(oldest)
      }
    }
    dailyUploadQuota.set(userId, { count: 1, resetAt: now + DAY_MS })
    return true
  }
  if (entry.count >= DAILY_UPLOAD_LIMIT) return false
  entry.count++
  return true
}

export default defineEventHandler(async (event) => {
  if (!event.context.auth) {
    throw createError({ statusCode: 401, message: '請先登錄' })
  }

  // 在將整個 multipart 請求讀入記憶體前先驗證 Content-Length
  const contentLengthRaw = getHeader(event, 'content-length')
  if (contentLengthRaw) {
    const contentLength = Number(contentLengthRaw)
    if (Number.isFinite(contentLength) && contentLength > MAX_CONTENT_LENGTH) {
      throw createError({ statusCode: 413, message: '圖片大小不能超過 5MB' })
    }
  }

  if (!checkDailyQuota(event.context.auth.id)) {
    throw createError({ statusCode: 429, message: '今日圖片上傳次數已達上限，請明天再試' })
  }

  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of event.node.req.iterator({ destroyOnReturn: false })) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += data.length
    if (size > MAX_CONTENT_LENGTH) {
      event.node.req.resume()
      throw createError({ statusCode: 413, message: '圖片大小不能超過 5MB' })
    }
    chunks.push(data)
  }
  const contentType = getHeader(event, 'content-type') || ''
  let form: FormData
  try {
    form = await new Request('http://localhost', {
      method: 'POST',
      headers: { 'content-type': contentType },
      body: Buffer.concat(chunks)
    }).formData()
  } catch {
    throw createError({ statusCode: 400, message: '上傳格式無效' })
  }
  const file = form.get('file') || form.get('image')
  if (!file || typeof file === 'string' || file.size === 0) {
    throw createError({ statusCode: 400, message: '未找到上傳文件' })
  }

  if (file.size > MAX_SIZE) {
    throw createError({ statusCode: 400, message: '圖片大小不能超過 5MB' })
  }
  const data = Buffer.from(await file.arrayBuffer())

  // 透過魔數字節校驗真實圖片格式，拒絕偽造 Content-Type
  const detectedMime = detectImageMime(data)
  if (!detectedMime || !ALLOWED_TYPES.has(detectedMime)) {
    throw createError({
      statusCode: 400,
      message: '僅支持 JPG、PNG、GIF、WebP、HEIC/HEIF 格式的真實圖片'
    })
  }

  try {
    const { public_id, secure_url } = await uploadImageBuffer(data)
    const optimizedUrl = getOptimizedImageUrl(public_id, { width: 800, crop: 'limit' })

    return {
      success: true,
      data: {
        public_id,
        url: secure_url,
        optimized_url: optimizedUrl
      }
    }
  } catch (err: any) {
    console.error('Cloudinary upload error:', err)
    if (err?.statusCode) throw err
    throw createError({
      statusCode: 500,
      message: '圖片上傳失敗，請稍後再試'
    })
  }
})
