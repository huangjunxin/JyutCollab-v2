import { setResponseHeader, type H3Event } from 'h3'
import { consumeRateLimit } from '../utils/rate-limit-store'
import { getClientIp } from '../utils/validation'

interface RateLimitConfig {
  windowMs: number
  maxRequests: number
  keyPrefix: string
}

interface RateRule {
  match: (pathname: string, method: string) => boolean
  config: RateLimitConfig
  keyFn: (event: H3Event) => string
}

const userOrIpKey = (event: H3Event) => event.context.auth?.id
  ? 'user:' + event.context.auth.id
  : 'ip:' + getClientIp(event)
const ipKey = (event: H3Event) => getClientIp(event)

const RULES: RateRule[] = [
  {
    match: (p, m) => m === 'POST' && p === '/api/agent/chat.stream',
    config: { windowMs: 60_000, maxRequests: 10, keyPrefix: 'agent:stream' },
    keyFn: userOrIpKey
  },
  {
    match: (p, m) => m === 'POST' && p === '/api/agent/chat',
    config: { windowMs: 60_000, maxRequests: 10, keyPrefix: 'agent:chat' },
    keyFn: userOrIpKey
  },
  {
    match: (p, m) => m === 'POST' && p === '/api/auth/login',
    config: { windowMs: 15 * 60_000, maxRequests: 5, keyPrefix: 'auth:login' },
    keyFn: ipKey
  },
  {
    match: (p, m) => m === 'POST' && p === '/api/auth/register',
    config: { windowMs: 60 * 60_000, maxRequests: 3, keyPrefix: 'auth:register' },
    keyFn: ipKey
  },
  {
    match: (p, m) => m === 'POST' && p === '/api/auth/setup',
    config: { windowMs: 15 * 60_000, maxRequests: 10, keyPrefix: 'auth:setup' },
    keyFn: userOrIpKey
  },
  {
    match: (p, m) => m === 'GET' && p === '/auth/google',
    config: { windowMs: 15 * 60_000, maxRequests: 20, keyPrefix: 'auth:google' },
    keyFn: ipKey
  },
  {
    match: (p, m) => m === 'POST' && p.startsWith('/api/ai/') && !p.startsWith('/api/ai/suggestions/'),
    config: { windowMs: 60_000, maxRequests: 10, keyPrefix: 'ai:gen' },
    keyFn: userOrIpKey
  },
  {
    match: (p, m) => m === 'POST' && p === '/api/upload/image',
    config: { windowMs: 60_000, maxRequests: 10, keyPrefix: 'upload:image' },
    keyFn: userOrIpKey
  },
  {
    match: (p, m) => m === 'GET' && (p.startsWith('/api/jyutdict/') || p.startsWith('/api/jyutjyu/')),
    config: { windowMs: 60_000, maxRequests: 30, keyPrefix: 'proxy:ext' },
    keyFn: userOrIpKey
  },
  {
    match: (p, m) => m === 'GET' && p === '/api/entries',
    config: { windowMs: 60_000, maxRequests: 60, keyPrefix: 'entries:list' },
    keyFn: userOrIpKey
  }
]

export default defineEventHandler(async (event) => {
  const pathname = getRequestURL(event).pathname
  const method = event.method
  const rule = RULES.find(r => r.match(pathname, method))
  if (!rule) return

  const key = `${rule.config.keyPrefix}:${rule.keyFn(event)}`
  const result = await consumeRateLimit(key, rule.config.windowMs, rule.config.maxRequests)

  if (!result.allowed) {
    setResponseHeader(event, 'Retry-After', result.retryAfterSec)
    throw createError({
      statusCode: 429,
      message: '請求過於頻繁，請稍後再試'
    })
  }
})
