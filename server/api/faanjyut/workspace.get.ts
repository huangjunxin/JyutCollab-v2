import { z } from 'zod'
import { RE2JS } from 're2js'
import { Lexeme } from '../../utils/Lexeme'
import { Entry } from '../../utils/Entry'
import { User } from '../../utils/User'
import { FaanJyutColumn } from '../../utils/FaanJyutColumn'
import { FaanJyutCellState } from '../../utils/FaanJyutCellState'
import { FaanJyutComment } from '../../utils/FaanJyutComment'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import { workspaceColumns } from '../../utils/faanjyut/workspace'
import { buildSearchRegex } from '../../utils/faanjyut/search'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'
import { boundedDistinctIds } from '../../utils/faanjyut/distinct-search'

const MAX_SEARCH_LEXEMES = 20000
const FILLED_COUNTS_TTL_MS = 60_000

let filledCountsCache: { expiresAt: number; counts: Map<string, number>; total: number } | null = null

const ColumnFilterRuleSchema = z.object({
  columnId: z.string().min(1).max(128),
  state: z.enum(['null', 'normal', 'absent', 'cleared']),
})

const Query = z.object({
  q: z.string().trim().max(100).optional(),
  scope: z
    .enum(['all', 'definition', 'headword', 'phonetic', 'literal', 'key'])
    .default('all'),
  regex: z.union([z.literal('true'), z.literal('false')]).optional(),
  columns: z.string().optional(),
  fill: z.string().optional(),
  left: z.string().optional(),
  right: z.string().optional(),
  compare: z.enum(['all', 'both', 'missing', 'absent', 'left', 'right']).default('all'),
  cellFilter: z.enum(['null', 'normal', 'absent', 'cleared']).optional(),
  match: z.enum(['any', 'all']).default('any'),
  columnFilters: z.string().max(4000).optional(),
  columnFilterLogic: z.enum(['and', 'or']).default('and'),
  theme: z.string().trim().max(120).optional(),
  rowMark: z.string().trim().max(40).optional(),
  hasComments: z.union([z.literal('true'), z.literal('false')]).optional(),
  source: z.enum(['platform', 'import']).optional(),
  sortBy: z
    .enum(['matrixOrder', 'composite', 'headword', 'updatedAt', 'completeness'])
    .default('matrixOrder'),
  sortDir: z.enum(['asc', 'desc']).default('asc'),
  trash: z.union([z.literal('true'), z.literal('false')]).optional(),
  view: z.enum(['workspace', 'rows', 'status', 'columns']).default('workspace'),
})

function compileSafeRegex(pattern: string, isRegex: boolean): RegExp {
  if (!isRegex) return buildSearchRegex(pattern)
  try {
    RE2JS.compile(pattern, RE2JS.CASE_INSENSITIVE)
    return new RegExp(pattern, 'i')
  } catch {
    throw createError({ statusCode: 400, message: '正則表達式格式無效' })
  }
}

const boundedDistinct = (model: Parameters<typeof boundedDistinctIds>[0], match: Record<string, unknown>, field: string) =>
  boundedDistinctIds(model, match, field, MAX_SEARCH_LEXEMES)

async function searchIdsWithRegex(regex: RegExp): Promise<string[]> {
  const [lexemeIds, entryLexemeIds, cellLexemeIds] = await Promise.all([
    boundedDistinct(
      Lexeme,
      {
        'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
        'status.publicationStatus': { $ne: 'archived' },
        $or: [
          { id: { $regex: regex } },
          { 'meta.sourceKey': { $regex: regex } },
          { 'meta.compositePronunciation.display': { $regex: regex } },
          { 'meta.compositePronunciation.raw': { $regex: regex } },
          { 'meta.representativeChar.display': { $regex: regex } },
          { 'meta.representativeChar.raw': { $regex: regex } },
          { 'meta.commonCharCandidates': { $regex: regex } },
          { 'meta.definitionRaw': { $regex: regex } },
        ],
      },
      'id',
    ),
    boundedDistinct(
      Entry,
      {
        sourceBook: FAANJYUT_SOURCE_BOOK,
        $or: [
          { 'headword.display': { $regex: regex } },
          { 'phonetic.original': { $regex: regex } },
        ],
      },
      'lexemeId',
    ),
    boundedDistinct(
      FaanJyutCellState,
      {
        raw: { $regex: regex },
        'status.flags.restoredNull': { $ne: true },
        'status.flags.explicitlyAbsent': { $ne: true },
        'status.flags.explicitlyCleared': { $ne: true },
      },
      'lexemeId',
    ),
  ])
  return [...new Set([...lexemeIds, ...entryLexemeIds, ...cellLexemeIds])]
}

async function computeFilledCounts(docs: any[]) {
  if (filledCountsCache && filledCountsCache.expiresAt > Date.now()) return filledCountsCache
  const lexemeIds = await Lexeme.distinct('id', {
    'meta.sourceBook': FAANJYUT_SOURCE_BOOK, 'status.publicationStatus': { $ne: 'archived' },
  })
  const dialects = docs.filter(c => c.sourceRole === 'domestic' && c.dialectId)
  const counts = new Map<string, number>()
  const states = await FaanJyutCellState.aggregate([
    { $match: { lexemeId: { $in: lexemeIds } } },
    { $project: {
      lexemeId: 1, columnId: 1,
      blocked: { $or: ['$status.flags.explicitlyAbsent', '$status.flags.explicitlyCleared'] },
      filled: { $and: [
        { $ne: ['$status.flags.restoredNull', true] },
        { $or: [{ $ne: [{ $ifNull: ['$raw', ''] }, ''] }, '$status.flags.hasOldNote'] },
      ] },
    } },
    { $unionWith: { coll: Entry.collection.name, pipeline: [
      { $match: {
        sourceBook: FAANJYUT_SOURCE_BOOK, lexemeId: { $in: lexemeIds },
        'dialect.name': { $in: dialects.map(c => c.dialectId) },
        'phonetic.original': { $exists: true, $ne: '' },
      } },
      { $project: {
        lexemeId: 1, filled: { $literal: true },
        columnId: { $arrayElemAt: [dialects.map(c => c.id), { $indexOfArray: [dialects.map(c => c.dialectId), '$dialect.name'] }] },
      } },
    ] } },
    { $group: { _id: { row: '$lexemeId', col: '$columnId' }, filled: { $max: '$filled' }, blocked: { $max: '$blocked' } } },
    { $match: { filled: true, blocked: { $ne: true } } },
    { $group: { _id: '$_id.col', count: { $sum: 1 } } },
  ]).allowDiskUse(true)
  for (const item of states) counts.set(item._id, item.count)
  filledCountsCache = { expiresAt: Date.now() + FILLED_COUNTS_TTL_MS, counts, total: lexemeIds.length }
  return filledCountsCache
}

async function buildCellStateMap(candidateIds: string[], targetColumns: any[], distinguishNotes = false) {
  const selectedIds = targetColumns.map((column) => column.id)
  const domesticColumns = targetColumns.filter(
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
          hasText: { $gt: [{ $strLenCP: { $ifNull: ['$raw', ''] } }, 0] },
          state: {
            $switch: {
              branches: [
                { case: { $eq: ['$status.flags.restoredNull', true] }, then: 'null' },
                { case: { $eq: ['$status.flags.explicitlyAbsent', true] }, then: 'absent' },
                { case: { $eq: ['$status.flags.explicitlyCleared', true] }, then: 'cleared' },
                {
                  case: {
                    $or: [
                      { $gt: [{ $strLenCP: { $ifNull: ['$raw', ''] } }, 0] },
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
          { $project: { _id: 0, lexemeId: 1, dialectName: '$dialect.name' } },
        ])
      : Promise.resolve([]),
  ])

  const stateByLexeme = new Map<string, Map<string, string>>()
  for (const cell of cellStates) {
    let colMap = stateByLexeme.get(cell.lexemeId)
    if (!colMap) {
      colMap = new Map()
      stateByLexeme.set(cell.lexemeId, colMap)
    }
    colMap.set(cell.columnId, distinguishNotes && cell.state === 'normal' && !cell.hasText ? 'note' : cell.state)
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
    if (!existingState || existingState === 'null' || existingState === 'note') {
      colMap.set(colId, 'normal')
    }
  }
  return stateByLexeme
}

export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user) throw createError({ statusCode: 401, message: '請先登錄' })
  const query = parseFaanjyutInput(Query, getQuery(event))
  const writeEnabled = useRuntimeConfig(event).faanjyutWriteEnabled === true
  if (query.view === 'status') return { success: true, data: { writeEnabled } }

  let parsedColumnFilters: Array<{ columnId: string; state: 'null' | 'normal' | 'absent' | 'cleared' }> = []
  if (query.columnFilters) {
    try {
      const raw = JSON.parse(query.columnFilters)
      parsedColumnFilters = z.array(ColumnFilterRuleSchema).max(10).parse(raw)
    } catch {
      throw createError({ statusCode: 400, message: '列篩選條件格式無效' })
    }
  }

  await connectDB()
  const includeWorkspace = query.view === 'workspace'
  const needsPreferences = includeWorkspace || (!!query.cellFilter && query.columns === undefined)
  const needsColumns =
    includeWorkspace || query.view === 'columns' ||
    !!query.fill || !!query.left || !!query.cellFilter ||
    parsedColumnFilters.length > 0 ||
    !!query.rowMark ||
    !!query.q || query.sortBy === 'completeness'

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

  const filledCounts = includeWorkspace ? await computeFilledCounts(docs) : undefined
  const columns = workspaceColumns(docs, user, filledCounts?.counts)
  if (query.view === 'columns') return { success: true, data: { columns, writeEnabled } }
  const leading = ['CZ', 'K', 'A', 'I'].flatMap((letter) =>
    columns.filter((c) => c.sourceColumnLetter === letter).map((c) => c.id),
  )
  const defaultIds = [
    ...leading,
    ...columns
      .filter(
        (c) =>
          ['domestic', 'external'].includes(c.sourceRole) &&
          (c.canEdit || ['guangzhou', 'hongkong'].includes(c.dialectId ?? '')),
      )
      .map((c) => c.id),
  ]
  const rawPrefs = (profile as any)?.faanjyutWorkspacePreferences
  const prefs = {
    matrixColumns: rawPrefs?.matrixColumns ?? (profile as any)?.faanjyutMatrixColumns ?? [],
    widths: rawPrefs?.widths ?? {},
    presets: rawPrefs?.presets ?? [],
    frozenColumnIds: rawPrefs?.frozenColumnIds ?? [],
    currentPresetId: rawPrefs?.currentPresetId ?? null,
    density: rawPrefs?.density ?? 'compact',
    showGroupHeaders: rawPrefs?.showGroupHeaders ?? true,
  }
  if (needsPreferences) {
    const activeIds = new Set(columns.map(c => c.id))
    prefs.matrixColumns = prefs.matrixColumns.filter((id: string) => activeIds.has(id))
  }
  if (!prefs.matrixColumns.length) {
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

  const conditions: any[] = []
  const literal = query.scope === 'literal'
  const scope = literal ? 'phonetic' : query.scope
  const regex = query.q && (literal ? buildSearchRegex(query.q, { flags: '' }) : compileSafeRegex(query.q, query.regex === 'true'))
  if (regex) {
    if (scope === 'all') {
      conditions.push({ id: { $in: await searchIdsWithRegex(regex) } })
    } else {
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
            $or: fields[scope]!.map((field) => ({ [field]: { $regex: regex } })),
          },
          'id',
        ),
        scope === 'headword' || scope === 'phonetic'
          ? boundedDistinct(
              Entry,
              {
                sourceBook: FAANJYUT_SOURCE_BOOK,
                [scope === 'headword' ? 'headword.display' : 'phonetic.original']: {
                  $regex: regex,
                },
              },
              'lexemeId',
            )
          : [],
        scope === 'headword' || scope === 'phonetic'
          ? boundedDistinct(
              FaanJyutCellState,
              {
                columnId: {
                  $in: docs
                    .filter((column) =>
                      scope === 'headword'
                        ? ['J', 'K', 'DQ'].includes(column.sourceColumnLetter ?? '')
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
      conditions.push({ id: { $in: [...new Set([...lexemes, ...entries, ...matchingCells])] } })
    }
  }

  if (query.theme) {
    conditions.push({
      $or: [
        { 'meta.theme.level1': query.theme },
        { 'meta.theme.level2': query.theme },
        { 'meta.theme.level3': query.theme },
      ],
    })
  }

  if (query.source === 'platform') {
    conditions.push({ 'meta.sourceKey': { $regex: /^JC-/ } })
  } else if (query.source === 'import') {
    conditions.push({ 'meta.sourceKey': { $not: /^JC-/ } })
  }

  if (query.rowMark) {
    const iCol = docs.find((c) => c.sourceColumnLetter === 'I')
    if (iCol) {
      const markRegex = buildSearchRegex(query.rowMark)
      const markIds = await boundedDistinct(
        FaanJyutCellState,
        {
          columnId: iCol.id,
          raw: { $regex: markRegex },
          'status.flags.restoredNull': { $ne: true },
          'status.flags.explicitlyAbsent': { $ne: true },
          'status.flags.explicitlyCleared': { $ne: true },
        },
        'lexemeId',
      )
      conditions.push({ id: { $in: markIds } })
    }
  }

  if (query.hasComments === 'true') {
    const unresolved = await FaanJyutComment.find({
      deletedAt: { $exists: false },
      isResolved: { $ne: true },
    })
      .select('targetType targetId lexemeId')
      .lean()
    const directLexemes = unresolved
      .flatMap(c => c.lexemeId ? [c.lexemeId] : c.targetType === 'lexeme' ? [c.targetId] : [])
    const cellIds = unresolved
      .filter((c) => c.targetType === 'cell' && !c.lexemeId)
      .map((c) => c.targetId)
    const cellLexemes = cellIds.length
      ? await boundedDistinct(FaanJyutCellState, { id: { $in: cellIds } }, 'lexemeId')
      : []
    conditions.push({ id: { $in: [...new Set([...directLexemes, ...cellLexemes])] } })
  }

  const filter: any = {
    'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
    'status.publicationStatus':
      query.trash === 'true' ? 'archived' : { $ne: 'archived' },
  }
  if (conditions.length) filter.$and = conditions

  const dir = query.sortDir === 'desc' ? -1 : 1
  const sortSpec: Record<string, 1 | -1> =
    query.sortBy === 'composite'
      ? { 'meta.compositePronunciation.display': dir, 'meta.compositePronunciation.raw': dir, id: 1 }
      : query.sortBy === 'headword'
        ? { 'meta.representativeChar.display': dir, 'meta.representativeChar.raw': dir, id: 1 }
        : query.sortBy === 'updatedAt'
          ? { updatedAt: dir, id: 1 }
          : { 'meta.matrixOrder': dir, id: 1 }

  let rows = await Lexeme.find(filter).select('id').sort(sortSpec).lean()

  if (parsedColumnFilters.length > 0 && rows.length > 0) {
    const ruleColIds = [...new Set(parsedColumnFilters.map((r) => r.columnId))]
    const ruleColumns = docs.filter((c) => ruleColIds.includes(c.id)) as any[]
    if (ruleColumns.length === 0) {
      rows = []
    } else {
      const candidateIds = rows.map((r) => r.id)
      const stateByLexeme = await buildCellStateMap(candidateIds, ruleColumns)
      rows = rows.filter((row) => {
        const colMap = stateByLexeme.get(row.id)
        const check = (rule: { columnId: string; state: string }) =>
          (colMap?.get(rule.columnId) ?? 'null') === rule.state
        return query.columnFilterLogic === 'or'
          ? parsedColumnFilters.some(check)
          : parsedColumnFilters.every(check)
      })
    }
  }

  if (query.cellFilter && rows.length > 0) {
    const selectedIds = selectedColumns.map((column) => column.id)
    if (!selectedIds.length) {
      rows = []
    } else {
      const candidateIds = rows.map((row) => row.id)
      const stateByLexeme = await buildCellStateMap(candidateIds, selectedColumns)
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

  const { fill, left, right, compare } = query
  if (fill || (left && right && compare !== 'all')) {
    const ids = new Set([fill, left, right].filter(Boolean))
    const targets = docs.filter(c => ids.has(c.id) && ['domestic', 'external'].includes(c.sourceRole))
    if (targets.length !== ids.size) throw createError({ statusCode: 400, message: '請重新選擇地名列' })
    const states = await buildCellStateMap(rows.map(r => r.id), targets, true)
    rows = rows.filter(row => {
      const state = (id: string) => states.get(row.id)?.get(id) ?? 'null'
      if (fill && state(fill) !== 'null') return false
      if (!left || !right) return true
      const a = state(left), b = state(right)
      switch (compare) {
        case 'both': return a === 'normal' && b === 'normal'
        case 'missing': return (a === 'null') !== (b === 'null')
        case 'absent': return a === 'absent' || b === 'absent'
        case 'left': return a === 'normal' && b === 'null'
        case 'right': return b === 'normal' && a === 'null'
        default: return true
      }
    })
  }

  if (query.sortBy === 'completeness' && rows.length > 1) {
    const states = await buildCellStateMap(rows.map(r => r.id), docs.filter(c => ['domestic', 'external'].includes(c.sourceRole)))
    const score = new Map([...states].map(([id, cells]) =>
      [id, [...cells.values()].filter(state => state === 'normal').length]))
    rows.sort((a, b) => ((score.get(a.id) ?? 0) - (score.get(b.id) ?? 0)) * dir)
  }

  const matchColumns: Record<string, string[]> = {}
  if (regex && scope !== 'key' && rows.length) {
    const candidates = columns.filter(c => {
      const letter = c.sourceColumnLetter ?? ''
      if (scope === 'definition') return letter === 'CZ'
      if (scope === 'headword') return ['J', 'K', 'DQ'].includes(letter)
      if (scope === 'phonetic') return letter === 'A' || ['domestic', 'external'].includes(c.sourceRole)
      return true
    })
    const lexemeId = { $in: rows.map(r => r.id) }
    const [matches, entries] = await Promise.all([
      FaanJyutCellState.find({
        lexemeId, columnId: { $in: candidates.map(c => c.id) }, raw: regex,
        'status.flags.restoredNull': { $ne: true },
        'status.flags.explicitlyAbsent': { $ne: true },
        'status.flags.explicitlyCleared': { $ne: true },
      }).select('lexemeId columnId').lean(),
      scope === 'all' || scope === 'phonetic'
        ? Entry.find({ lexemeId, sourceBook: FAANJYUT_SOURCE_BOOK, 'phonetic.original': regex })
            .select('lexemeId dialect.name').lean()
        : [],
    ])
    const shadowed = new Set<string>()
    if (literal && entries.length) {
      const overrides = await FaanJyutCellState.find({
        lexemeId: { $in: entries.flatMap(e => e.lexemeId ? [e.lexemeId] : []) },
        columnId: { $in: candidates.filter(c => c.sourceRole === 'domestic').map(c => c.id) },
        $or: [{ raw: { $type: 'string', $ne: '' } }, { 'status.flags.explicitlyAbsent': true }, { 'status.flags.explicitlyCleared': true }],
        'status.flags.restoredNull': { $ne: true },
      }).select('lexemeId columnId').lean()
      for (const cell of overrides) shadowed.add(cell.lexemeId + ':' + cell.columnId)
    }
    const byDialect = new Map(candidates.filter(c => c.sourceRole === 'domestic').map(c => [c.dialectId, c.id]))
    for (const m of matches) (matchColumns[m.lexemeId] ??= []).push(m.columnId)
    for (const entry of entries) {
      const col = byDialect.get(entry.dialect?.name)
      if (!col || !entry.lexemeId || shadowed.has(entry.lexemeId + ':' + col)) continue
      const ids = matchColumns[entry.lexemeId] ??= []
      if (!ids.includes(col)) ids.push(col)
    }
    if (literal) {
      const composite = candidates.find(c => c.sourceColumnLetter === 'A')
      if (composite) {
        const linked = await Lexeme.find({ id: lexemeId, 'meta.compositePronunciation.raw': regex }).select('id').lean()
        for (const row of linked) {
          const ids = matchColumns[row.id] ??= []
          if (!ids.includes(composite.id)) ids.push(composite.id)
        }
      }
      rows = rows.filter(row => matchColumns[row.id]?.length)
    }
  }

  return {
    success: true,
    data: {
      ...(includeWorkspace ? { columns, preferences: prefs } : {}),
      orderedIds: rows.map((row) => row.id),
      total: rows.length,
      matchColumns,
      coverageTotal: filledCounts?.total,
      writeEnabled,
    },
  }
})
