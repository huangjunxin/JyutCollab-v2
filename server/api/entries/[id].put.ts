import { z } from 'zod'
import { canContributeToDialect, canReviewDialect } from '../../utils/auth'
import { formatZodErrorToMessage, isValidObjectId } from '../../utils/validation'
import { connectDB } from '../../utils/db'
import { AISuggestion } from '../../utils/AISuggestion'
import { Lexeme } from '../../utils/Lexeme'
import { collectSenseImages, protectSenseImages, queueUnusedSenseImages } from '../../utils/sense-images'
import { createNotificationSafely, getEntryNotificationRecipients } from '../../utils/Notification'
import { assertNotFaanJyutEntry, assertNotFaanJyutLexeme } from '../../utils/faanjyut/intercept'
import { ENTRY_VERSION_CONFLICT_MESSAGE, entryVersion, isEntryVersionConflict } from '../../utils/entry-version'
import { EntryContentPatchSchema, applyEntryContentPatch } from '../../utils/entryContentPatch'
import { syncMorphemeHeadwordReferences } from '../../utils/entryMorphemeSync'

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

const UpdateEntrySchema = EntryContentPatchSchema.extend({
  baseVersion: z.number().int().min(0),
  status: z.enum(['draft', 'pending_review', 'approved', 'rejected']).optional(),
  reviewNotes: z.string().trim().max(500, '拒絕原因最多500個字符').optional()
})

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
        message: '已通過審核的詞條不可直接修改，請使用「提交修訂」功能'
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
    const changedFields = applyEntryContentPatch(existingEntry, data)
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
      }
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
          if (userRole !== 'admin' && existingEntry.createdBy === userId) {
            throw createError({
              statusCode: 403,
              message: '審核員不可審核自己建立的詞條'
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
    if (changedFields.includes('senses')) {
      const afterImages = collectSenseImages(existingEntry.senses)
      await protectSenseImages(afterImages.filter(id => !beforeImages.has(id)))
      const keptImages = new Set(afterImages)
      await queueUnusedSenseImages([...beforeImages].filter(id => !keptImages.has(id)))
    }
    await existingEntry.save()

    if (changedFields.includes('lexemeId')) {
      const id = existingEntry.lexemeId
      await Lexeme.updateOne({ id }, { $setOnInsert: { id } }, { upsert: true })
    }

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
      const newDisplay = (existingEntry.headword?.display ?? '').trim()
      await syncMorphemeHeadwordReferences(existingEntry.id, oldDisplay, newDisplay, userId)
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
