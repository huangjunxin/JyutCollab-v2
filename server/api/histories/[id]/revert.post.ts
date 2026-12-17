import mongoose from 'mongoose'
import { canContributeToDialect } from '../../../utils/auth'
import { removeEntry } from '../../../utils/remove-entry'
import { collectSenseImages, queueUnusedSenseImages } from '../../../utils/sense-images'
import { Lexeme } from '../../../utils/Lexeme'
import { assertValidObjectId, isValidObjectId } from '../../../utils/validation'
import { assertNotFaanJyutEntry, assertNotFaanJyutLexeme } from '../../../utils/faanjyut/intercept'

const CONTRIBUTOR_RESTORE_FIELDS = [
  'morphemeRefs',
  'headword',
  'dialect',
  'phonetic',
  'entryType',
  'senses',
  'refs',
  'theme',
  'meta'
] as const

const REVIEWER_RESTORE_FIELDS = [
  'lexemeId',
  'morphemeRefs',
  'headword',
  'dialect',
  'phonetic',
  'entryType',
  'senses',
  'refs',
  'theme',
  'meta',
  'status',
  'reviewedBy',
  'reviewedAt',
  'reviewNotes'
] as const

const OPTIONAL_RESTORE_FIELDS = new Set([
  'lexemeId',
  'morphemeRefs',
  'refs',
  'reviewedBy',
  'reviewedAt',
  'reviewNotes'
])

export default defineEventHandler(async (event) => {
  try {
    if (!event.context.auth) {
      throw createError({
        statusCode: 401,
        message: '請先登錄'
      })
    }

    const user = event.context.auth
    const historyId = assertValidObjectId(getRouterParam(event, 'id'), '歷史記錄 ID')

    await connectDB()

    return await mongoose.connection.transaction(async (session) => {
      const history = await EditHistory.findById(historyId).session(session)
      if (!history) {
        throw createError({
          statusCode: 404,
          message: '歷史記錄不存在'
        })
      }

      if (history.isReverted) {
        throw createError({
          statusCode: 409,
          message: '該歷史記錄已被撤銷'
        })
      }

      if (history.entryId.startsWith('faanjyut:')) {
        throw createError({ statusCode: 409, message: '請從泛粵字表恢復格歷史' })
      }

      const entry = isValidObjectId(history.entryId) ? await Entry.findById(history.entryId).session(session) : null
      assertNotFaanJyutEntry(entry)
      assertNotFaanJyutEntry(history.beforeSnapshot as { sourceBook?: string | null } | null | undefined)

      const isAdmin = user.role === 'admin'
      const isReviewerOrAdmin = isAdmin || user.role === 'reviewer'
      const beforeSnap = (history.beforeSnapshot || {}) as Record<string, any>
      if (!isReviewerOrAdmin && (entry?.status === 'approved' || beforeSnap.status === 'approved')) {
        throw createError({ statusCode: 403, message: '已發佈詞條的撤銷需由審核員處理' })
      }

      if (history.action === 'delete') {
        if (!isAdmin) {
          throw createError({
            statusCode: 403,
            message: '僅管理員可還原已刪除詞條'
          })
        }
      } else if (history.action === 'create') {
        if (!entry) {
          throw createError({
            statusCode: 404,
            message: '詞條已不存在'
          })
        }
        if (entry.status === 'approved') {
          if (!isAdmin) {
            throw createError({
              statusCode: 403,
              message: '僅管理員可撤銷已發佈詞條的建立記錄'
            })
          }
        } else if (!isReviewerOrAdmin) {
          throw createError({
            statusCode: 403,
            message: '無權撤銷此建立記錄'
          })
        }
      } else if (history.action === 'status_change') {
        if (!isReviewerOrAdmin) {
          throw createError({
            statusCode: 403,
            message: '僅審核員或管理員可撤銷狀態變更記錄'
          })
        }
      } else {
        if (!entry) {
          throw createError({
            statusCode: 404,
            message: '詞條不存在'
          })
        }
        if (!isReviewerOrAdmin) {
          const isOwnHistory = history.userId === user.id && entry.createdBy === user.id
          const currentEditable = entry.status === 'draft' || entry.status === 'rejected'
          const beforeStatus = beforeSnap.status
          const beforeEditable = !beforeStatus || beforeStatus === 'draft' || beforeStatus === 'rejected'
          const currentDialect = entry.dialect?.name || ''
          const targetDialect = beforeSnap.dialect?.name || currentDialect
          const hasDialectPerm = canContributeToDialect(user, currentDialect)
            && (!targetDialect || canContributeToDialect(user, targetDialect))

          if (!isOwnHistory || !currentEditable || !beforeEditable || !hasDialectPerm) {
            throw createError({
              statusCode: 403,
              message: '貢獻者僅可撤銷自己於草稿或已拒絕狀態下的本人編輯記錄'
            })
          }
        }
      }

      if (history.action === 'delete') {
        if (entry) {
          throw createError({
            statusCode: 409,
            message: '詞條已存在，無法還原刪除記錄'
          })
        }
        if (Object.keys(beforeSnap).length === 0) {
          throw createError({
            statusCode: 400,
            message: '無可恢復的快照數據'
          })
        }
      } else if (history.action !== 'create') {
        if (!entry) {
          throw createError({
            statusCode: 404,
            message: '詞條不存在'
          })
        }
        if (Object.keys(beforeSnap).length === 0) {
          throw createError({
            statusCode: 400,
            message: '無可恢復的快照數據'
          })
        }
        if (isReviewerOrAdmin && typeof beforeSnap.lexemeId === 'string' && beforeSnap.lexemeId) {
          assertNotFaanJyutLexeme(await Lexeme.findOne({ id: beforeSnap.lexemeId }).session(session).select('meta.sourceBook').lean())
        }
      }

      const claimed = await EditHistory.findOneAndUpdate(
        { _id: historyId, isReverted: { $ne: true } },
        { $set: { isReverted: true, revertedAt: new Date(), revertedBy: user.id } },
        { returnDocument: 'after', session }
      )
      if (!claimed) {
        throw createError({
          statusCode: 409,
          message: '該歷史記錄已被撤銷或正在處理中'
        })
      }

      let beforeSnapshot: Record<string, any>
      let afterSnapshot: Record<string, any>
      let revertedEntry: any = entry
      let revertAction: 'create' | 'update' | 'delete' = 'update'

      if (history.action === 'create') {
        beforeSnapshot = entry!.toObject()
        await removeEntry(entry!, session)
        afterSnapshot = {}
        revertedEntry = null
        revertAction = 'delete'
      } else if (history.action === 'delete') {
        beforeSnapshot = {}
        const { __v: _ignoredV, updatedAt: _ignoredUpdatedAt, ...restorableDoc } = beforeSnap
        revertedEntry = await new Entry({
          ...restorableDoc,
          updatedAt: new Date(),
          updatedBy: user.id
        }).save({ session, timestamps: { updatedAt: false } })
        afterSnapshot = revertedEntry.toObject()
        revertAction = 'create'
      } else {
        beforeSnapshot = entry!.toObject()
        const fieldsToRestore = isReviewerOrAdmin ? REVIEWER_RESTORE_FIELDS : CONTRIBUTOR_RESTORE_FIELDS

        for (const field of fieldsToRestore) {
          if (beforeSnap[field] !== undefined) {
            entry!.set(field, beforeSnap[field])
          } else if (OPTIONAL_RESTORE_FIELDS.has(field)) {
            entry!.set(field, undefined)
          }
        }

        entry!.updatedBy = user.id
        await entry!.save({ session })
        afterSnapshot = entry!.toObject()
      }

      if (revertedEntry?.lexemeId) {
        await Lexeme.updateOne({ id: revertedEntry.lexemeId }, { $setOnInsert: { id: revertedEntry.lexemeId } }, { upsert: true, session })
      }
      if (revertAction === 'update') {
        const kept = new Set(collectSenseImages(revertedEntry.senses))
        await queueUnusedSenseImages(collectSenseImages(beforeSnapshot.senses).filter(id => !kept.has(id)), session)
      }

      await new EditHistory({
        entryId: (revertedEntry?._id || history.entryId).toString(),
        userId: user.id,
        beforeSnapshot,
        afterSnapshot,
        changedFields: ['_reverted'],
        action: revertAction,
        comment: `撤銷歷史記錄 ${historyId}`
      }).save({ session })

      return {
        success: true,
        message: '已撤銷到歷史版本',
        data: revertedEntry ? {
          id: revertedEntry.id,
          status: revertedEntry.status,
          version: (revertedEntry as any).__v ?? 0
        } : null
      }
    })
  } catch (error: any) {
    console.error('Revert history error:', error)
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '撤銷操作失敗'
    })
  }
})
