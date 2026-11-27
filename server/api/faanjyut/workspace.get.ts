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
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const MAX_SEARCH_LEXEMES = 20000

const Query = z.object({
  q: z.string().trim().max(100).optional(),
  scope: z
    .enum(['all', 'definition', 'headword', 'phonetic', 'key'])
    .default('all'),
  columns: z.string().optional(),
  cellFilter: z.enum(['null', 'normal', 'absent', 'cleared']).optional(),
  match: z.enum(['any', 'all']).default('any'),
  trash: z.union([z.literal('true'), z.literal('false')]).optional(),
  view: z.enum(['workspace', 'rows', 'status']).default('workspace'),
})

async function boundedDistinct(
  model: { aggregate: (pipeline: any[]) => Promise<Array<{ _id: unknown }>> },
  match: Record<string, unknown>,
  field: string,
): Promise<string[]> {
  const rows = await model.aggregate([
    { $match: match },
    { $group: { _id: `$${field}` } },
    { $limit: MAX_SEARCH_LEXEMES },
  ])
  return rows
    .map((r) => r._id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0)
}

export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user) throw createError({ statusCode: 401, message: '請先登錄' })
  const query = parseFaanjyutInput(Query, getQuery(event))
  const writeEnabled = useRuntimeConfig(event).faanjyutWriteEnabled === true
  if (query.view === 'status') return { success: true, data: { writeEnabled } }

  await connectDB()
  const includeWorkspace = query.view === 'workspace'
  const needsPreferences = includeWorkspace || (!!query.cellFilter && query.columns === undefined)
  const needsColumns = includeWorkspace || !!query.cellFilter ||
    (!!query.q && (query.scope === 'headword' || query.scope === 'phonetic'))
  const [docs, profile] = await Promise.all([
    needsColumns
      ? FaanJyutColumn.find({ sourceBook: FAANJYUT_SOURCE_BOOK, status: 'active' })
          .sort({ 'order.originalOrder': 1 })
          .lean()
      : [],
    needsPreferences
      ? User.findById(user.id).select('faanjyutWorkspacePreferences faanjyutMatrixColumns').lean()
      : null,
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
        boundedDistinct(
          Lexeme,
          {
            'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
            $or: fields[query.scope]!.map((field) => ({
              [field]: { $regex: regex },
            })),
          },
          'id',
        ),
        query.scope === 'headword' || query.scope === 'phonetic'
          ? boundedDistinct(
              Entry,
              {
                sourceBook: FAANJYUT_SOURCE_BOOK,
                [query.scope === 'headword'
                  ? 'headword.display'
                  : 'phonetic.original']: { $regex: regex },
              },
              'lexemeId',
            )
          : [],
        query.scope === 'headword' || query.scope === 'phonetic'
          ? boundedDistinct(
              FaanJyutCellState,
              {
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
                'status.flags.restoredNull': { $ne: true },
                'status.flags.explicitlyAbsent': { $ne: true },
                'status.flags.explicitlyCleared': { $ne: true },
              },
              'lexemeId',
            )
          : [],
      ])
      matches = [...new Set([...lexemes, ...entries, ...matchingCells])]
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
    if (!selectedIds.length) {
      rows = []
    } else {
      const candidateIds = rows.map((row) => row.id)
      const domesticColumns = selectedColumns.filter(
        (c) => c.sourceRole === 'domestic' && c.dialectId,
      )
      const columnIdByDialect = new Map<string, string>(
        domesticColumns.map((c) => [c.dialectId as string, c.id as string]),
      )
      const domesticDialectIds = [...columnIdByDialect.keys()]

      const [cellStates, domesticEntries] = await Promise.all([
        FaanJyutCellState.aggregate([
          {
            $match: {
              lexemeId: { $in: candidateIds },
              columnId: { $in: selectedIds },
            },
          },
          {
            $project: {
              _id: 0,
              lexemeId: 1,
              columnId: 1,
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
        ]),
        domesticDialectIds.length
          ? Entry.aggregate([
              {
                $match: {
                  sourceBook: FAANJYUT_SOURCE_BOOK,
                  lexemeId: { $in: candidateIds },
                  'dialect.name': { $in: domesticDialectIds },
                  'phonetic.original': { $exists: true, $ne: '' },
                },
              },
              {
                $project: {
                  _id: 0,
                  lexemeId: 1,
                  dialectName: '$dialect.name',
                },
              },
            ])
          : Promise.resolve([]),
      ])

      // 合併 CellState 與無 CellState 的導入域內 Entry 狀態，與 pivotMatrix 保持一致
      const stateByLexeme = new Map<string, Map<string, string>>()
      for (const cell of cellStates) {
        let colMap = stateByLexeme.get(cell.lexemeId)
        if (!colMap) {
          colMap = new Map()
          stateByLexeme.set(cell.lexemeId, colMap)
        }
        colMap.set(cell.columnId, cell.state)
      }
      for (const entry of domesticEntries) {
        const colId = columnIdByDialect.get(entry.dialectName)
        if (!colId) continue
        let colMap = stateByLexeme.get(entry.lexemeId)
        if (!colMap) {
          colMap = new Map()
          stateByLexeme.set(entry.lexemeId, colMap)
        }
        const existingState = colMap.get(colId)
        if (!existingState || existingState === 'null') {
          colMap.set(colId, 'normal')
        }
      }

      rows = rows.filter((row) => {
        const colMap = stateByLexeme.get(row.id)
        let matchCount = 0
        if (query.cellFilter === 'null') {
          let nonNull = 0
          if (colMap) {
            for (const state of colMap.values()) {
              if (state !== 'null') nonNull += 1
            }
          }
          matchCount = selectedIds.length - nonNull
        } else if (colMap) {
          for (const state of colMap.values()) {
            if (state === query.cellFilter) matchCount += 1
          }
        }
        return query.match === 'all'
          ? matchCount === selectedIds.length
          : matchCount > 0
      })
    }
  }

  return {
    success: true,
    data: {
      ...(includeWorkspace ? { columns, preferences: prefs } : {}),
      orderedIds: rows.map((row) => row.id),
      total: rows.length,
      writeEnabled,
    },
  }
})
