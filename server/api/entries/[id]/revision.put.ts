import { collectSenseImages, protectSenseImages } from '../../../utils/sense-images'
import { z } from 'zod'
import { canContributeToDialect } from '../../../utils/auth'
import { formatZodErrorToMessage } from '../../../utils/validation'
import { EntryRevision } from '../../../utils/EntryRevision'
import { findEntryByIdentifier } from '../../../utils/entryLookup'
import { assertNotFaanJyutEntry } from '../../../utils/faanjyut/intercept'
import { ENTRY_VERSION_CONFLICT_MESSAGE, entryVersion } from '../../../utils/entry-version'
import {
  EntryContentPatchSchema,
  applyEntryContentPatch,
  entryContentSnapshot,
  getChangedContentFields
} from '../../../utils/entryContentPatch'

const SubmitRevisionSchema = EntryContentPatchSchema.omit({ lexemeId: true }).extend({
  baseVersion: z.number().int().min(0),
  note: z.string().trim().max(500, '修訂說明最多500個字符').optional(),
  expectedUpdatedAt: z.string().optional()
})

function revisionSummary(revision: any) {
  return {
    id: revision._id.toString(),
    entryId: revision.entryId,
    baseVersion: revision.baseVersion,
    changedFields: revision.changedFields,
    note: revision.note,
    submittedBy: revision.submittedBy,
    submittedAt: revision.submittedAt?.toISOString?.() ?? revision.submittedAt,
    updatedAt: revision.updatedAt?.toISOString?.() ?? revision.updatedAt
  }
}

export default defineEventHandler(async (event) => {
  try {
    if (!event.context.auth) {
      throw createError({ statusCode: 401, message: '請先登錄' })
    }

    await connectDB()

    const id = getRouterParam(event, 'id')
    if (!id) {
      throw createError({ statusCode: 400, message: '缺少詞條ID' })
    }

    const entry = await findEntryByIdentifier(id)
    if (!entry) {
      throw createError({ statusCode: 404, message: '詞條不存在' })
    }

    assertNotFaanJyutEntry(entry)

    const auth = event.context.auth
    if (entry.createdBy !== auth.id) {
      throw createError({ statusCode: 403, message: '只有詞條創建者可以提交修訂' })
    }
    if (entry.status !== 'approved') {
      throw createError({ statusCode: 400, message: '只有已發佈詞條可以提交修訂' })
    }

    const body = await readBody(event)
    const validated = SubmitRevisionSchema.safeParse(body)
    if (!validated.success) {
      throw createError({ statusCode: 400, message: formatZodErrorToMessage(validated.error) })
    }
    const data = validated.data

    const effectiveDialectName = data.dialect?.name || entry.dialect?.name
    if (effectiveDialectName && !canContributeToDialect(auth, effectiveDialectName)) {
      throw createError({
        statusCode: 403,
        message: data.dialect ? '你沒有權限將詞條修訂為此方言' : '你沒有權限修訂此方言的詞條'
      })
    }

    if (entryVersion(entry) !== data.baseVersion) {
      throw createError({ statusCode: 409, message: ENTRY_VERSION_CONFLICT_MESSAGE })
    }

    const beforeContent = entryContentSnapshot(entry)
    const proposal = entry.toObject()
    applyEntryContentPatch(proposal, data)
    const afterContent = entryContentSnapshot(proposal)

    if (!afterContent.headword?.display?.trim()) {
      throw createError({ statusCode: 400, message: '詞頭不能為空' })
    }
    if (!Array.isArray(afterContent.senses) || !afterContent.senses[0]?.definition?.trim()) {
      throw createError({ statusCode: 400, message: '釋義不能為空' })
    }

    const changedFields = getChangedContentFields(beforeContent, afterContent)
    if (changedFields.length === 0) {
      throw createError({ statusCode: 400, message: '沒有偵測到修訂內容' })
    }

    if (changedFields.includes('senses')) {
      const existing = new Set(collectSenseImages(entry.senses))
      await protectSenseImages(collectSenseImages(afterContent.senses).filter(id => !existing.has(id)))
    }

    const pending = await EntryRevision.findOne({ entryId: entry.id, status: 'pending' })
    let revision
    if (pending) {
      if (pending.submittedBy !== auth.id) {
        throw createError({ statusCode: 403, message: '此詞條已有其他貢獻者的待審修訂' })
      }
      const expected = data.expectedUpdatedAt ? new Date(data.expectedUpdatedAt) : null
      if (!expected || Number.isNaN(expected.getTime()) || !pending.updatedAt || pending.updatedAt.getTime() !== expected.getTime()) {
        throw createError({ statusCode: 409, message: '修訂內容已被更新，請重新整理後再試' })
      }
      revision = await EntryRevision.findOneAndUpdate(
        {
          _id: pending._id,
          status: 'pending',
          ...(pending.updatedAt ? { updatedAt: pending.updatedAt } : {})
        },
        {
          $set: {
            baseVersion: data.baseVersion,
            proposedData: afterContent,
            changedFields,
            note: data.note !== undefined ? data.note : pending.note,
            submittedAt: new Date()
          }
        },
        { new: true }
      )
      if (!revision) {
        throw createError({ statusCode: 409, message: '此修訂已被處理，請重新整理後再試' })
      }
    } else {
      try {
        revision = await EntryRevision.create({
          entryId: entry.id,
          baseVersion: data.baseVersion,
          proposedData: afterContent,
          changedFields,
          note: data.note,
          status: 'pending',
          submittedBy: auth.id,
          submittedAt: new Date()
        })
      } catch (error: any) {
        if (error?.code === 11000) {
          throw createError({ statusCode: 409, message: '此詞條已有待審修訂，請重新整理後再試' })
        }
        throw error
      }
    }

    return {
      success: true,
      message: '修訂已提交審核',
      data: revisionSummary(revision)
    }
  } catch (error: any) {
    console.error('Submit entry revision error:', error)
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, message: '提交修訂失敗' })
  }
})
