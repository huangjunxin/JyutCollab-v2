import { z } from 'zod'
import { DIALECT_IDS, DIALECT_LABELS } from '../../../../shared/dialects'
import { formatZodErrorToMessage } from '../../../utils/validation'
import { EntryRevision } from '../../../utils/EntryRevision'
import { entryVersion } from '../../../utils/entry-version'

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const QuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(10),
  query: z.string().optional(),
  dialectName: z.string().optional(),
  themeIdL3: z.coerce.number().int().optional(),
  createdBy: z.string().optional()
})

export default defineEventHandler(async (event) => {
  try {
    if (!event.context.auth) {
      throw createError({ statusCode: 401, message: '請先登錄' })
    }
    const auth = event.context.auth
    if (auth.role !== 'reviewer' && auth.role !== 'admin') {
      throw createError({ statusCode: 403, message: '無權訪問修訂審核列表' })
    }

    await connectDB()

    const validated = QuerySchema.safeParse(getQuery(event))
    if (!validated.success) {
      throw createError({ statusCode: 400, message: formatZodErrorToMessage(validated.error) })
    }
    const { page, perPage, query: searchQuery, dialectName, themeIdL3, createdBy } = validated.data

    const entryFilter: Record<string, any> = {}
    const proposalFilter: Record<string, any> = {}
    const trimmedSearch = searchQuery?.trim()
    if (trimmedSearch) {
      const escaped = escapeRegex(trimmedSearch)
      entryFilter.$or = [
        { id: { $regex: escaped, $options: 'i' } },
        { 'headword.display': { $regex: escaped, $options: 'i' } },
        { 'headword.normalized': { $regex: escaped, $options: 'i' } },
        { 'headword.variants': { $regex: escaped, $options: 'i' } },
        { 'phonetic.jyutping': { $regex: escaped, $options: 'i' } },
        { 'senses.definition': { $regex: escaped, $options: 'i' } },
        { 'senses.examples.text': { $regex: escaped, $options: 'i' } },
        { 'dialect.name': { $regex: escaped, $options: 'i' } }
      ]
      proposalFilter.$or = [
        { 'proposedData.headword.display': { $regex: escaped, $options: 'i' } },
        { 'proposedData.headword.normalized': { $regex: escaped, $options: 'i' } },
        { 'proposedData.headword.variants': { $regex: escaped, $options: 'i' } },
        { 'proposedData.phonetic.jyutping': { $regex: escaped, $options: 'i' } },
        { 'proposedData.senses.definition': { $regex: escaped, $options: 'i' } },
        { 'proposedData.senses.examples.text': { $regex: escaped, $options: 'i' } },
        { 'proposedData.dialect.name': { $regex: escaped, $options: 'i' } }
      ]
    }
    if (dialectName) {
      const dialectLabelToId = new Map(Object.entries(DIALECT_LABELS).map(([id, label]) => [label, id]))
      const resolvedDialect = DIALECT_IDS.includes(dialectName as any)
        ? dialectName
        : dialectLabelToId.get(dialectName)
      if (resolvedDialect) {
        entryFilter['dialect.name'] = resolvedDialect
        proposalFilter['proposedData.dialect.name'] = resolvedDialect
      }
    }
    if (themeIdL3) {
      entryFilter['theme.level3Id'] = themeIdL3
      proposalFilter['proposedData.theme.level3Id'] = themeIdL3
    }
    if (createdBy) entryFilter.createdBy = createdBy

    const revisionFilter: Record<string, any> = { status: 'pending' }
    const hasEntryFilter = Object.keys(entryFilter).length > 0
    const hasProposalFilter = Object.keys(proposalFilter).length > 0
    if (hasEntryFilter || hasProposalFilter) {
      const matchedEntryIds = new Set<string>()
      if (hasEntryFilter) {
        const matchedEntries = await Entry.find(entryFilter).select('id').lean()
        matchedEntries.forEach((e: any) => {
          if (e.id) matchedEntryIds.add(e.id)
        })
      }
      if (hasProposalFilter) {
        let proposalEntryIds: string[] = await EntryRevision.distinct('entryId', {
          status: 'pending',
          ...proposalFilter
        })
        proposalEntryIds = proposalEntryIds.filter(Boolean)
        if (createdBy && proposalEntryIds.length > 0) {
          const allowedEntries = await Entry.find({
            id: { $in: proposalEntryIds },
            createdBy
          }).select('id').lean()
          proposalEntryIds = allowedEntries.map((e: any) => e.id).filter(Boolean)
        }
        proposalEntryIds.forEach(id => matchedEntryIds.add(id))
      }
      if (matchedEntryIds.size === 0) {
        return { data: [], total: 0, page, perPage, totalPages: 0 }
      }
      revisionFilter.entryId = { $in: [...matchedEntryIds] }
    }

    const pendingEntryIds: string[] = await EntryRevision.distinct('entryId', revisionFilter)
    if (pendingEntryIds.length > 0) {
      const existingEntries = await Entry.find({ id: { $in: pendingEntryIds } }).select('id').lean()
      const existingIds = new Set(existingEntries.map((e: any) => e.id).filter(Boolean))
      const missingEntryIds = pendingEntryIds.filter(id => id && !existingIds.has(id))
      if (missingEntryIds.length > 0) {
        revisionFilter.entryId = {
          ...(revisionFilter.entryId || {}),
          $nin: missingEntryIds
        }
      }
    }

    const [revisions, total] = await Promise.all([
      EntryRevision.find(revisionFilter)
        .sort({ submittedAt: 1 })
        .skip((page - 1) * perPage)
        .limit(perPage)
        .lean(),
      EntryRevision.countDocuments(revisionFilter)
    ])

    const entryIds = [...new Set(revisions.map((r: any) => r.entryId))]
    const entries = await Entry.find({ id: { $in: entryIds } }).lean()
    const entryMap = new Map(entries.map((e: any) => [e.id, e]))

    const submitterIds = [...new Set(revisions.map((r: any) => r.submittedBy).filter(Boolean))]
    const creatorIds = [...new Set(entries.map((e: any) => e.createdBy).filter(Boolean))]
    const objectIds = [...new Set([...submitterIds, ...creatorIds])].filter(id => /^[a-f\d]{24}$/i.test(id))
    const users = objectIds.length > 0
      ? await User.find({ _id: { $in: objectIds } }).select('username displayName').lean()
      : []
    const userMap = new Map(users.map((u: any) => [u._id.toString(), u]))

    const data = revisions
      .map((revision: any) => {
        const entry: any = entryMap.get(revision.entryId)
        if (!entry) return null
        const submitter: any = userMap.get(revision.submittedBy)
        const creator: any = userMap.get(entry.createdBy)
        return {
          id: revision._id.toString(),
          entryId: revision.entryId,
          baseVersion: revision.baseVersion,
          proposedData: revision.proposedData,
          changedFields: revision.changedFields,
          note: revision.note,
          submittedBy: revision.submittedBy,
          submittedByName: submitter?.displayName || submitter?.username || revision.submittedBy,
          submittedAt: revision.submittedAt?.toISOString?.() ?? revision.submittedAt,
          updatedAt: revision.updatedAt?.toISOString?.() ?? revision.updatedAt,
          stale: entry.status !== 'approved' || entryVersion(entry) !== revision.baseVersion,
          entry: {
            id: entry.id || entry._id?.toString?.(),
            sourceBook: entry.sourceBook,
            lexemeId: entry.lexemeId,
            morphemeRefs: entry.morphemeRefs,
            dialect: entry.dialect,
            headword: entry.headword,
            phonetic: entry.phonetic,
            entryType: entry.entryType,
            senses: entry.senses,
            refs: entry.refs,
            theme: entry.theme,
            meta: entry.meta,
            status: entry.status,
            createdBy: creator?.displayName || creator?.username || entry.createdBy,
            updatedBy: entry.updatedBy,
            reviewedBy: entry.reviewedBy,
            reviewedAt: entry.reviewedAt?.toISOString?.() ?? entry.reviewedAt,
            version: entryVersion(entry),
            createdAt: entry.createdAt?.toISOString?.() ?? entry.createdAt,
            updatedAt: entry.updatedAt?.toISOString?.() ?? entry.updatedAt
          }
        }
      })
      .filter(Boolean)

    return {
      data,
      total,
      page,
      perPage,
      totalPages: Math.ceil(total / perPage)
    }
  } catch (error: any) {
    console.error('Get revision reviews error:', error)
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, message: '獲取修訂審核列表失敗' })
  }
})
