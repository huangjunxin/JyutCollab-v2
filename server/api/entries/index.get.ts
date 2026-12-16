import { z } from 'zod'
import { getActiveAuthUserById } from '../../utils/auth'
import { EntryRevision } from '../../utils/EntryRevision'

const ALL_MAX_LIMIT = 5000

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const QuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(20),
  all: z.coerce.boolean().optional(),
  query: z.string().optional(),
  dialectName: z.string().optional(), // 新字段
  region: z.string().optional(), // 兼容舊字段
  status: z.enum(['draft', 'pending_review', 'approved', 'rejected']).optional(),
  entryType: z.enum(['character', 'word', 'phrase']).optional(),
  themeLevel1: z.string().optional(),
  themeLevel2: z.string().optional(),
  themeLevel3: z.string().optional(),
  themeIdL1: z.coerce.number().int().optional(),
  themeIdL2: z.coerce.number().int().optional(),
  themeIdL3: z.coerce.number().int().optional(),
  createdBy: z.string().optional(),
  contributorId: z.string().optional(), // 兼容舊字段
  register: z.enum(['口語', '書面', '粗俗', '文雅', '中性']).optional(),
  sortBy: z.enum(['createdAt', 'updatedAt', 'viewCount', 'likeCount', 'headword']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
  groupBy: z.enum(['headword', 'lexeme']).optional(), // 聚合視圖：按詞形/按詞語(lexeme)分組
  includeFaanjyut: z.coerce.boolean().optional() // 2026-08-06：缺省/false 時排除泛粵字表詞條（§9）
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

    // Build filter
    const filter: Record<string, any> = {}

    const trimmedSearchQuery = searchQuery?.trim()
    if (trimmedSearchQuery) {
      const escapedSearchQuery = escapeRegex(trimmedSearchQuery)
      filter.$or = [
        { id: { $regex: escapedSearchQuery, $options: 'i' } },
        { lexemeId: { $regex: escapedSearchQuery, $options: 'i' } },
        { sourceBook: { $regex: escapedSearchQuery, $options: 'i' } },
        { entryType: { $regex: escapedSearchQuery, $options: 'i' } },
        { status: { $regex: escapedSearchQuery, $options: 'i' } },
        { 'dialect.name': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'dialect.regionCode': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'headword.display': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'headword.normalized': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'headword.variants': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'phonetic.original': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'phonetic.jyutping': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'phonetic.toneSandhi': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.definition': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.label': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.examples.text': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.examples.jyutping': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.examples.translation': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.examples.explanation': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.examples.scenario': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.examples.source': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.images': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.subSenses.label': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.subSenses.definition': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.subSenses.examples.text': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.subSenses.examples.jyutping': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.subSenses.examples.translation': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.subSenses.examples.explanation': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.subSenses.examples.scenario': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'senses.subSenses.examples.source': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'refs.type': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'refs.target': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'refs.url': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'theme.level1': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'theme.level2': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'theme.level3': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'meta.category': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'meta.pos': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'meta.etymology': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'meta.register': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'meta.region': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'meta.usage': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'meta.notes': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'morphemeRefs.targetEntryId': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'morphemeRefs.char': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'morphemeRefs.jyutping': { $regex: escapedSearchQuery, $options: 'i' } },
        { 'morphemeRefs.note': { $regex: escapedSearchQuery, $options: 'i' } },
        { createdBy: { $regex: escapedSearchQuery, $options: 'i' } },
        { updatedBy: { $regex: escapedSearchQuery, $options: 'i' } },
        { reviewedBy: { $regex: escapedSearchQuery, $options: 'i' } }
      ]

      const numericSearchQuery = Number(trimmedSearchQuery)
      if (Number.isFinite(numericSearchQuery)) {
        filter.$or.push(
          { 'theme.level1Id': numericSearchQuery },
          { 'theme.level2Id': numericSearchQuery },
          { 'theme.level3Id': numericSearchQuery },
          { viewCount: numericSearchQuery },
          { likeCount: numericSearchQuery },
          { 'morphemeRefs.position': numericSearchQuery }
        )
      }
    }

    // 方言篩選（兼容新舊字段）
    const dialect = dialectName || region
    if (dialect) filter['dialect.name'] = dialect

    if (status) filter.status = status
    if (entryType) filter.entryType = entryType

    // 主題篩選
    if (themeLevel1) filter['theme.level1'] = themeLevel1
    if (themeLevel2) filter['theme.level2'] = themeLevel2
    if (themeLevel3) filter['theme.level3'] = themeLevel3
    if (themeIdL1) filter['theme.level1Id'] = themeIdL1
    if (themeIdL2) filter['theme.level2Id'] = themeIdL2
    if (themeIdL3) filter['theme.level3Id'] = themeIdL3

    // 創建者篩選（兼容新舊字段）
    const creator = createdBy || contributorId
    if (creator) filter.createdBy = creator

    // 語域篩選
    if (register) filter['meta.register'] = register

    // 泛粵字表詞條默認排除（§9：8 萬條導入詞條會淹沒平台原生列表；勾選「顯示泛粵字表詞條」才包含）
    if (!includeFaanjyut) filter.sourceBook = { $ne: 'faanjyut' }

    const isReviewerOrAdmin = viewer?.role === 'admin' || viewer?.role === 'reviewer'
    const visibilityFilter: Record<string, any> = isReviewerOrAdmin
      ? {}
      : viewer
        ? { $or: [{ status: 'approved' }, { createdBy: viewer.id }] }
        : { status: 'approved' }

    const finalFilter = Object.keys(visibilityFilter).length > 0
      ? { $and: [visibilityFilter, filter] }
      : filter

    // Build sort
    const sort: Record<string, 1 | -1> = {}
    if (sortBy === 'headword') {
      sort['headword.display'] = sortOrder === 'asc' ? 1 : -1
    } else {
      sort[sortBy] = sortOrder === 'asc' ? 1 : -1
    }

    const skip = fetchAll ? 0 : (page - 1) * perPage
    const effectiveLimit = fetchAll ? ALL_MAX_LIMIT : perPage

    const transformEntry = (entry: any) => ({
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
      // 舊字段：用 display + 第一個異形詞作簡單兼容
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
      createdBy: entry.createdBy,
      contributorId: entry.createdBy,
      updatedBy: entry.updatedBy,
      reviewedBy: entry.reviewedBy,
      reviewedAt: entry.reviewedAt?.toISOString?.(),
      reviewNotes: entry.reviewNotes,
      viewCount: entry.viewCount ?? 0,
      likeCount: entry.likeCount ?? 0,
      createdAt: entry.createdAt?.toISOString?.() ?? entry.createdAt,
      updatedAt: entry.updatedAt?.toISOString?.() ?? entry.updatedAt,
      version: entry.__v ?? 0
    })

    const attachPendingRevisions = async (entries: any[]) => {
      if (entries.length === 0) return entries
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
        const canSeeRevision = !!viewer && (viewer.id === entry.createdBy || isReviewerOrAdmin)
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

    if (groupBy === 'headword') {
      const sortStage = Object.keys(sort).length ? { $sort: sort } : { $sort: { 'headword.display': 1 } }
      const groupKey = { $ifNull: ['$headword.normalized', '$headword.display'] }
      const facetResult = await Entry.aggregate([
        { $match: finalFilter },
        sortStage,
        {
          $facet: {
            totalGroups: [
              { $group: { _id: groupKey } },
              { $count: 'count' }
            ],
            groups: [
              { $group: { _id: groupKey, headwordDisplay: { $first: '$headword.display' }, entries: { $push: '$$ROOT' } } },
              { $sort: { _id: sortOrder === 'asc' ? 1 : -1 } },
              { $skip: skip },
              { $limit: effectiveLimit }
            ]
          }
        }
      ])
      const total = facetResult[0]?.totalGroups?.[0]?.count ?? 0
      const groups = (facetResult[0]?.groups ?? []).map((g: any) => ({
        headwordNormalized: g._id,
        headwordDisplay: g.headwordDisplay ?? g._id,
        entries: (g.entries ?? []).map((e: any) => transformEntry(e))
      }))
      await attachPendingRevisions(groups.flatMap((g: any) => g.entries))
      return {
        data: groups,
        total,
        page: fetchAll ? 1 : page,
        perPage: fetchAll ? groups.length : perPage,
        totalPages: fetchAll ? 1 : Math.ceil(total / perPage),
        grouped: true
      }
    }

    if (groupBy === 'lexeme') {
      const sortStage = Object.keys(sort).length ? { $sort: sort } : { $sort: { createdAt: -1 } }
      // 注意：lexemeId 可能為空；為避免把所有未關聯詞條誤聚合為一組，缺省時以 _id 做唯一鍵
      const groupKey = {
        $ifNull: [
          '$lexemeId',
          { $concat: ['__unassigned__:', { $toString: '$_id' }] }
        ]
      }
      const facetResult = await Entry.aggregate([
        { $match: finalFilter },
        sortStage,
        {
          $facet: {
            totalGroups: [
              { $group: { _id: groupKey } },
              { $count: 'count' }
            ],
            groups: [
              {
                $group: {
                  _id: groupKey,
                  headwordDisplay: { $first: '$headword.display' },
                  entries: { $push: '$$ROOT' }
                }
              },
              { $sort: { _id: sortOrder === 'asc' ? 1 : -1 } },
              { $skip: skip },
              { $limit: effectiveLimit }
            ]
          }
        }
      ])
      const total = facetResult[0]?.totalGroups?.[0]?.count ?? 0
      const groups = (facetResult[0]?.groups ?? []).map((g: any) => ({
        // 前端聚合行已使用 headwordDisplay/headwordNormalized，這裏復用字段名以減少改動
        headwordNormalized: g._id,
        headwordDisplay: g.headwordDisplay ?? '—',
        entries: (g.entries ?? []).map((e: any) => transformEntry(e))
      }))
      await attachPendingRevisions(groups.flatMap((g: any) => g.entries))
      return {
        data: groups,
        total,
        page: fetchAll ? 1 : page,
        perPage: fetchAll ? groups.length : perPage,
        totalPages: fetchAll ? 1 : Math.ceil(total / perPage),
        grouped: true
      }
    }

    const [entries, total] = await Promise.all([
      Entry.find(finalFilter).sort(sort).skip(skip).limit(effectiveLimit).lean(),
      Entry.countDocuments(finalFilter)
    ])
    const data = await attachPendingRevisions(entries.map((entry: any) => transformEntry(entry)))

    return {
      data,
      total,
      page: fetchAll ? 1 : page,
      perPage: fetchAll ? data.length : perPage,
      totalPages: fetchAll ? 1 : Math.ceil(total / perPage),
      all: fetchAll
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
