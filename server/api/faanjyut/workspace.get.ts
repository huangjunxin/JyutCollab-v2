import { z } from 'zod'
import { Lexeme } from '../../utils/Lexeme'
import { Entry } from '../../utils/Entry'
import { User } from '../../utils/User'
import { FaanJyutColumn } from '../../utils/FaanJyutColumn'
import { FaanJyutCellState } from '../../utils/FaanJyutCellState'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import { workspaceColumns } from '../../utils/faanjyut/workspace'
import { searchLexemeIds } from './matrix.get'
import { buildSearchRegex } from '../../utils/faanjyut/search'

const Query = z.object({
  q: z.string().trim().max(100).optional(),
  scope: z
    .enum(['all', 'definition', 'headword', 'phonetic', 'key'])
    .default('all'),
  columns: z.string().optional(),
  cellFilter: z.enum(['null', 'normal', 'absent', 'cleared']).optional(),
  match: z.enum(['any', 'all']).default('any'),
  trash: z.union([z.literal('true'), z.literal('false')]).optional(),
})
export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user) throw createError({ statusCode: 401, message: '請先登錄' })
  const query = Query.parse(getQuery(event))
  await connectDB()
  const [docs, profile] = await Promise.all([
    FaanJyutColumn.find({ sourceBook: FAANJYUT_SOURCE_BOOK, status: 'active' })
      .sort({ 'order.originalOrder': 1 })
      .lean(),
    User.findById(user.id).lean(),
  ])
  const columns = workspaceColumns(docs, user)
  const leading = ['CZ', 'K', 'A', 'I'].flatMap((letter) =>
    columns.filter((c) => c.sourceColumnLetter === letter).map((c) => c.id),
  )
  const defaultIds = [
    ...leading,
    ...columns
      .filter(
        (c) =>
          c.sourceRole === 'domestic' &&
          (c.canEdit || ['guangzhou', 'hongkong'].includes(c.dialectId ?? '')),
      )
      .map((c) => c.id),
  ]
  const prefs = (profile as any)?.faanjyutWorkspacePreferences ?? {
    matrixColumns: (profile as any)?.faanjyutMatrixColumns ?? [],
    widths: {},
    presets: [],
    frozenColumnIds: [],
    currentPresetId: null,
  }
  if (
    !(profile as any)?.faanjyutWorkspacePreferences &&
    !prefs.matrixColumns.length
  ) {
    prefs.matrixColumns = defaultIds
    prefs.frozenColumnIds = ['CZ', 'K', 'A'].flatMap((letter) =>
      columns.filter((c) => c.sourceColumnLetter === letter).map((c) => c.id),
    )
  }
  const selected =
    query.columns !== undefined
      ? query.columns.split(',').filter(Boolean)
      : prefs.matrixColumns
  const selectedColumns = docs.filter((c) => selected.includes(c.id)) as any[]
  let matches: string[] | null = null
  if (query.q) {
    if (query.scope === 'all') matches = await searchLexemeIds(query.q)
    else {
      const regex = buildSearchRegex(query.q)
      const fields: Record<string, string[]> = {
        definition: ['meta.definitionRaw'],
        key: ['id', 'meta.sourceKey'],
        headword: [
          'meta.headword',
          'meta.representativeChar.raw',
          'meta.representativeChar.display',
          'meta.readingHeadword',
        ],
        phonetic: [
          'meta.compositePronunciation.raw',
          'meta.compositePronunciation.display',
        ],
      }
      const [lexemes, entries, matchingCells] = await Promise.all([
        Lexeme.distinct('id', {
          'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
          $or: fields[query.scope]!.map((field) => ({
            [field]: { $regex: regex },
          })),
        }),
        query.scope === 'headword' || query.scope === 'phonetic'
          ? Entry.distinct('lexemeId', {
              sourceBook: FAANJYUT_SOURCE_BOOK,
              [query.scope === 'headword'
                ? 'headword.display'
                : 'phonetic.original']: { $regex: regex },
            })
          : [],
        query.scope === 'headword' || query.scope === 'phonetic'
          ? FaanJyutCellState.distinct('lexemeId', {
              columnId: {
                $in: docs
                  .filter((column) =>
                    query.scope === 'headword'
                      ? ['J', 'K', 'DQ'].includes(
                          column.sourceColumnLetter ?? '',
                        )
                      : ['domestic', 'external'].includes(column.sourceRole) ||
                        column.sourceColumnLetter === 'A',
                  )
                  .map((column) => column.id),
              },
              raw: { $regex: regex },
              'status.flags.explicitlyAbsent': { $ne: true },
              'status.flags.explicitlyCleared': { $ne: true },
            })
          : [],
      ])
      matches = [...new Set([...lexemes, ...entries, ...matchingCells])].filter(
        (id): id is string => typeof id === 'string',
      )
    }
  }
  const conditions: any[] = []
  if (matches) conditions.push({ id: { $in: matches } })
  const filter: any = {
    'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
    'status.publicationStatus':
      query.trash === 'true' ? 'archived' : { $ne: 'archived' },
  }
  if (conditions.length) filter.$and = conditions
  let rows = await Lexeme.find(filter)
    .select('id')
    .sort({ 'meta.matrixOrder': 1, id: 1 })
    .lean()
  if (query.cellFilter) {
    const selectedIds = selectedColumns.map((column) => column.id)
    const groups = selectedIds.length
      ? await FaanJyutCellState.aggregate([
          { $match: { columnId: { $in: selectedIds } } },
          {
            $project: {
              lexemeId: 1,
              state: {
                $switch: {
                  branches: [
                    {
                      case: { $eq: ['$status.flags.restoredNull', true] },
                      then: 'null',
                    },
                    {
                      case: { $eq: ['$status.flags.explicitlyAbsent', true] },
                      then: 'absent',
                    },
                    {
                      case: { $eq: ['$status.flags.explicitlyCleared', true] },
                      then: 'cleared',
                    },
                    {
                      case: {
                        $or: [
                          {
                            $gt: [{ $strLenCP: { $ifNull: ['$raw', ''] } }, 0],
                          },
                          { $eq: ['$status.flags.hasOldNote', true] },
                        ],
                      },
                      then: 'normal',
                    },
                  ],
                  default: 'null',
                },
              },
            },
          },
          {
            $group: {
              _id: { lexemeId: '$lexemeId', state: '$state' },
              count: { $sum: 1 },
            },
          },
        ])
      : []
    const counts = new Map<string, Record<string, number>>()
    for (const group of groups) {
      const current = counts.get(group._id.lexemeId) ?? {}
      current[group._id.state] = group.count
      counts.set(group._id.lexemeId, current)
    }
    rows = rows.filter((row) => {
      if (!selectedIds.length) return false
      const count = counts.get(row.id) ?? {}
      const matches =
        query.cellFilter === 'null'
          ? selectedIds.length -
            (count.normal ?? 0) -
            (count.absent ?? 0) -
            (count.cleared ?? 0)
          : (count[query.cellFilter!] ?? 0)
      return query.match === 'all'
        ? matches === selectedIds.length
        : matches > 0
    })
  }
  return {
    success: true,
    data: {
      columns,
      orderedIds: rows.map((row) => row.id),
      total: rows.length,
      writeEnabled: useRuntimeConfig(event).faanjyutWriteEnabled === true,
      preferences: prefs,
    },
  }
})
