import { collectSenseImages, protectSenseImages } from '../../utils/sense-images'
import { z } from 'zod'
import { nanoid } from 'nanoid'
import { DIALECT_IDS } from '../../../shared/dialects'
import { canContributeToDialect } from '../../utils/auth'
import { formatZodErrorToMessage } from '../../utils/validation'
import { connectDB } from '../../utils/db'
import { AISuggestion } from '../../utils/AISuggestion'
import { Lexeme } from '../../utils/Lexeme'
import { assertNotFaanJyutLexeme } from '../../utils/faanjyut/intercept'

function formatMongoDuplicateMessage(error: any) {
  const key = error.keyValue || {}
  const headword = key['headword.display']
  const dialect = key['dialect.name']

  if (headword && dialect) {
    return `「${headword}」在「${dialect}」仍被資料庫唯一索引阻擋，請確認 headword.display_1_dialect.name_1 索引已移除後再試。`
  }

  if (key.id) {
    return '系統未能產生唯一詞條編號，請重新保存一次。'
  }

  return '已有相同資料，請檢查詞頭、方言或重新整理頁面後再試。'
}

function formatMongooseValidationMessage(error: any) {
  const messages = Object.values(error.errors || {})
    .map((validationError: any) => validationError?.message)
    .filter(Boolean)

  if (messages.length > 0) {
    return `詞條資料未能通過驗證：${messages.join('；')}`
  }

  return '詞條資料未能通過驗證，請檢查必填欄位後再試。'
}

function normalizeExample(ex: any) {
  return {
    text: convertToHongKongTraditional(ex.text || ex.sentence || ''),
    jyutping: ex.jyutping,
    translation: ex.translation !== undefined ? convertToHongKongTraditional(ex.translation) : '',
    explanation: ex.explanation !== undefined ? convertToHongKongTraditional(ex.explanation) : undefined,
    scenario: ex.scenario !== undefined ? convertToHongKongTraditional(ex.scenario) : undefined,
    source: ex.source || ('user_generated' as const),
    ...(ex.isFeatured !== undefined ? { isFeatured: Boolean(ex.isFeatured) } : {})
  }
}

function normalizeSense(sense: any) {
  return {
    definition: convertToHongKongTraditional((sense.definition || '').trim()),
    label: sense.label ? convertToHongKongTraditional(sense.label) : undefined,
    examples: Array.isArray(sense.examples) ? sense.examples.map(normalizeExample) : undefined,
    images: Array.isArray(sense.images) ? sense.images.slice(0, 3) : undefined,
    subSenses: Array.isArray(sense.subSenses)
      ? sense.subSenses.map((sub: any) => ({
          label: convertToHongKongTraditional(sub.label || ''),
          definition: convertToHongKongTraditional((sub.definition || '').trim()),
          examples: Array.isArray(sub.examples) ? sub.examples.map(normalizeExample) : undefined
        }))
      : undefined
  }
}

const ExampleInputSchema = z.object({
  text: z.string().max(500),
  jyutping: z.string().max(500).optional(),
  translation: z.string().max(500).optional(),
  explanation: z.string().max(1000).optional(),
  scenario: z.string().max(200).optional(),
  source: z.enum(['user_generated', 'ai_generated', 'literature', 'media']).optional(),
  isFeatured: z.boolean().optional()
})

const CreateEntrySchema = z.object({
  headword: z.object({
    display: z.string().trim().min(1, '請輸入詞條文本').max(200, '詞條文本過長'),
    normalized: z.string().max(200).optional(),
    variants: z.array(z.string().max(200)).max(30).optional()
  }).optional(),
  dialect: z.object({
    name: z.enum(DIALECT_IDS as unknown as [string, ...string[]]),
    regionCode: z.string().max(50).optional()
  }).optional(),
  phonetic: z.object({
    original: z.union([z.string().max(200), z.array(z.string().max(200)).max(20)]).optional(),
    jyutping: z.array(z.string().max(200)).max(20).optional(),
    toneSandhi: z.array(z.string().max(200)).max(20).optional()
  }).optional(),
  entryType: z.enum(['character', 'word', 'phrase']).optional(),
  senses: z.array(z.object({
    definition: z.string().max(2000),
    label: z.string().max(100).optional(),
    examples: z.array(ExampleInputSchema).max(20).optional(),
    images: z.array(z.string().max(300)).max(3).optional(),
    subSenses: z.array(z.object({
      label: z.string().max(100),
      definition: z.string().max(2000),
      examples: z.array(ExampleInputSchema).max(20).optional()
    })).max(20).optional()
  })).max(30).optional(),
  theme: z.object({
    level1: z.string().max(100).optional(),
    level2: z.string().max(100).optional(),
    level3: z.string().max(100).optional(),
    level1Id: z.number().optional(),
    level2Id: z.number().optional(),
    level3Id: z.number().optional()
  }).optional(),
  meta: z.object({
    register: z.enum(['口語', '書面', '粗俗', '文雅', '中性']).optional(),
    usage: z.string().max(2000).optional(),
    notes: z.string().max(2000).optional(),
    etymology: z.string().max(2000).optional(),
    pos: z.string().max(100).optional()
  }).optional(),
  // 兼容舊格式
  text: z.string().trim().min(1).max(200).optional(),
  region: z.enum(DIALECT_IDS as unknown as [string, ...string[]]).optional(),
  themeIdL1: z.number().int().optional(),
  themeIdL2: z.number().int().optional(),
  themeIdL3: z.number().int().optional(),
  definition: z.string().max(2000).optional(),
  usageNotes: z.string().max(2000).optional(),
  examples: z.array(z.object({
    sentence: z.string().max(500),
    jyutping: z.string().max(500).optional(),
    text: z.string().max(500).optional(),
    explanation: z.string().max(1000).optional(),
    translation: z.string().max(500).optional(),
    scenario: z.string().max(200).optional(),
    source: z.enum(['user_generated', 'ai_generated', 'literature', 'media']).optional(),
    isFeatured: z.boolean().optional()
  })).max(20).optional(),
  phoneticNotation: z.string().max(200).optional(),
  status: z.enum(['draft', 'pending_review', 'approved', 'rejected']).optional(),
  lexemeId: z.string().max(64).optional(),
  clientEntryKey: z.string().max(128).optional(),
  morphemeRefs: z.array(z.object({
    targetEntryId: z.string().max(64).optional(),
    position: z.number().int().min(0).max(200).optional(),
    char: z.string().max(20).optional(),
    jyutping: z.string().max(100).optional(),
    note: z.string().max(500).optional()
  })).max(30).optional()
}).refine(
  d => Boolean(d.headword?.display?.trim() || d.text?.trim()),
  { message: '請輸入詞條文本' }
)

export default defineEventHandler(async (event) => {
  try {
    if (!event.context.auth) {
      throw createError({
        statusCode: 401,
        message: '請先登錄'
      })
    }

    await connectDB()

    const body = (await readBody(event).catch(() => ({}))) ?? {}
    const validated = CreateEntrySchema.safeParse(body)

    if (!validated.success) {
      const message = formatZodErrorToMessage(validated.error)
      throw createError({
        statusCode: 400,
        message
      })
    }

    const data = validated.data
    const auth = event.context.auth
    const userId = auth.id

    const displayText = convertToHongKongTraditional(data.headword?.display || data.text || '')
    const normalizedText = convertToHongKongTraditional(data.headword?.normalized || displayText)

    let variants: string[] = []
    if (Array.isArray(data.headword?.variants)) {
      variants = data.headword.variants.map(variant => convertToHongKongTraditional(variant))
    }

    const headword = {
      display: displayText,
      normalized: normalizedText,
      isPlaceholder: displayText.includes('□'),
      variants
    }

    const dialect = {
      name: data.dialect?.name || data.region || 'hongkong',
      regionCode: data.dialect?.regionCode
    }

    if (!canContributeToDialect(auth, dialect.name)) {
      throw createError({
        statusCode: 403,
        message: '你沒有權限為此方言建立詞條'
      })
    }

    const senses = data.senses?.map(normalizeSense) || [normalizeSense({
      definition: data.definition || '',
      examples: data.examples || []
    })]

    const theme = {
      level1: data.theme?.level1,
      level2: data.theme?.level2,
      level3: data.theme?.level3,
      level1Id: data.theme?.level1Id || data.themeIdL1,
      level2Id: data.theme?.level2Id || data.themeIdL2,
      level3Id: data.theme?.level3Id || data.themeIdL3
    }

    const meta = {
      register: data.meta?.register,
      usage: convertToHongKongTraditional(data.meta?.usage || data.usageNotes || ''),
      notes: convertToHongKongTraditional(data.meta?.notes || ''),
      etymology: data.meta?.etymology,
      pos: data.meta?.pos
    }

    const phonetic = data.phonetic || {
      jyutping: data.phoneticNotation ? [data.phoneticNotation] : []
    }

    const lexemeId = data.lexemeId || nanoid(10)
    if (data.lexemeId) assertNotFaanJyutLexeme(await Lexeme.findOne({ id: lexemeId }).select('meta.sourceBook').lean())

    const requestedStatus = data.status || 'draft'
    if ((requestedStatus === 'approved' || requestedStatus === 'rejected') && auth.role !== 'admin') {
      throw createError({
        statusCode: 403,
        message: '無權直接建立已審核詞條'
      })
    }

    const entryData: any = {
      id: nanoid(12),
      lexemeId,
      headword,
      dialect,
      phonetic,
      entryType: data.entryType || 'word',
      senses,
      theme,
      meta,
      status: requestedStatus,
      createdBy: userId,
      viewCount: 0,
      likeCount: 0
    }
    if (requestedStatus === 'approved' || requestedStatus === 'rejected') {
      entryData.reviewedBy = userId
      entryData.reviewedAt = new Date()
    }

    if (data.morphemeRefs && Array.isArray(data.morphemeRefs)) {
      entryData.morphemeRefs = data.morphemeRefs
    }

    await protectSenseImages(collectSenseImages(senses))
    const entry = await Entry.create(entryData)

    // 確保每個 lexemeId 在 lexemes 集合均具備一致的父實體
    await Lexeme.updateOne({ id: lexemeId }, { $setOnInsert: { id: lexemeId } }, { upsert: true })

    await EditHistory.create({
      entryId: entry._id.toString(),
      userId,
      beforeSnapshot: {},
      afterSnapshot: entry.toObject() as unknown as Record<string, unknown>,
      changedFields: Object.keys(entryData),
      action: 'create'
    })

    // 服務端 auto-match：嚴格限定 suggestedTo === userId，防止跨用戶篡改 AI 建議
    if (data.clientEntryKey) {
      const pendingSuggestions = await AISuggestion.find({
        userAction: 'pending',
        suggestedTo: userId,
        clientEntryKey: data.clientEntryKey
      })
      for (const s of pendingSuggestions) {
        s.entryId = entry.id
        let currentValue: unknown = undefined
        let suggestedValue: unknown = undefined

        switch (s.suggestionType) {
          case 'definition': {
            currentValue = entry.senses?.[0]?.definition?.trim?.()
            const sc = s.suggestedContent as Record<string, unknown> | undefined
            suggestedValue = typeof sc?.definition === 'string' ? sc.definition.trim() : undefined
            break
          }
          case 'theme_classification': {
            currentValue = entry.theme?.level3Id
            const sc = s.suggestedContent as Record<string, unknown> | undefined
            suggestedValue = typeof sc?.themeId === 'number' ? sc.themeId : undefined
            break
          }
          case 'register': {
            currentValue = entry.meta?.register
            const sc = s.suggestedContent as Record<string, unknown> | undefined
            suggestedValue = typeof sc?.register === 'string' ? sc.register : undefined
            break
          }
          case 'example':
            continue
          default:
            continue
        }

        if (currentValue !== undefined && suggestedValue !== undefined && String(currentValue) === String(suggestedValue)) {
          const now = new Date()
          s.userAction = 'accepted'
          s.acceptedAt = now
          s.acceptedContent = s.suggestedContent
          s.metadata = {
            ...(typeof s.metadata === 'object' && s.metadata !== null ? (s.metadata as Record<string, unknown>) : {}),
            resolution: 'auto_matched_on_save'
          }
        }
        await s.save()
      }
    }

    return {
      success: true,
      data: {
        id: entry.id,
        lexemeId: entry.lexemeId,
        morphemeRefs: entry.morphemeRefs,
        headword: entry.headword,
        dialect: entry.dialect,
        phonetic: entry.phonetic,
        entryType: entry.entryType,
        senses: entry.senses,
        theme: entry.theme,
        meta: entry.meta,
        status: entry.status,
        createdAt: entry.createdAt,
        createdBy: entry.createdBy,
        version: (entry as any).__v ?? 0
      }
    }
  } catch (error: any) {
    console.error('Create entry error:', error)
    if (error.statusCode) throw error

    if (error.code === 11000) {
      throw createError({
        statusCode: 409,
        message: formatMongoDuplicateMessage(error)
      })
    }

    if (error.name === 'ValidationError') {
      throw createError({
        statusCode: 400,
        message: formatMongooseValidationMessage(error)
      })
    }

    if (error.name === 'CastError') {
      throw createError({
        statusCode: 400,
        message: '詞條資料格式不正確，請檢查欄位內容後再試。'
      })
    }

    if (error.name === 'MongoNetworkError' || error.name === 'MongoServerSelectionError') {
      throw createError({
        statusCode: 503,
        message: '暫時未能連接資料庫，請稍後再試。'
      })
    }

    throw createError({
      statusCode: 500,
      message: '伺服器出現問題，未能創建詞條。請重新整理頁面後再試；如問題持續，請聯絡管理員並提供詞頭及方言。'
    })
  }
})
