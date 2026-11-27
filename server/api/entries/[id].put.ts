import { z } from 'zod'
import { DIALECT_IDS } from '../../../shared/dialects'
import { canContributeToDialect, canReviewDialect } from '../../utils/auth'
import { formatZodErrorToMessage, isValidObjectId } from '../../utils/validation'
import { connectDB } from '../../utils/db'
import { AISuggestion } from '../../utils/AISuggestion'
import { Lexeme } from '../../utils/Lexeme'
import { deleteImage } from '../../utils/cloudinary'
import { createNotificationSafely, getEntryNotificationRecipients } from '../../utils/Notification'
import { assertNotFaanJyutEntry, assertNotFaanJyutLexeme, isFaanJyutEntry } from '../../utils/faanjyut/intercept'
import { ENTRY_VERSION_CONFLICT_MESSAGE, entryVersion, isEntryVersionConflict } from '../../utils/entry-version'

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

  return '已有相同資料，請檢查詞條內容或重新整理頁面後再試。'
}

function collectSenseImages(senses: Array<{ images?: string[] }> | undefined): string[] {
  if (!Array.isArray(senses)) return []
  return senses.flatMap(s => (Array.isArray(s.images) ? s.images.filter(Boolean) : []))
}

/**
 * 比對條目當前欄位值與屬於當前用戶的 pending AI 建議。
 */
async function resolvePendingAISuggestions(entryDoc: any, entryId: string, userId: string) {
  const pendingSuggestions = await AISuggestion.find({
    userAction: 'pending',
    suggestedTo: userId,
    $or: [
      { entryId },
      { clientEntryKey: entryId }
    ]
  })

  for (const s of pendingSuggestions) {
    let currentValue: unknown = undefined
    let suggestedValue: unknown = undefined

    switch (s.suggestionType) {
      case 'definition': {
        currentValue = entryDoc.senses?.[0]?.definition?.trim?.()
        const sc = s.suggestedContent as Record<string, unknown> | undefined
        suggestedValue = typeof sc?.definition === 'string' ? sc.definition.trim() : undefined
        break
      }
      case 'theme_classification': {
        currentValue = entryDoc.theme?.level3Id
        const sc = s.suggestedContent as Record<string, unknown> | undefined
        suggestedValue = typeof sc?.themeId === 'number' ? sc.themeId : undefined
        break
      }
      case 'register': {
        currentValue = entryDoc.meta?.register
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
      await s.save()
    }
  }
}

const ExampleUpdateSchema = z.object({
  text: z.string().max(500),
  jyutping: z.string().max(500).optional(),
  translation: z.string().max(500).optional(),
  explanation: z.string().max(1000).optional(),
  scenario: z.string().max(200).optional(),
  source: z.enum(['user_generated', 'ai_generated', 'literature', 'media']).optional(),
  isFeatured: z.boolean().optional()
})

const UpdateEntrySchema = z.object({
  baseVersion: z.number().int().min(0),
  headword: z.object({
    display: z.string().max(200).optional(),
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
    definition: z.string().min(1, '釋義不能為空').max(2000),
    label: z.string().max(100).optional(),
    examples: z.array(ExampleUpdateSchema).max(20).optional(),
    images: z.array(z.string().max(300)).max(3).optional(),
    subSenses: z.array(z.object({
      label: z.string().max(100),
      definition: z.string().max(2000),
      examples: z.array(ExampleUpdateSchema).max(20).optional()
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
    register: z.enum(['', '口語', '書面', '粗俗', '文雅', '中性']).optional(),
    usage: z.string().max(2000).optional(),
    notes: z.string().max(2000).optional(),
    etymology: z.string().max(2000).optional(),
    pos: z.string().max(100).optional()
  }).optional(),
  status: z.enum(['draft', 'pending_review', 'approved', 'rejected']).optional(),
  reviewNotes: z.string().trim().max(500, '拒絕原因最多500個字符').optional(),
  lexemeId: z.string().max(64).optional(),
  morphemeRefs: z.array(z.object({
    targetEntryId: z.string().max(64).optional(),
    position: z.number().int().min(0).max(200).optional(),
    char: z.string().max(20).optional(),
    jyutping: z.string().max(100).optional(),
    note: z.string().max(500).optional()
  })).max(30).optional()
})

function mapExample(ex: z.infer<typeof ExampleUpdateSchema>) {
  return {
    text: convertToHongKongTraditional(ex.text),
    jyutping: ex.jyutping,
    translation: ex.translation !== undefined ? convertToHongKongTraditional(ex.translation) : '',
    explanation: ex.explanation !== undefined ? convertToHongKongTraditional(ex.explanation) : undefined,
    scenario: ex.scenario !== undefined ? convertToHongKongTraditional(ex.scenario) : undefined,
    source: ex.source || ('user_generated' as const),
    ...(ex.isFeatured !== undefined ? { isFeatured: ex.isFeatured } : {})
  }
}

export default defineEventHandler(async (event) => {
  try {
    if (!event.context.auth) {
      throw createError({
        statusCode: 401,
        message: '請先登錄'
      })
    }

    await connectDB()

    const id = getRouterParam(event, 'id')
    if (!id) {
      throw createError({
        statusCode: 400,
        message: '缺少詞條ID'
      })
    }

    let existingEntry = await Entry.findOne({ id })
    if (!existingEntry && isValidObjectId(id)) {
      existingEntry = await Entry.findById(id)
    }
    if (!existingEntry) {
      throw createError({
        statusCode: 404,
        message: '詞條不存在'
      })
    }

    assertNotFaanJyutEntry(existingEntry)

    const body = (await readBody(event).catch(() => ({}))) ?? {}
    const validated = UpdateEntrySchema.safeParse(body)

    if (!validated.success) {
      const message = formatZodErrorToMessage(validated.error)
      throw createError({
        statusCode: 400,
        message
      })
    }

    const auth = event.context.auth
    const userId = auth.id
    const userRole = auth.role
    const data = validated.data

    const effectiveDialectName = data.dialect?.name || existingEntry.dialect?.name || ''
    const isOwner = existingEntry.createdBy === userId
    const isGlobalReviewerOrAdmin = userRole === 'admin' || userRole === 'reviewer'
    const canReviewThisEntry = canReviewDialect(auth, existingEntry.dialect?.name || '')
      && (!data.dialect || canReviewDialect(auth, effectiveDialectName))

    if (!isOwner && !canReviewThisEntry) {
      throw createError({
        statusCode: 403,
        message: '無權編輯此詞條'
      })
    }

    if (entryVersion(existingEntry) !== data.baseVersion) {
      throw createError({
        statusCode: 409,
        message: ENTRY_VERSION_CONFLICT_MESSAGE
      })
    }

    if (existingEntry.status === 'approved' && !canReviewThisEntry) {
      throw createError({
        statusCode: 403,
        message: '已通過審核的詞條不可直接修改，請提交修訂建議'
      })
    }

    if (effectiveDialectName && !canContributeToDialect(auth, effectiveDialectName)) {
      throw createError({
        statusCode: 403,
        message: data.dialect ? '你沒有權限將詞條改為此方言' : '你沒有權限修改此方言的詞條'
      })
    }

    const beforeSnapshot = existingEntry.toObject()
    const beforeImages = new Set(collectSenseImages(beforeSnapshot.senses))
    const changedFields: string[] = []

    if (data.headword) {
      const displayRaw = data.headword.display ?? existingEntry.headword?.display ?? ''
      const displayText = convertToHongKongTraditional(displayRaw)

      let variants: string[] = existingEntry.headword?.variants ?? []
      if (Array.isArray(data.headword.variants)) {
        variants = data.headword.variants.map(v => convertToHongKongTraditional(v))
      }

      existingEntry.headword = {
        display: displayText,
        normalized: convertToHongKongTraditional(data.headword.normalized || displayText),
        isPlaceholder: displayText.includes('□'),
        variants
      }
      changedFields.push('headword')
    }

    if (data.dialect) {
      existingEntry.dialect = data.dialect
      changedFields.push('dialect')
    }

    if (data.phonetic) {
      existingEntry.phonetic = data.phonetic
      changedFields.push('phonetic')
    }

    if (data.entryType) {
      existingEntry.entryType = data.entryType
      changedFields.push('entryType')
    }

    if (data.senses) {
      const validSenses = data.senses.filter(s => typeof s.definition === 'string' && s.definition.trim().length > 0)
      if (validSenses.length > 0) {
        existingEntry.senses = validSenses.map(sense => ({
          definition: convertToHongKongTraditional(sense.definition.trim()),
          label: sense.label,
          examples: sense.examples?.map(mapExample),
          images: Array.isArray(sense.images) ? sense.images.slice(0, 3) : undefined,
          subSenses: sense.subSenses?.map(sub => ({
            label: sub.label || '',
            definition: convertToHongKongTraditional((sub.definition || '').trim()),
            examples: sub.examples?.map(mapExample)
          }))
        }))
        changedFields.push('senses')
      }
    }

    if (data.theme) {
      const existingTheme = (existingEntry.theme as any)?.toObject?.() ?? { ...(existingEntry.theme || {}) }
      existingEntry.theme = {
        ...existingTheme,
        ...data.theme
      }
      changedFields.push('theme')
    }

    if (data.meta) {
      const existingMeta = (existingEntry.meta as any)?.toObject?.() ?? { ...(existingEntry.meta || {}) }
      const nextMeta: Record<string, any> = { ...existingMeta }
      if ('register' in data.meta) {
        nextMeta.register = data.meta.register || undefined
      }
      if (data.meta.usage !== undefined) {
        nextMeta.usage = data.meta.usage ? convertToHongKongTraditional(data.meta.usage) : ''
      }
      if (data.meta.notes !== undefined) {
        nextMeta.notes = data.meta.notes ? convertToHongKongTraditional(data.meta.notes) : ''
      }
      if (data.meta.etymology !== undefined) {
        nextMeta.etymology = data.meta.etymology
      }
      if (data.meta.pos !== undefined) {
        nextMeta.pos = data.meta.pos
      }
      existingEntry.meta = nextMeta
      changedFields.push('meta')
    }

    // 禁止普通貢獻者修改既有詞條的 lexemeId，並對變更執行泛粵隔離攔截
    if (data.lexemeId !== undefined && data.lexemeId !== '' && !String(data.lexemeId).startsWith('__unassigned__:')) {
      if (data.lexemeId !== existingEntry.lexemeId) {
        if (!isGlobalReviewerOrAdmin) {
          throw createError({
            statusCode: 403,
            message: '無權修改詞條所屬詞語組'
          })
        }
        assertNotFaanJyutLexeme(await Lexeme.findOne({ id: data.lexemeId }).select('meta.sourceBook').lean())
        existingEntry.lexemeId = data.lexemeId
        changedFields.push('lexemeId')
        await Lexeme.updateOne({ id: data.lexemeId }, { $setOnInsert: { id: data.lexemeId } }, { upsert: true })
      }
    }

    if (data.morphemeRefs !== undefined) {
      existingEntry.morphemeRefs = Array.isArray(data.morphemeRefs) ? data.morphemeRefs : []
      changedFields.push('morphemeRefs')
    }

    if (data.status) {
      const statusActuallyChanged = data.status !== existingEntry.status
      if (data.status === 'approved' || data.status === 'rejected') {
        if (!canReviewThisEntry) {
          throw createError({
            statusCode: 403,
            message: '無權更改審核狀態'
          })
        }
        if (statusActuallyChanged) {
          if (data.status === 'approved' && userRole !== 'admin' && existingEntry.createdBy === userId) {
            throw createError({
              statusCode: 403,
              message: '審核員不可審批自己建立的詞條'
            })
          }
          if (data.status === 'rejected' && !data.reviewNotes?.trim()) {
            throw createError({
              statusCode: 400,
              message: '拒絕詞條時必須提供拒絕原因（reviewNotes）'
            })
          }
          existingEntry.reviewedBy = userId
          existingEntry.reviewedAt = new Date()
          if (data.status === 'rejected') {
            existingEntry.reviewNotes = data.reviewNotes
          }
        }
      }
      if (data.status === 'draft' && existingEntry.status === 'pending_review' && !canReviewThisEntry) {
        throw createError({
          statusCode: 403,
          message: '無權將待審核詞條退回草稿'
        })
      }
      if (data.status === 'pending_review' && existingEntry.status !== 'pending_review') {
        if (!existingEntry.headword?.display) {
          throw createError({
            statusCode: 400,
            message: '詞條文本不能為空'
          })
        }
        if (!existingEntry.senses?.length || !existingEntry.senses[0]?.definition) {
          throw createError({
            statusCode: 400,
            message: '釋義不能為空'
          })
        }
      }
      existingEntry.status = data.status
      if (statusActuallyChanged) {
        changedFields.push('status')
      }
    }

    existingEntry.updatedBy = userId
    await existingEntry.save()

    if (changedFields.length > 0) {
      await EditHistory.create({
        entryId: existingEntry._id.toString(),
        userId,
        beforeSnapshot,
        afterSnapshot: existingEntry.toObject(),
        changedFields,
        action: 'update'
      })
    }

    // 清理已被替換/移除且無其他詞條引用的孤兒配圖
    if (changedFields.includes('senses') && beforeImages.size > 0) {
      const afterImages = new Set(collectSenseImages(existingEntry.senses))
      const removedImages = [...beforeImages].filter(pid => !afterImages.has(pid))
      if (removedImages.length > 0) {
        void (async () => {
          for (const publicId of removedImages) {
            const stillReferenced = await Entry.exists({ 'senses.images': publicId })
            if (!stillReferenced) {
              await deleteImage(publicId)
            }
          }
        })().catch(err => console.error('[Entry Update] Orphan image cleanup failed:', err))
      }
    }

    if (changedFields.includes('status') && (data.status === 'approved' || data.status === 'rejected') && canReviewThisEntry) {
      const entryObj = existingEntry.toObject()
      const recipients = getEntryNotificationRecipients(entryObj, userId)
      const entryHeadword = existingEntry.headword?.display || ''
      const entryDialect = existingEntry.dialect?.name || ''
      if (data.status === 'approved') {
        await Promise.allSettled(
          recipients.map(uid =>
            createNotificationSafely({
              userId: uid,
              type: 'review_approved',
              title: '詞條已通過審核',
              message: `您的詞條「${entryHeadword}」已通過審核並發佈`,
              actionUrl: `/entries?search=${existingEntry.id}`,
              metadata: { entryId: existingEntry.id, headword: entryHeadword, dialect: entryDialect }
            })
          )
        )
      } else {
        await Promise.allSettled(
          recipients.map(uid =>
            createNotificationSafely({
              userId: uid,
              type: 'review_rejected',
              title: '詞條被拒絕',
              message: `您的詞條「${entryHeadword}」被拒絕：${data.reviewNotes}`,
              actionUrl: `/entries?search=${existingEntry.id}`,
              metadata: { entryId: existingEntry.id, headword: entryHeadword, dialect: entryDialect, reviewNotes: data.reviewNotes, reviewedBy: userId }
            })
          )
        )
      }
    }

    // 詞素詞頭同步：僅在已審核詞條由審核員/管理員修改時觸發，且跳過泛粵詞條並以 existingEntry.id 查詢
    if (changedFields.includes('headword') && existingEntry.status === 'approved' && isGlobalReviewerOrAdmin) {
      const oldDisplay = beforeSnapshot.headword?.display ?? ''
      const newDisplay = convertToHongKongTraditional((existingEntry.headword?.display ?? '').trim())
      const targetKey = existingEntry.id
      if (oldDisplay !== newDisplay && newDisplay !== '' && targetKey) {
        const affected = await Entry.find({
          'morphemeRefs.targetEntryId': targetKey,
          sourceBook: { $ne: 'faanjyut' }
        } as any).sort({ id: 1 }).exec()

        const newChars = Array.from(newDisplay)
        for (const E of affected) {
          if (isFaanJyutEntry(E)) continue
          const refs = E.morphemeRefs || []
          const matchingRefs = refs
            .map((r: { targetEntryId?: string; position?: number; char?: string }, i: number) => ({ ref: r, i }))
            .filter(({ ref }: { ref: { targetEntryId?: string } }) => ref.targetEntryId === targetKey)
          if (matchingRefs.length === 0) continue

          const beforeCascade = E.toObject()
          const rawDisplay = (E.headword?.display ?? '') || ''
          const normalizedWasDisplay = (E.headword?.normalized ?? '') === rawDisplay
          const displayChars = Array.from(rawDisplay)

          const sorted = [...matchingRefs].sort(
            (a, b) => (a.ref.position ?? 0) - (b.ref.position ?? 0)
          )
          for (const { ref } of sorted) {
            const position = ref.position
            const oldLen = (ref.char ? Array.from(String(ref.char)).length : 0) || 1
            ref.char = newDisplay
            if (position != null && position >= 0) {
              const end = position + oldLen
              if (end > displayChars.length) continue
              const replacementChars = newChars.length === oldLen
                ? newChars
                : newChars.slice(0, oldLen)
              displayChars.splice(position, oldLen, ...replacementChars)
            }
          }

          const display = displayChars.join('')
          if (!E.headword) {
            E.headword = { display: '', normalized: '', isPlaceholder: false, variants: [] }
          }
          E.headword.display = display
          if (normalizedWasDisplay) {
            E.headword.normalized = display
          }
          E.headword.isPlaceholder = display.includes('□')
          E.morphemeRefs = refs
          E.updatedBy = userId
          try {
            await E.save()
            await EditHistory.create({
              entryId: E._id.toString(),
              userId,
              beforeSnapshot: beforeCascade,
              afterSnapshot: E.toObject(),
              changedFields: ['headword', 'morphemeRefs'],
              action: 'update',
              comment: `詞素詞頭同步：${oldDisplay} → ${newDisplay}（源自詞條 ${targetKey}）`
            })
          } catch (err: any) {
            console.error('Morpheme headword sync: failed to update entry', E.id, err?.message)
          }
        }
      }
    }

    await resolvePendingAISuggestions(existingEntry, existingEntry.id, userId)

    return {
      success: true,
      data: {
        id: existingEntry.id,
        headword: existingEntry.headword,
        status: existingEntry.status,
        version: (existingEntry as any).__v ?? data.baseVersion + 1
      }
    }
  } catch (error: any) {
    console.error('Update entry error:', error)
    if (error.statusCode) throw error

    if (isEntryVersionConflict(error)) {
      throw createError({
        statusCode: 409,
        message: ENTRY_VERSION_CONFLICT_MESSAGE
      })
    }

    if (error.code === 11000) {
      throw createError({
        statusCode: 409,
        message: formatMongoDuplicateMessage(error)
      })
    }

    throw createError({
      statusCode: 500,
      message: '更新詞條失敗'
    })
  }
})
