import { getHeader, getRequestIP, type H3Event } from 'h3'
import { z, type ZodError } from 'zod'

export const OBJECT_ID_REGEX = /^[a-f\d]{24}$/i

export function isValidObjectId(id: unknown): id is string {
  return typeof id === 'string' && OBJECT_ID_REGEX.test(id)
}

export function assertValidObjectId(id: string | undefined, label = 'ID'): string {
  if (!id || !OBJECT_ID_REGEX.test(id)) {
    throw createError({
      statusCode: 400,
      message: `${label}格式無效`
    })
  }
  return id
}

/**
 * 顯式解析 URL 查詢字串布爾值，避免 Zod 4 z.coerce.boolean() 將 "false" 誤轉為 true
 */
export const optionalBooleanQuery = z.preprocess((value) => {
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  return undefined
}, z.boolean().optional())

/**
 * 校驗 JSON 序列化後的位元組大小上限，防止 Mixed/unknown 欄位寫入過大負載
 */
export function isWithinJsonByteLimit(value: unknown, maxBytes = 16 * 1024): boolean {
  if (value === undefined) return true
  try {
    return Buffer.byteLength(JSON.stringify(value), 'utf8') <= maxBytes
  } catch {
    return false
  }
}

export function boundedUnknown(maxBytes = 16 * 1024) {
  return z.unknown().refine(val => isWithinJsonByteLimit(val, maxBytes), {
    message: '欄位內容過大'
  })
}

export function boundedRecord(maxBytes = 16 * 1024) {
  return z.record(z.string(), z.unknown()).refine(val => isWithinJsonByteLimit(val, maxBytes), {
    message: '附加資料過大'
  })
}

/**
 * 僅允許 https:（開發環境允許 http:）的安全網址校驗
 */
export function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === 'https:') return true
    if (process.dev && parsed.protocol === 'http:') return true
    return false
  } catch {
    return false
  }
}

function isTrustedProxyPeer(ip: string | undefined): boolean {
  if (!ip) return true // Unix domain socket
  const normalized = ip.startsWith('::ffff:') ? ip.slice(7) : ip
  if (normalized === '127.0.0.1' || normalized === '::1') return true
  if (normalized.startsWith('10.') || normalized.startsWith('192.168.')) return true
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(normalized)) return true
  return false
}

/**
 * 在反向代理（Cloudflare / Nginx / Docker 內網）下安全取得客戶端真實 IP：
 * - 僅當設定 TRUSTED_PROXY 或直連 peer 屬於本機/內網反代時，才信任代理標頭。
 */
export function getClientIp(event: H3Event): string {
  const socketIp = getRequestIP(event) || event.node?.req?.socket?.remoteAddress
  const trustedProxyEnv = (process.env.NUXT_TRUSTED_PROXY || process.env.TRUSTED_PROXY || '').toLowerCase()
  const trustProxy = trustedProxyEnv === 'true'
    || trustedProxyEnv === '1'
    || trustedProxyEnv === 'cloudflare'
    || (trustedProxyEnv !== 'false' && trustedProxyEnv !== '0' && isTrustedProxyPeer(socketIp))

  if (trustProxy) {
    const cfIp = getHeader(event, 'cf-connecting-ip')?.trim()
    if (cfIp) return cfIp

    const xff = getHeader(event, 'x-forwarded-for')
    if (xff) {
      const first = xff.split(',')[0]?.trim()
      if (first) return first
    }

    const realIp = getHeader(event, 'x-real-ip')?.trim()
    if (realIp) return realIp
  }

  return socketIp || 'unknown'
}

/**
 * 從 Zod 驗證錯誤中取出第一條錯誤訊息，並可依欄位標籤轉成前端可顯示的文案。
 */
export function formatZodErrorToMessage(
  error: ZodError | undefined | null,
  fieldLabels?: Record<string, string>
): string {
  if (!error) return '輸入數據無效'
  const issues = error.issues ?? (error as any).errors ?? []
  const first = issues[0]
  if (!first) return '輸入數據無效'
  const message = (first as any).message ?? '輸入數據無效'
  const path = Array.isArray((first as any).path) ? (first as any).path as string[] : []
  const pathKey = path.join('.')
  const pathLabel = pathKey && fieldLabels?.[pathKey] ? fieldLabels[pathKey] : pathKey
  return pathLabel ? `${pathLabel}：${message}` : message
}
