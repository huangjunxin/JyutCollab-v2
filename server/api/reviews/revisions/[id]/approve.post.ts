import { collectSenseImages, queueUnusedSenseImages } from '../../../../utils/sense-images'
import { z } from 'zod'
import mongoose from 'mongoose'
import { formatZodErrorToMessage } from '../../../../utils/validation'
import { EntryRevision } from '../../../../utils/EntryRevision'
import { createNotificationSafely, getEntryNotificationRecipients } from '../../../../utils/Notification'
import { assertNotFaanJyutEntry } from '../../../../utils/faanjyut/intercept'
import { ENTRY_VERSION_CONFLICT_MESSAGE, entryVersion } from '../../../../utils/entry-version'
import { EntryContentPatchSchema, applyProposedContent, entryContentSnapshot, getChangedContentFields } from '../../../../utils/entryContentPatch'
import { syncMorphemeHeadwordReferences } from '../../../../utils/entryMorphemeSync'

const ApproveRevisionSchema = z.object({
  notes: z.string().trim().max(500, '審核備註最多500個字符').optional(),
  expectedUpdatedAt: z.string().optional()
})

export default defineEventHandler(async (event) => {
  try {
    if (!event.context.auth) {
      throw createError({ statusCode: 401, message: '請先登錄' })
    }
    const auth = event.context.auth
    if (auth.role !== 'reviewer' && auth.role !== 'admin') {
      throw createError({ statusCode: 403, message: '無權執行審核操作' })
    }

    await connectDB()

    const id = getRouterParam(event, 'id')
    if (!id || !/^[a-f\d]{24}$/i.test(id)) {
      throw createError({ statusCode: 400, message: '缺少修訂ID' })
    }

    const body = await readBody(event).catch(() => ({}))
    const validated = ApproveRevisionSchema.safeParse(body || {})
    if (!validated.success) {
      throw createError({ statusCode: 400, message: formatZodErrorToMessage(validated.error) })
    }

    const revision = await EntryRevision.findById(id)
    if (!revision) {
      throw createError({ statusCode: 404, message: '修訂不存在' })
    }
    if (auth.role !== 'admin' && revision.submittedBy === auth.id) {
      throw createError({ statusCode: 403, message: '審核員不可審核自己提交的修訂' })
    }
    if (revision.status !== 'pending') {
      throw createError({ statusCode: 400, message: '此修訂已被處理' })
    }
    if (validated.data.expectedUpdatedAt) {
      const expected = new Date(validated.data.expectedUpdatedAt)
      if (!revision.updatedAt || Number.isNaN(expected.getTime()) || revision.updatedAt.getTime() !== expected.getTime()) {
        throw createError({ statusCode: 409, message: '修訂內容已更新，請重新整理後再審核' })
      }
    }

    const parsedProposal = EntryContentPatchSchema.safeParse(revision.proposedData)
    if (!parsedProposal.success) {
      throw createError({ statusCode: 400, message: '修訂內容無效' })
    }

    let claimedRevision: any
    let entry: any
    let beforeSnapshot: any
    let changedFields: string[] = []
    const session = await mongoose.startSession()
    try {
      await session.withTransaction(async () => {
        const now = new Date()
        const nextClaimed = await EntryRevision.findOneAndUpdate(
          {
            _id: revision._id,
            status: 'pending',
            baseVersion: revision.baseVersion,
            ...(revision.updatedAt ? { updatedAt: revision.updatedAt } : {})
          },
          {
            $set: {
              status: 'approved',
              reviewedBy: auth.id,
              reviewedAt: now,
              ...(validated.data.notes ? { reviewNotes: validated.data.notes } : {})
            }
          },
          { new: true, session }
        )
        if (!nextClaimed) {
          throw createError({ statusCode: 409, message: '此修訂已被其他審核員處理' })
        }

        const nextEntry = await Entry.findOne({ id: nextClaimed.entryId }).session(session)
        if (!nextEntry) {
          throw createError({ statusCode: 404, message: '詞條不存在' })
        }
        assertNotFaanJyutEntry(nextEntry)
        if (nextEntry.status !== 'approved') {
          throw createError({ statusCode: 409, message: '詞條已不是已發佈狀態，無法套用修訂' })
        }
        if (entryVersion(nextEntry) !== nextClaimed.baseVersion) {
          throw createError({ statusCode: 409, message: '詞條版本已更新，此修訂已失效，請拒絕並要求提交者重新提交' })
        }

        beforeSnapshot = nextEntry.toObject()
        const beforeContent = entryContentSnapshot(nextEntry)
        applyProposedContent(nextEntry, nextClaimed.proposedData as Record<string, any>)
        nextEntry.updatedBy = auth.id
        const afterContent = entryContentSnapshot(nextEntry)
        changedFields = getChangedContentFields(beforeContent, afterContent)
        if (changedFields.includes('senses')) {
          const kept = new Set(collectSenseImages(nextEntry.senses))
          await queueUnusedSenseImages(collectSenseImages(beforeSnapshot.senses).filter(id => !kept.has(id)), session)
        }
        try {
          await nextEntry.save({ session })
        } catch (saveError: any) {
          if (saveError?.name === 'VersionError') {
            throw createError({ statusCode: 409, message: ENTRY_VERSION_CONFLICT_MESSAGE })
          }
          throw saveError
        }

        await EditHistory.create([{
          entryId: nextEntry._id.toString(),
          userId: auth.id,
          beforeSnapshot,
          afterSnapshot: nextEntry.toObject(),
          changedFields,
          action: 'update',
          comment: `修訂經審核通過（提交者：${nextClaimed.submittedBy}）`
        }], { session })

        claimedRevision = nextClaimed
        entry = nextEntry
      })
    } finally {
      await session.endSession()
    }

    if (!claimedRevision || !entry) {
      throw createError({ statusCode: 500, message: '審核操作失敗' })
    }

    if (changedFields.includes('headword')) {
      try {
        await syncMorphemeHeadwordReferences(
          entry.id,
          beforeSnapshot.headword?.display ?? '',
          entry.headword?.display ?? '',
          auth.id
        )
      } catch (syncError) {
        console.error('Sync morpheme headword references failed:', syncError)
      }
    }

    const entryHeadword = entry.headword?.display || ''
    const entryDialect = entry.dialect?.name || ''
    const recipientSet = new Set<string>([
      ...getEntryNotificationRecipients(entry.toObject(), auth.id),
      claimedRevision.submittedBy
    ].filter((uid): uid is string => !!uid && uid !== auth.id))
    await Promise.allSettled(
      [...recipientSet].map(userId =>
        createNotificationSafely({
          userId,
          type: 'review_approved',
          title: '詞條修訂已通過審核',
          message: `您的詞條「${entryHeadword}」修訂已通過審核並發佈`,
          actionUrl: `/entries?search=${entry.id}`,
          metadata: { entryId: entry.id, headword: entryHeadword, dialect: entryDialect }
        })
      )
    )

    return {
      success: true,
      message: '修訂已通過審核',
      data: {
        id: claimedRevision._id.toString(),
        entryId: entry.id,
        status: claimedRevision.status
      }
    }
  } catch (error: any) {
    console.error('Approve revision error:', error)
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, message: '審核操作失敗' })
  }
})
