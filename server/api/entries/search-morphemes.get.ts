import { z } from 'zod'
import { Entry } from '../../utils/Entry'
import { connectDB } from '../../utils/db'

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const QuerySchema = z.object({
  headword: z.string().max(100).optional(),
  dialect: z.string().max(50).optional(),
  jyutping: z.string().max(200).optional(),
  definition: z.string().max(500).optional(),
  entryType: z.enum(['character', 'word']).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20)
})

export default defineEventHandler(async (event) => {
  try {
    await connectDB()

    const query = getQuery(event)
    const parsed = QuerySchema.safeParse(query)

    if (!parsed.success) {
      throw createError({
        statusCode: 400,
        message: '無效的查詢參數'
      })
    }

    const { headword, dialect, jyutping, definition, entryType, limit } = parsed.data

    const filter: any = {
      status: 'approved'
    }

    if (entryType) {
      filter.entryType = entryType
    } else {
      filter.$or = [
        { entryType: 'character' },
        { entryType: 'word', 'headword.display': { $regex: /^.$/u } }
      ]
    }

    if (dialect) {
      filter['dialect.name'] = dialect
    }

    // 按 Unicode 碼點拆字並去重，保留 CJK 擴展區（UTF-16 代理對長度為 2）的粵語漢字
    const headwordChars = headword
      ? [...new Set(Array.from(headword).filter(c => c !== '□' && c.trim().length > 0))]
      : []

    if (headwordChars.length > 0) {
      filter['headword.display'] = { $in: headwordChars }
    } else {
      const orConditions: any[] = []
      if (jyutping) {
        const jyutpingParts = jyutping.split(/\s+/).filter(Boolean).slice(0, 20)
        if (jyutpingParts.length > 0) {
          orConditions.push({ 'phonetic.jyutping': { $in: jyutpingParts } })
        }
      }
      if (definition) {
        const keywords = definition.split(/[\s，,。.；;：:]/).filter(k => k.length > 1).slice(0, 10)
        if (keywords.length > 0) {
          const escaped = keywords.map(k => escapeRegex(k)).join('|')
          orConditions.push({ 'senses.definition': { $regex: escaped, $options: 'i' } })
        }
      }
      if (orConditions.length > 0) {
        if (filter.$or) {
          filter.$and = [
            { $or: filter.$or },
            orConditions.length === 1 ? orConditions[0] : { $or: orConditions }
          ]
          delete filter.$or
        } else if (orConditions.length === 1) {
          Object.assign(filter, orConditions[0])
        } else {
          filter.$or = orConditions
        }
      }
    }

    let results = await Entry.find(filter)
      .select('id headword phonetic senses dialect entryType')
      .limit(limit)
      .sort({ viewCount: -1, createdAt: -1 })
      .lean()

    if (headwordChars.length > 0 && dialect && Array.isArray(results) && results.length === 0) {
      const relaxedFilter = { ...filter }
      delete relaxedFilter['dialect.name']
      results = await Entry.find(relaxedFilter)
        .select('id headword phonetic senses dialect entryType')
        .limit(limit)
        .sort({ viewCount: -1, createdAt: -1 })
        .lean()
    }

    const transformed = results.map((entry: any) => ({
      id: entry.id || entry._id?.toString(),
      headword: entry.headword?.display || '',
      jyutping: Array.isArray(entry.phonetic?.jyutping) ? entry.phonetic.jyutping.join(' ') : '',
      definition: entry.senses?.[0]?.definition || '',
      dialect: entry.dialect?.name || '',
      entryType: entry.entryType || 'word'
    }))

    return {
      success: true,
      data: transformed,
      total: transformed.length
    }
  } catch (error: any) {
    console.error('Search morphemes error:', error)
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '搜索詞素失敗'
    })
  }
})
