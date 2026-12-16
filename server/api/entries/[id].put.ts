import { z } from 'zod'
import { canContributeToDialect } from '../../utils/auth'
import { formatZodErrorToMessage } from '../../utils/validation'
import { connectDB } from '../../utils/db'
import { AISuggestion } from '../../utils/AISuggestion'
import { createNotificationSafely, getEntryNotificationRecipients } from '../../utils/Notification'
import { assertNotFaanJyutEntry } from '../../utils/faanjyut/intercept'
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
 * 比對條目當前欄位值與 pending AI 建議的 suggestedContent。
 * 若一致則標記為 accepted（auto_matched_on_save），否則保持 pending。
 * 僅處理 userAction === 'pending' 的記錄——已由客戶端標記為 ignored/rejected 的記錄不處理。
 */
async function resolvePendingAISuggestions(entryDoc: any, entryId: string) {
  const pendingSuggestions = await AISuggestion.find({
    userAction: 'pending',
    $or: [
      { entryId },
      // 新建詞條可能只有 clientEntryKey，在 PUT 場景通常已有 entryId，保留兼容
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
        // example 在客戶端總是即時接受（generateAIExamples），不應有 pending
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
    // Check auth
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

    // 先用自定義 id 查找，若未找到且 id 形如 MongoDB ObjectId 則用 _id 查找（與列表返回 id 方式一致）
    let existingEntry = await Entry.findOne({ id } as any)
    if (!existingEntry && /^[a-f\d]{24}$/i.test(id)) {
      // Mongoose model overloads 導致型別不可呼叫，用 assertion
      existingEntry = await (Entry as any).findById(id)
    }
    if (!existingEntry) {
      throw createError({
        statusCode: 404,
        message: '詞條不存在'
      })
    }

    // 泛粵字表數據一律拒絕普通寫入口（FaanjyutV1Design.md §9）
    assertNotFaanJyutEntry(existingEntry)

    const body = await readBody(event)
    const validated = UpdateEntrySchema.safeParse(body)

    if (!validated.success) {
      const message = formatZodErrorToMessage(validated.error)
      throw createError({
        statusCode: 400,
        message
      })
    }

    const userId = event.context.auth.id
    const userRole = event.context.auth.role

    // Check permission - only owner or admin/reviewer can edit
    const isOwner = existingEntry.createdBy === userId
    const isReviewerOrAdmin = userRole === 'admin' || userRole === 'reviewer'
    const canEdit = isOwner || isReviewerOrAdmin

    if (!canEdit) {
      throw createError({
        statusCode: 403,
        message: '無權編輯此詞條'
      })
    }

    const data = validated.data

    if (entryVersion(existingEntry) !== data.baseVersion) {
      throw createError({
        statusCode: 409,
        message: ENTRY_VERSION_CONFLICT_MESSAGE
      })
    }

    if (existingEntry.status === 'approved' && !isReviewerOrAdmin) {
      throw createError({
        statusCode: 403,
        message: '已通過審核的詞條不可直接修改，請使用「提交修訂」功能'
      })
    }

    const effectiveDialectName = data.dialect?.name || existingEntry.dialect?.name
    if (effectiveDialectName && !canContributeToDialect(event.context.auth, effectiveDialectName)) {
      throw createError({
        statusCode: 403,
        message: data.dialect ? '你沒有權限將詞條改為此方言' : '你沒有權限修改此方言的詞條'
      })
    }

    const beforeSnapshot = existingEntry.toObject()
    const changedFields = applyEntryContentPatch(existingEntry, data)

    // Update status (only reviewers/admins can approve/reject)
    if (data.status) {
      // 只在狀態實際變更時才記錄為 changed，避免重複通知
      const statusActuallyChanged = data.status !== existingEntry.status
      if (data.status === 'approved' || data.status === 'rejected') {
        if (!isReviewerOrAdmin) {
          throw createError({
            statusCode: 403,
            message: '無權更改審核狀態'
          })
        }
        if (statusActuallyChanged) {
          // 真正轉為拒絕時必須提供原因，避免通知帶空原因或舊原因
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
      // Block non-reviewers from moving pending_review back to draft (removes from review queue)
      if (data.status === 'draft' && existingEntry.status === 'pending_review' && !isReviewerOrAdmin) {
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

    // Set updatedBy
    existingEntry.updatedBy = userId

    // Save changes
    await existingEntry.save()

    // Create edit history if there were changes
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

    // 狀態旁路通知：審核員/管理員直接在 PUT 中改狀態時，也要發通知
    if (changedFields.includes('status') && (data.status === 'approved' || data.status === 'rejected') && isReviewerOrAdmin) {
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
        // rejected — refinement 保證 data.reviewNotes 存在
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

    // 詞素詞頭同步：當本詞條的 headword.display 變更時，同步更新所有引用本詞條的多音節詞的對應選字與詞頭
    if (changedFields.includes('headword')) {
      const oldDisplay = beforeSnapshot.headword?.display ?? ''
      const newDisplay = (existingEntry.headword?.display ?? '').trim()
      await syncMorphemeHeadwordReferences(existingEntry.id || id, oldDisplay, newDisplay, userId)
    }

    // 服務端 auto-match：將欄位值與 AI 建議一致的 pending 記錄標記為 accepted
    // 注意：existingEntry.id 是應用層 nanoid，與前端 getRealEntryId() 傳入 AI 建議的 entryId 一致
    // 不可用 _id（MongoDB ObjectId），否則與 AI 建議記錄中的 entryId 無法匹配
    await resolvePendingAISuggestions(existingEntry, existingEntry.id)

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
