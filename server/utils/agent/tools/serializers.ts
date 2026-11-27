const BLOCKED_FIELD_NAMES = new Set([
  'auth_token',
  'authorization',
  'cookie',
  'cookies',
  'headers',
  'password',
  'passwordhash',
  'raw',
  'request',
  'token'
])

const SENSITIVE_KEY_PATTERN = /token|secret|password|passwd|apikey|api_key|cookie|authorization|session|jwt|credential|private_?key|email/i

const MAX_REDACT_DEPTH = 12
const MAX_STRING_LENGTH = 8000

function isObjectIdLike(value: object): value is { toHexString?: () => string; _bsontype?: string; toString: () => string } {
  const candidate = value as any
  return typeof candidate.toHexString === 'function' || candidate._bsontype === 'ObjectId' || candidate._bsontype === 'ObjectID'
}

function redactString(value: string): string {
  const redacted = value
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/\bBasic\s+[A-Za-z0-9+/=]{8,}/gi, 'Basic [REDACTED]')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b/g, '[REDACTED]')

  if (redacted.length > MAX_STRING_LENGTH) {
    return `${redacted.slice(0, MAX_STRING_LENGTH)}…[truncated]`
  }
  return redacted
}

export function compactEntrySummary(entry: any) {
  return {
    id: String(entry?.id ?? entry?._id ?? ''),
    headword: String(entry?.headword?.display ?? entry?.text ?? ''),
    dialect: String(entry?.dialect?.name ?? entry?.region ?? ''),
    status: String(entry?.status ?? ''),
    entryType: entry?.entryType,
    definitionPreview: entry?.senses?.[0]?.definition ?? entry?.definition,
    jyutping: entry?.phonetic?.jyutping,
    category: entry?.meta?.category
  }
}

function redactInner(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') return redactString(value)
  if (typeof value !== 'object') return value

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString()
  }
  if (isObjectIdLike(value)) {
    return typeof value.toHexString === 'function' ? value.toHexString() : value.toString()
  }
  if (value instanceof RegExp) return value.toString()
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return '[REDACTED_BINARY]'

  if (seen.has(value)) return '[Circular]'
  if (depth >= MAX_REDACT_DEPTH) return '[MaxDepth]'
  seen.add(value)

  if (Array.isArray(value)) {
    return value.map(item => redactInner(item, seen, depth + 1))
  }

  const output: Record<string, unknown> = {}
  for (const [key, nested] of Object.entries(value)) {
    const lower = key.toLowerCase()
    if (BLOCKED_FIELD_NAMES.has(key) || BLOCKED_FIELD_NAMES.has(lower) || SENSITIVE_KEY_PATTERN.test(key)) {
      continue
    }
    output[key] = redactInner(nested, seen, depth + 1)
  }
  return output
}

export function redactAgentPayload(value: unknown): unknown {
  return redactInner(value, new WeakSet<object>(), 0)
}
