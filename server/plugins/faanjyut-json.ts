import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'
import { appendResponseHeader, getRequestHeader, getResponseHeader, setResponseHeaders, setResponseStatus } from 'h3'

const compressBrotli = promisify(brotliCompress)
const compressGzip = promisify(gzip)

function responseEncoding(header: string) {
  const quality = new Map(header.toLowerCase().split(',').map((part) => {
    const [encoding, ...params] = part.trim().split(';')
    const q = params.find((param) => param.trim().startsWith('q='))
    return [encoding?.trim(), q === undefined ? 1 : Number(q.trim().slice(2))]
  }))
  const wildcard = quality.get('*') ?? 0
  const br = quality.get('br') ?? wildcard
  const gz = quality.get('gzip') ?? wildcard
  const identity = quality.get('identity') ?? 0
  if (br > 0 && br >= gz && br >= identity) return 'br'
  if (gz > 0 && gz >= identity) return 'gzip'
}

export default defineNitroPlugin((nitro) => {
  nitro.hooks.hook('beforeResponse', async (event, response) => {
    if (!event.path.startsWith('/api/faanjyut/') || getResponseHeader(event, 'content-encoding')) return
    const { body } = response
    if (!body || typeof body !== 'object' || !('success' in body) || body.success !== true) return

    appendResponseHeader(event, 'vary', 'Accept-Encoding')
    const encoding = responseEncoding(getRequestHeader(event, 'accept-encoding') ?? '')
    const data = 'data' in body ? body.data : undefined
    const rowIndex = event.method === 'GET' && event.path.split('?', 1)[0] === '/api/faanjyut/workspace' &&
      data && typeof data === 'object' && 'orderedIds' in data && Array.isArray(data.orderedIds)
    if (!encoding && !rowIndex) return

    const json = Buffer.from(JSON.stringify(body))
    if (rowIndex) {
      const tag = createHash('sha256').update(json).digest('base64url')
      setResponseHeaders(event, { 'cache-control': 'private, no-cache', etag: `W/"${tag}"` })
      const validators = getRequestHeader(event, 'if-none-match')?.split(',') ?? []
      if (validators.some((value) => value.trim().replace(/^W\//, '') === `"${tag}"` || value.trim() === '*')) {
        setResponseStatus(event, 304)
        response.body = null
        return
      }
    }
    if (!encoding || json.length < 1024) return
    const compressed = encoding === 'br'
      ? await compressBrotli(json, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } })
      : await compressGzip(json)
    if (compressed.length >= json.length) return

    setResponseHeaders(event, {
      'content-type': 'application/json; charset=utf-8',
      'content-encoding': encoding,
      'content-length': compressed.length,
    })
    response.body = compressed
  })
})
