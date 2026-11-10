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
    translation: convertToHongKongTraditional(ex.translation || ''),
    explanation: convertToHongKongTraditional(ex.explanation || ''),
    scenario: convertToHongKongTraditional(ex.scenario || ''),
    source: ex.source || 'user_generated' as const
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

const CreateEntrySchema = z.object({
  // 新格式
  headword: z.object({
    display: z.string().min(1, '請輸入詞條文本').max(200, '詞條文本過長'),
    normalized: z.string().optional(),
    // 異形／其他詞形列表
    variants: z.array(z.string()).optional()
  }).optional(),
  dialect: z.object({
    name: z.enum(DIALECT_IDS as unknown as [string, ...string[]]),
    regionCode: z.string().optional()
  }).optional(),
  phonetic: z.object({
    original: z.union([z.string(), z.array(z.string())]).optional(),
    jyutping: z.array(z.string()).optional(),
    toneSandhi: z.array(z.string()).optional()
  }).optional(),
  entryType: z.enum(['character', 'word', 'phrase']).optional(),
  senses: z.array(z.object({
    definition: z.string(),
    label: z.string().optional(),
    examples: z.array(z.object({
      text: z.string(),
      jyutping: z.string().optional(),
      translation: z.string().optional(),
      scenario: z.string().optional()
    })).optional(),
    images: z.array(z.string()).optional(),
    subSenses: z.array(z.object({
      label: z.string(),
      definition: z.string(),
      examples: z.array(z.object({
        text: z.string(),
        jyutping: z.string().optional(),
        translation: z.string().optional(),
        scenario: z.string().optional(),
        explanation: z.string().optional()
      })).optional()
    })).optional()
  })).optional(),
  theme: z.object({
    level1: z.string().optional(),
    level2: z.string().optional(),
    level3: z.string().optional(),
    level1Id: z.number().optional(),
    level2Id: z.number().optional(),
    level3Id: z.number().optional()
  }).optional(),
  meta: z.object({
    register: z.enum(['口語', '書面', '粗俗', '文雅', '中性']).optional(),
    usage: z.string().optional(),
    notes: z.string().optional(),
    etymology: z.string().optional(),
    pos: z.string().optional()
  }).optional(),
  // 兼容舊格式
  text: z.string().min(1).max(200).optional(),
  region: z.enum(DIALECT_IDS as unknown as [string, ...string[]]).optional(),
  themeIdL1: z.number().int().optional(),
  themeIdL2: z.number().int().optional(),
  themeIdL3: z.number().int().optional(),
  definition: z.string().optional(),
  usageNotes: z.string().optional(),
  examples: z.array(z.object({
    sentence: z.string(),
    jyutping: z.string().optional(),
    text: z.string().optional(),
    explanation: z.string().optional(),
    translation: z.string().optional(),
    scenario: z.string().optional()
  })).optional(),
  phoneticNotation: z.string().optional(),
  status: z.enum(['draft', 'pending_review', 'approved', 'rejected']).optional(),
  // 詞級關聯（可選）：若未提供，後端會自動生成新的 lexemeId
  lexemeId: z.string().optional(),
  // 客戶端暫存鍵，用於關聯新建詞條時產生的 AI 建議
  clientEntryKey: z.string().optional(),
  // 詞素／單音節來源（僅屬於本方言點詞條，不跨方言共享）
  morphemeRefs: z.array(z.object({
    targetEntryId: z.string().optional(),
    position: z.number().optional(),
    char: z.string().optional(),
    jyutping: z.string().optional(),
    note: z.string().optional()
  })).optional()
})

export default defineEventHandler(async (event) => {
  try {
    // Check auth
    if (!event.context.auth) {
      throw createError({
        statusCode: 401,
        message: '請先登錄'
      })
    }

    await connectDB()

    const body = await readBody(event)
    const validated = CreateEntrySchema.safeParse(body)

    if (!validated.success) {
      const message = formatZodErrorToMessage(validated.error)
      throw createError({
        statusCode: 400,
        message
      })
    }

    const data = validated.data
    const userId = event.context.auth.id
    const userRole = event.context.auth.role
    const isReviewerOrAdmin = userRole === 'admin' || userRole === 'reviewer'

    // 轉換文本為港式繁體（顯示/標準化用）
    const displayText = convertToHongKongTraditional(data.headword?.display || data.text || '')
    const normalizedText = convertToHongKongTraditional(data.headword?.normalized || displayText)

    // 異形詞：直接使用 headword.variants（若缺省則為空陣列）
    let variants: string[] = []
    if (Array.isArray(data.headword?.variants)) {
      variants = data.headword!.variants.map(variant => convertToHongKongTraditional(variant))
    }

    // 構建詞頭
    const headword = {
      display: displayText,
      normalized: normalizedText,
      isPlaceholder: displayText.includes('□'),
      variants
      // search 已棄用：如有需要可在後續遷移時重新生成
    }

    // 構建方言
    const dialect = {
      name: data.dialect?.name || data.region || 'hongkong',
      regionCode: data.dialect?.regionCode
    }

    // 方案 A：貢獻者僅能在其方言權限內建立詞條
    const auth = event.context.auth
    if (!canContributeToDialect(auth, dialect.name)) {
      throw createError({
        statusCode: 403,
        message: '你沒有權限為此方言建立詞條'
      })
    }

    // 構建 senses
    const senses = data.senses?.map(normalizeSense) || [normalizeSense({
      definition: data.definition || '',
      examples: data.examples || []
    })]

    // 構建 theme
    const theme = {
      level1: data.theme?.level1,
      level2: data.theme?.level2,
      level3: data.theme?.level3,
      level1Id: data.theme?.level1Id || data.themeIdL1,
      level2Id: data.theme?.level2Id || data.themeIdL2,
      level3Id: data.theme?.level3Id || data.themeIdL3
    }

    // 構建 meta
    const meta = {
      register: data.meta?.register,
      usage: convertToHongKongTraditional(data.meta?.usage || data.usageNotes || ''),
      notes: convertToHongKongTraditional(data.meta?.notes || ''),
      etymology: data.meta?.etymology,
      pos: data.meta?.pos
    }

    // 構建 phonetic
    const phonetic = data.phonetic || {
      jyutping: data.phoneticNotation ? [data.phoneticNotation] : []
    }

    // 決定本詞條所屬的 lexemeId（若前端已有，沿用；否則新建一個）
    const lexemeId = data.lexemeId || nanoid(10)
    if (data.lexemeId) assertNotFaanJyutLexeme(await Lexeme.findOne({ id: lexemeId }).select('meta.sourceBook').lean())

    const requestedStatus = data.status || 'draft'
    if (!isReviewerOrAdmin && (requestedStatus === 'approved' || requestedStatus === 'rejected')) {
      throw createError({
        statusCode: 403,
        message: '無權直接建立已審核詞條'
      })
    }

    // 創建詞條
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

    // 詞素／單音節來源（僅屬於本方言點詞條）
    if (data.morphemeRefs && Array.isArray(data.morphemeRefs)) {
      entryData.morphemeRefs = data.morphemeRefs
    }

    const entry = await Entry.create(entryData)

    // 創建編輯歷史
    await EditHistory.create({
      entryId: entry._id.toString(),
      userId,
      beforeSnapshot: {},
      afterSnapshot: entry.toObject() as unknown as Record<string, unknown>,
      changedFields: Object.keys(entryData),
      action: 'create'
    })

    // 服務端 auto-match：將 clientEntryKey 關聯的 pending 建議綁定 entryId 並比對
    if (data.clientEntryKey) {
      const pendingSuggestions = await AISuggestion.find({
        userAction: 'pending',
        clientEntryKey: data.clientEntryKey
      })
      for (const s of pendingSuggestions) {
        // 綁定真正的 entryId（應用層 nanoid，與 [id].put.ts resolvePendingAISuggestions 一致）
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
