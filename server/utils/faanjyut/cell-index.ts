import type { PipelineStage } from 'mongoose'
import { metadataPath, type MatrixValueColumn, type MatrixCellStateName } from './matrix'
import { Lexeme } from '../Lexeme'
import { Entry } from '../Entry'
import { FaanJyutCellState } from '../FaanJyutCellState'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'

export function projectedColumns(columns: MatrixValueColumn[]) {
  return columns.flatMap(column => {
    const path = metadataPath(column)
    return path ? [{ id: column.id, path }] : []
  })
}

// 按列合併詞條、方音和格狀態。進度查詢只傳回各列計數。
export function statePipeline(candidateIds: string[], columns: MatrixValueColumn[]): PipelineStage[] {
  const lexemeId = { $in: candidateIds }
  const fields = projectedColumns(columns)
  const dialects = columns.filter(c => c.sourceRole === 'domestic' && c.dialectId)
  const pipeline: PipelineStage[] = [
    { $match: { lexemeId, columnId: { $in: columns.map(c => c.id) } } },
    { $project: {
      columnId: 1, lexemeId: 1,
      state: { $switch: { branches: [
        { case: '$status.flags.restoredNull', then: 'null' },
        { case: '$status.flags.explicitlyAbsent', then: 'absent' },
        { case: '$status.flags.explicitlyCleared', then: 'null' },
        { case: { $ne: [{ $ifNull: ['$raw', ''] }, ''] }, then: 'normal' },
      ], default: null } },
    } },
  ]
  if (dialects.length) {
    const names = dialects.map(c => c.dialectId)
    pipeline.push({ $unionWith: { coll: Entry.collection.name, pipeline: [
      { $match: { lexemeId, sourceBook: FAANJYUT_SOURCE_BOOK, 'dialect.name': { $in: names },
        'phonetic.original': { $exists: true, $nin: ['', null, []] } } },
      { $project: { lexemeId: 1, state: 'normal',
        columnId: { $arrayElemAt: [dialects.map(c => c.id), { $indexOfArray: [names, '$dialect.name'] }] } } },
    ] } })
  }
  if (fields.length) {
    const filled = fields.map(({ id, path }) => ({
      $cond: [{ $ne: [{ $ifNull: ['$meta.' + path, ...(path === 'headword' ? ['$meta.commonCharCandidates'] : []), ''] }, ''] }, id, null],
    }))
    pipeline.push({ $unionWith: { coll: Lexeme.collection.name, pipeline: [
      { $match: { id: lexemeId } },
      { $project: { lexemeId: '$id', state: 'normal', columnId: { $setDifference: [filled, [null]] } } },
      { $unwind: '$columnId' },
    ] } })
  }
  const rows = (state: MatrixCellStateName) => ({ $addToSet: {
    $cond: [{ $eq: ['$state', state] }, '$lexemeId', '$$REMOVE'],
  } })
  pipeline.push(
    { $group: { _id: '$columnId', normal: rows('normal'), absent: rows('absent'), restored: rows('null') } },
    { $project: { absent: 1,
      normal: { $setDifference: ['$normal', { $setUnion: ['$absent', '$restored'] }] },
    } },
  )
  return pipeline
}

export async function buildCellStateMap(candidateIds: string[], columns: MatrixValueColumn[]) {
  const byRow = new Map<string, Map<string, MatrixCellStateName>>()
  if (!candidateIds.length || !columns.length) return byRow
  const result = await FaanJyutCellState.aggregate(statePipeline(candidateIds, columns))
  for (const column of result) {
    for (const state of ['normal', 'absent'] as const) {
      for (const id of column[state]) {
        if (!byRow.has(id)) byRow.set(id, new Map())
        byRow.get(id)!.set(column._id, state)
      }
    }
  }
  return byRow
}
