import { createError } from 'h3'
import type { ClientSession } from 'mongoose'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import {
  collectSenseIssues,
  normalizeDefinition,
  parseFaanjyutSenseReferences,
} from '../../../shared/faanjyut-senses'
import { FaanJyutColumn } from '../FaanJyutColumn'
import { FaanJyutCellState } from '../FaanJyutCellState'
import { Lexeme } from '../Lexeme'
import { Entry } from '../Entry'
import { pivotMatrix } from './matrix'
import { workspaceColumnLabel } from './workspace'

type Edit = { lexemeId: string; columnId: string; value: string }
type Issue = { lexemeId: string; columnId: string; message: string }

export function requireSenseReview(warnings: string[], accepted?: string[], issues?: Issue[]) {
  if (!warnings.length || (warnings.length === accepted?.length && warnings.every((w, i) => accepted[i] === w))) return
  throw createError({
    statusCode: 422,
    message: '請核對義項與圈號引用',
    data: { warnings, issues },
  })
}

export async function checkSenseEdits(session: ClientSession, items: Edit[], accepted?: string[]) {
  if (!items.length) return
  const columns = await FaanJyutColumn.find({ sourceBook: FAANJYUT_SOURCE_BOOK, status: 'active' })
    .select('id sourceColumnLetter label displayLabel dialectId sourceRole')
    .sort({ 'order.originalOrder': 1, id: 1 })
    .session(session)
    .lean()
  const definitionId = columns.find((column) => column.sourceColumnLetter === 'CZ')?.id
  const byRow = new Map<string, Map<string, string>>()
  for (const { lexemeId, columnId, value } of items) {
    const values = byRow.get(lexemeId) ?? new Map<string, string>()
    values.set(columnId, value.trim())
    byRow.set(lexemeId, values)
  }
  const ids = [...byRow].filter(([, values]) =>
    (definitionId && values.has(definitionId)) ||
    [...values.values()].some((value) => parseFaanjyutSenseReferences(value).length),
  ).map(([id]) => id)
  if (!ids.length) return

  const lexemes = await Lexeme.find({ id: { $in: ids } })
    .select('id meta.sourceKey meta.definitionRaw')
    .sort({ id: 1 })
    .session(session)
    .lean()
  const changingDefinitions = definitionId ? ids.filter((id) => byRow.get(id)!.has(definitionId)) : []
  const originals = new Map<string, Record<string, string>>()
  if (changingDefinitions.length) {
    const cells = await FaanJyutCellState.find({ lexemeId: { $in: changingDefinitions } })
      .select('lexemeId columnId raw status.flags')
      .session(session)
      .lean()
    const entries = await Entry.find({ lexemeId: { $in: changingDefinitions }, sourceBook: FAANJYUT_SOURCE_BOOK })
      .select('lexemeId dialect.name phonetic.original')
      .session(session)
      .lean()
    const rows = pivotMatrix({
      lexemes: lexemes.filter((lexeme) => changingDefinitions.includes(lexeme.id)),
      columns, cells, entries,
    })
    for (const row of rows) {
      originals.set(row.id, Object.fromEntries(Object.entries(row.cells)
        .filter(([, cell]) => cell.state === 'normal' && cell.raw)
        .map(([id, cell]) => [id, cell.raw!])))
    }
  }

  const issues = lexemes.flatMap((row) => {
    const edits = byRow.get(row.id)!
    const original = originals.get(row.id)
    const prior = row.meta?.definitionRaw ?? ''
    const definition = definitionId && edits.has(definitionId)
      ? normalizeDefinition(edits.get(definitionId)!)
      : prior
    const values = columns.flatMap((column) => {
      if (column.id === definitionId) return []
      const raw = edits.get(column.id) ?? original?.[column.id]
      return raw ? [{
        id: column.id,
        raw,
        previousRaw: original?.[column.id] ?? '',
        label: workspaceColumnLabel(column),
      }] : []
    })
    return collectSenseIssues(definition, values, prior).map(({ id, message }) => ({
      lexemeId: row.id,
      columnId: id ?? definitionId ?? items[0]!.columnId,
      message: `${row.meta?.sourceKey || row.id} · ${message}`,
    }))
  })
  requireSenseReview(issues.map(({ message }) => message), accepted, issues)
}
