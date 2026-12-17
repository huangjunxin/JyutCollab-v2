import { EntryRevision } from '../../utils/EntryRevision'
import { z } from 'zod'
import type { Types } from 'mongoose'
import { loadEntryCreators } from '../../utils/entry-creators'
import { getActiveAuthUserById, getReviewableDialects } from '../../utils/auth'
import { optionalBooleanQuery } from '../../utils/validation'

const ALL_MAX_LIMIT = 2000
const PAGE_MAX_LIMIT = 100
const MAX_ENTRIES_PER_GROUP = 100

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const QuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(ALL_MAX_LIMIT).optional(),
  all: optionalBooleanQuery,
  query: z.string().max(100, '搜尋關鍵字過長').optional(),
  dialectName: z.string().max(50).optional(),
  region: z.string().max(50).optional(),
  status: z.enum(['draft', 'pending_review', 'approved', 'rejected']).optional(),
  entryType: z.enum(['character', 'word', 'phrase']).optional(),
  themeLevel1: z.string().max(100).optional(),
  themeLevel2: z.string().max(100).optional(),
  themeLevel3: z.string().max(100).optional(),
  themeIdL1: z.coerce.number().int().optional(),
  themeIdL2: z.coerce.number().int().optional(),
  themeIdL3: z.coerce.number().int().optional(),
  createdBy: z.string().max(64).optional(),
  contributorId: z.string().max(64).optional(),
  register: z.enum(['口語', '書面', '粗俗', '文雅', '中性']).optional(),
  sortBy: z.enum(['createdAt', 'updatedAt', 'viewCount', 'likeCount', 'headword']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
  groupBy: z.enum(['headword', 'lexeme']).optional(),
  includeFaanjyut: optionalBooleanQuery
})

export default defineEventHandler(async (event) => {
  try {
    await connectDB()

    const session = await getUserSession(event)
    const viewer = session?.user?.id ? await getActiveAuthUserById(session.user.id) : null

    const query = getQuery(event)
    const validated = QuerySchema.safeParse(query)

    if (!validated.success) {
      const issues = validated.error?.issues ?? []
      console.error('[Entries API] Validation error:', issues)
      throw createError({
        statusCode: 400,
        message: issues[0]?.message || '查詢參數無效'
      })
    }

    const {
      page,
      perPage,
      all: fetchAll,
      query: searchQuery,
      dialectName,
      region,
      status,
      entryType,
      themeLevel1,
      themeLevel2,
      themeLevel3,
      themeIdL1,
      themeIdL2,
      themeIdL3,
      createdBy,
      contributorId,
      register,
      sortBy,
      sortOrder,
      groupBy,
      includeFaanjyut
    } = validated.data

    const filter: Record<string, any> = {}

    const trimmedSearchQuery = searchQuery?.trim()
    if (trimmedSearchQuery) {
      const escapedSearchQuery = escapeRegex(trimmedSearchQuery)
      filter.$or = [
        { id: { $regex: escapedSearchQuery, $options: 'i' } },
        { lexemeId: { $regex: escapedSearchQuery, $options: 'i' } },
        { 'dialect.name': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'headword.display': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'headword.normalized': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'headword.variants': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'phonetic.original': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'phonetic.jyutping': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.definition': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.examples.text': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.subSenses.definition': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'theme.level1': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'theme.level2': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'theme.level3': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'meta.usage': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'meta.notes': { $regex: escapedSearchQuery, $options: 'i' } }
      ]

      const numericSearchQuery = Number(trimmedSearchQuery)
      if (Number.isFinite(numericSearchQuery)) {
        filter.$or.push(
          { 'theme.level1Id': numericSearchQuery },
          { 'theme.level2Id': numericSearchQuery },
          { 'theme.level3Id': numericSearchQuery }
        )
      }
    }

    const dialect = dialectName || region
    if (dialect) filter['dialect.name'] = dialect

    if (status) filter.status = status
    if (entryType) filter.entryType = entryType

    if (themeLevel1) filter['theme.level1'] = themeLevel1
    if (themeLevel2) filter['theme.level2'] = themeLevel2
    if (themeLevel3) filter['theme.level3'] = themeLevel3
    if (themeIdL1) filter['theme.level1Id'] = themeIdL1
    if (themeIdL2) filter['theme.level2Id'] = themeIdL2
    if (themeIdL3) filter['theme.level3Id'] = themeIdL3

    const creator = createdBy || contributorId
    if (creator && viewer) filter.createdBy = creator

    if (register) filter['meta.register'] = register

    // 泛粵字表詞條默認排除
    if (!includeFaanjyut) filter.sourceBook = { $ne: 'faanjyut' }

    const reviewScope = viewer ? getReviewableDialects(viewer) : []
    const isGlobalReviewerOrAdmin = reviewScope === 'all'
    const visibilityFilter: Record<string, any> = isGlobalReviewerOrAdmin
      ? {}
      : viewer
        ? (Array.isArray(reviewScope) && reviewScope.length > 0
            ? { $or: [{ status: 'approved' }, { createdBy: viewer.id }, { 'dialect.name': { $in: reviewScope } }] }
            : { $or: [{ status: 'approved' }, { createdBy: viewer.id }] })
        : { status: 'approved' }

    const finalFilter = Object.keys(visibilityFilter).length > 0
      ? { $and: [visibilityFilter, filter] }
      : filter

    const sort: Record<string, 1 | -1> = {}
    if (sortBy === 'headword') {
      sort['headword.display'] = sortOrder === 'asc' ? 1 : -1
    } else {
      sort[sortBy] = sortOrder === 'asc' ? 1 : -1
    }
    sort._id = sortOrder === 'asc' ? 1 : -1

    const effectiveFetchAll = Boolean(fetchAll && viewer)
    if (!effectiveFetchAll && perPage !== undefined && perPage > PAGE_MAX_LIMIT) {
      throw createError({ statusCode: 400, message: '每頁不能超過 100 條詞條' })
    }
    const effectiveLimit = groupBy
      ? Math.min(perPage ?? 20, PAGE_MAX_LIMIT)
      : perPage ?? (effectiveFetchAll ? ALL_MAX_LIMIT : 20)
    const skip = (page - 1) * effectiveLimit

    const creators = new Map<string, string>()
    const attachPendingRevisions = async (entries: any[]) => {
      if (!viewer || entries.length === 0) return entries
      const ids = [...new Set(entries.map(e => e.id).filter(Boolean))]
      if (ids.length === 0) return entries
      const pendingRevisions = await EntryRevision.find({
        entryId: { $in: ids },
        status: 'pending'
      })
        .select('entryId submittedBy submittedAt changedFields updatedAt')
        .lean()
      const revisionMap = new Map(pendingRevisions.map((r: any) => [r.entryId, r]))
      for (const entry of entries) {
        const revision: any = revisionMap.get(entry.id)
        const canSeeRevision = viewer.id === entry.createdBy || isGlobalReviewerOrAdmin
          || (Array.isArray(reviewScope) && reviewScope.includes(entry.dialect?.name))
        entry.pendingRevision = revision && canSeeRevision ? {
          id: revision._id.toString(),
          submittedBy: revision.submittedBy,
          submittedAt: revision.submittedAt?.toISOString?.() ?? revision.submittedAt,
          changedFields: revision.changedFields,
          updatedAt: revision.updatedAt?.toISOString?.() ?? revision.updatedAt
        } : null
      }
      return entries
    }

    const transformEntry = (entry: any) => {
      const canSeeInternal = isGlobalReviewerOrAdmin
        || (viewer != null && entry.createdBy === viewer.id)
        || (Array.isArray(reviewScope) && Boolean(entry.dialect?.name) && reviewScope.includes(entry.dialect.name))

      return {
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
        text: entry.headword?.display,
        textNormalized: entry.headword?.variants?.[0] ?? entry.headword?.display,
        region: entry.dialect?.name,
        themeIdL1: entry.theme?.level1Id,
        themeIdL2: entry.theme?.level2Id,
        themeIdL3: entry.theme?.level3Id,
        definition: entry.senses?.[0]?.definition,
        usageNotes: entry.meta?.usage,
        examples: entry.senses?.[0]?.examples,
        phoneticNotation: entry.phonetic?.jyutping?.join?.('; '),
        notationSystem: 'jyutping' as const,
        status: entry.status,
        createdByDisplay: creators.get(entry.createdBy),
        ...(canSeeInternal
          ? {
              createdBy: entry.createdBy,
              contributorId: entry.createdBy,
              updatedBy: entry.updatedBy,
              reviewedBy: entry.reviewedBy,
              reviewedAt: entry.reviewedAt?.toISOString?.(),
              reviewNotes: entry.reviewNotes
            }
          : {}),
        viewCount: entry.viewCount ?? 0,
        likeCount: entry.likeCount ?? 0,
        createdAt: entry.createdAt?.toISOString?.() ?? entry.createdAt,
        updatedAt: entry.updatedAt?.toISOString?.() ?? entry.updatedAt,
        version: entry.__v ?? 0
      }
    }

    if (groupBy === 'headword' || groupBy === 'lexeme') {
      const groupKey = groupBy === 'headword'
        ? { $ifNull: ['$headword.normalized', '$headword.display'] }
        : {
            $ifNull: [
              '$lexemeId',
              { $concat: ['__unassigned__:', { $toString: '$_id' }] }
            ]
          }

      const grouped = [{ $match: finalFilter }, { $group: { _id: groupKey } }]
      const [counts, pageGroups] = await Promise.all([
        Entry.aggregate<{ count: number }>([...grouped, { $count: 'count' }]).allowDiskUse(true).option({ maxTimeMS: 5000 }),
        Entry.aggregate<{ _id: string | null }>([
          ...grouped,
          { $sort: { _id: sortOrder === 'asc' ? 1 : -1 } },
          { $skip: skip },
          { $limit: effectiveLimit }
        ]).allowDiskUse(true).option({ maxTimeMS: 5000 })
      ])

      const keys = pageGroups.map(group => group._id)
      const members = keys.length > 0 ? await Entry.aggregate<{ _id: string | null; entryIds: Types.ObjectId[] }>([
        { $match: { $and: [finalFilter, { $expr: { $in: [groupKey, { $literal: keys }] } }] } },
        {
          $group: {
            _id: groupKey,
            entryIds: { $topN: { n: MAX_ENTRIES_PER_GROUP, sortBy: sort, output: '$_id' } }
          }
        }
      ]).option({ maxTimeMS: 5000 }) : []
      const memberIds = new Map(members.map(group => [group._id, group.entryIds]))
      const pageEntryIds = members.flatMap(group => group.entryIds)
      const hydrated = pageEntryIds.length > 0
        ? await Entry.find({ $and: [finalFilter, { _id: { $in: pageEntryIds } }] }).maxTimeMS(5000).lean()
        : []
      for (const [id, display] of await loadEntryCreators(hydrated.map(doc => doc.createdBy))) creators.set(id, display)
      const byId = new Map(hydrated.map(doc => [doc._id.toString(), doc]))
      const groups = pageGroups.map(({ _id }) => {
        const entries = (memberIds.get(_id) ?? []).flatMap((id) => {
          const entry = byId.get(id.toString())
          return entry ? [transformEntry(entry)] : []
        })

        return {
          headwordNormalized: _id,
          headwordDisplay: entries[0]?.headword?.display ?? (groupBy === 'headword' ? _id : '—'),
          entries
        }
      })
      await attachPendingRevisions(groups.flatMap(group => group.entries))
      const total = counts[0]?.count ?? 0

      return {
        data: groups,
        total,
        page,
        perPage: effectiveLimit,
        totalPages: Math.ceil(total / effectiveLimit),
        grouped: true
      }
    }

    const [entries, total] = await Promise.all([
      Entry.find(finalFilter).sort(sort).skip(skip).limit(effectiveLimit).maxTimeMS(5000).lean(),
      Entry.countDocuments(finalFilter).maxTimeMS(5000)
    ])
    for (const [id, display] of await loadEntryCreators(entries.map(entry => entry.createdBy))) creators.set(id, display)
    const data = await attachPendingRevisions(entries.map(transformEntry))

    return {
      data,
      total,
      page,
      perPage: effectiveLimit,
      totalPages: Math.ceil(total / effectiveLimit),
      all: effectiveFetchAll
    }
  } catch (error: any) {
    console.error('Get entries error:', error.message || error)
    if (process.dev) console.error('Error stack:', error.stack)
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '獲取詞條列表失敗'
    })
  }
})
