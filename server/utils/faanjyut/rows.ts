/**
 * 泛粵協作行操作領域服務（move / merge / split / delete / restore / undoSplit）。
 * 統一使用 writeWorkspaceCell 寫格，並在 matrixOrder 間距不足時於事務內自動重平衡。
 */
import { createError } from 'h3'
import mongoose from 'mongoose'
import { nanoid } from 'nanoid'
import { z } from 'zod'
import { type ReviewField, reviewRowValues } from '../../../shared/faanjyut-row-review'
import { getFaanjyutSenseWarnings } from '../../../shared/faanjyut-senses'
import { requireSenseReview } from './sense-check'
import { may } from '../../../shared/faanjyut-access'
import { withdrawable } from './access'
import { workspaceColumns, workspaceCanEdit } from './workspace'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import { Lexeme } from '../Lexeme'
import { Entry } from '../Entry'
import { FaanJyutColumn } from '../FaanJyutColumn'
import { FaanJyutCellState } from '../FaanJyutCellState'
import { pivotMatrix, type MatrixRow } from './matrix'
import { writeWorkspaceCell } from './cell-service'
import type { CellsUser } from './cells'

const ORDER_GAP_EPSILON = 1e-9
const ORDER_REBALANCE_STEP = 1024

export const RowActionBodySchema = z.object({
  action: z.enum(['move', 'merge', 'split', 'delete', 'restore', 'undoSplit']),
  lexemeId: z.string().min(1),
  targetId: z.string().optional(),
  beforeId: z.string().min(1).optional(),
  moveToEnd: z.boolean().optional(),
  preview: z.boolean().optional(),
  revision: z.record(z.string(), z.number()).optional(),
  versions: z.record(z.string(), z.record(z.string(), z.number())).optional(),
  values: z.record(z.string(), z.string()).optional(),
  newValues: z.record(z.string(), z.string()).optional(),
  ackWarnings: z.array(z.string()).optional(),
})

export type RowActionBody = z.infer<typeof RowActionBodySchema>

function cellText(cell: any): string {
  return cell?.state === 'absent'
    ? '_'
    : cell?.state === 'normal'
      ? (cell.raw ?? '')
      : ''
}

function snapshotCells(row: MatrixRow) {
  return Object.fromEntries(Object.entries(row.cells).map(([id, cell]) => [
    id, { state: cell.state, value: cellText(cell) },
  ]))
}

/** 事務內重平衡所有未歸檔泛粵詞條的 matrixOrder（均勻步長 ORDER_REBALANCE_STEP） */
async function rebalanceMatrixOrder(
  session: mongoose.ClientSession
): Promise<Map<string, number>> {
  const all = await Lexeme.find({
    'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
    'status.publicationStatus': { $ne: 'archived' },
  })
    .select('_id id')
    .sort({ 'meta.matrixOrder': 1, id: 1 })
    .session(session)
    .lean()

  const orderById = new Map<string, number>()
  const ops = all.map((doc: any, index: number) => {
    const order = (index + 1) * ORDER_REBALANCE_STEP
    orderById.set(doc.id, order)
    return {
      updateOne: {
        filter: { _id: doc._id },
        update: { $set: { 'meta.matrixOrder': order } },
      },
    }
  })

  if (ops.length > 0) {
    await Lexeme.bulkWrite(ops, { session, ordered: false })
  }
  return orderById
}

async function moveBounds(
  lexemeId: string,
  beforeId: string | undefined,
  session: mongoose.ClientSession | null,
) {
  const active = {
    'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
    'status.publicationStatus': { $ne: 'archived' },
  }
  const projection = 'id meta.sourceKey meta.representativeChar meta.definitionRaw meta.matrixOrder'
  const destination = beforeId
    ? await Lexeme.findOne({ ...active, id: beforeId }).select(projection).session(session).lean()
    : null
  if (beforeId && !destination) {
    throw createError({ statusCode: 400, message: '請選擇其他目標詞條' })
  }
  const upper = destination?.meta?.matrixOrder ?? Number.MAX_SAFE_INTEGER
  const previous = await Lexeme.findOne({
    ...active,
    id: { $ne: lexemeId },
    ...(beforeId ? {
      $or: [
        { 'meta.matrixOrder': { $lt: upper } },
        { 'meta.matrixOrder': upper, id: { $lt: beforeId } },
      ],
    } : {}),
  })
    .select(projection)
    .sort({ 'meta.matrixOrder': -1, id: -1 })
    .session(session)
    .lean()
  const lower = previous?.meta?.matrixOrder ?? upper - ORDER_REBALANCE_STEP
  return { destination, previous, lower, upper }
}

async function computeMoveOrder(
  lexemeId: string,
  beforeId: string | undefined,
  session: mongoose.ClientSession,
): Promise<number> {
  const { destination, previous, lower, upper } = await moveBounds(lexemeId, beforeId, session)
  if (!destination) return previous ? lower + ORDER_REBALANCE_STEP : ORDER_REBALANCE_STEP
  const order = (lower + upper) / 2
  if (upper - lower > ORDER_GAP_EPSILON && order > lower && order < upper) return order
  await rebalanceMatrixOrder(session)
  const bounds = await moveBounds(lexemeId, beforeId, session)
  return (bounds.lower + bounds.upper) / 2
}

async function computeSplitOrder(
  sourceId: string,
  session: mongoose.ClientSession
): Promise<number> {
  const findNeighbors = async () => {
    const sourceDoc = await Lexeme.findOne({
      id: sourceId,
      'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
    })
      .select('id meta.matrixOrder')
      .session(session)
      .lean()
    const lower = sourceDoc?.meta?.matrixOrder ?? 0
    const nextDoc = await Lexeme.findOne({
      id: { $ne: sourceId },
      'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
      'status.publicationStatus': { $ne: 'archived' },
      $or: [
        { 'meta.matrixOrder': { $gt: lower } },
        { 'meta.matrixOrder': lower, id: { $gt: sourceId } },
      ],
    })
      .select('id meta.matrixOrder')
      .sort({ 'meta.matrixOrder': 1, id: 1 })
      .session(session)
      .lean()
    return { lower, nextDoc }
  }

  let { lower, nextDoc } = await findNeighbors()
  if (!nextDoc) return lower + ORDER_REBALANCE_STEP

  let upper = nextDoc.meta?.matrixOrder ?? lower
  let order = (lower + upper) / 2
  if (upper - lower <= ORDER_GAP_EPSILON || order <= lower || order >= upper) {
    await rebalanceMatrixOrder(session)
    ;({ lower, nextDoc } = await findNeighbors())
    if (!nextDoc) return lower + ORDER_REBALANCE_STEP
    upper = nextDoc.meta?.matrixOrder ?? lower + ORDER_REBALANCE_STEP
    order = (lower + upper) / 2
  }
  return order
}

export async function executeRowAction(
  body: RowActionBody,
  user: CellsUser
) {
  const withdrawal = body.action === 'delete' && !may(user, 'delete') && may(user, 'withdraw')
  if (!withdrawal && !may(user, body.action === 'undoSplit' ? 'split' : body.action)) {
    throw createError({ statusCode: 403, message: '無權執行此詞條操作' })
  }
  if (
    body.action === 'merge' &&
    (!body.targetId || body.targetId === body.lexemeId)
  ) {
    throw createError({ statusCode: 400, message: '請選擇另一詞條' })
  }

  if (body.action === 'move' && (!!body.beforeId === !!body.moveToEnd || body.beforeId === body.lexemeId)) {
    throw createError({ statusCode: 400, message: '請指定目標詞條或移至最後' })
  }
  const db = mongoose.connection.db!
  const restoring =
    body.action === 'restore'
      ? await Lexeme.findOne({
          id: body.lexemeId,
          'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
        }).lean()
      : null
  if (body.action === 'restore' && (restoring?.meta as any)?.splitRevertedInto) {
    throw createError({
      statusCode: 409,
      message: '拆分已回復；請從原詞條重新拆分',
    })
  }
  const mergeTargetId = (restoring?.meta as any)?.mergedInto as string | undefined
  const splitHistory =
    body.action === 'undoSplit'
      ? await db
          .collection<any>('faanjyut_row_history')
          .findOne(
            {
              sourceId: body.lexemeId,
              action: 'split',
              undoneAt: { $exists: false },
            },
            { sort: { createdAt: -1 } },
          )
      : null
  if (body.action === 'undoSplit' && !splitHistory) {
    throw createError({ statusCode: 404, message: '沒有可回復的拆分' })
  }

  const targetId =
    body.action === 'merge'
      ? body.targetId
      : body.action === 'undoSplit'
        ? splitHistory?.targetId
        : mergeTargetId
  const ids = [body.lexemeId, ...(targetId ? [targetId] : [])]

  const [lexemes, columns, cells, gates, entries] = await Promise.all([
    Lexeme.find({
      id: { $in: ids },
      'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
    }).lean(),
    FaanJyutColumn.find({ sourceBook: FAANJYUT_SOURCE_BOOK, status: 'active' })
      .sort({ 'order.originalOrder': 1 })
      .lean(),
    FaanJyutCellState.find({ lexemeId: { $in: ids } }).lean(),
    db
      .collection<any>('faanjyut_row_gates')
      .find({ _id: { $in: ids } })
      .toArray(),
    Entry.find({ lexemeId: { $in: ids }, sourceBook: FAANJYUT_SOURCE_BOOK })
      .select('lexemeId dialect.name phonetic.original meta.sourceCell meta.editedAfterImport')
      .lean(),
  ])

  async function checkWithdrawal(session?: mongoose.ClientSession) {
    if (withdrawal && !(await withdrawable(lexemes, user.id, session)).has(body.lexemeId)) {
      throw createError({ statusCode: 403, message: '只能撤回自己新增且其他成員尚未修改或批註的詞條' })
    }
  }
  if (body.preview) await checkWithdrawal()
  if (lexemes.length !== ids.length) {
    throw createError({ statusCode: 404, message: '詞條不存在' })
  }
  if (
    ['merge', 'split', 'move', 'delete', 'undoSplit'].includes(body.action) &&
    lexemes.some((row) => row.status?.publicationStatus === 'archived')
  ) {
    throw createError({ statusCode: 409, message: '詞條已移除' })
  }
  if (
    body.action === 'restore' &&
    lexemes.find((row) => row.id === body.lexemeId)?.status?.publicationStatus !== 'archived'
  ) {
    throw createError({ statusCode: 409, message: '詞條未被移除' })
  }

  const rows = pivotMatrix({ lexemes, columns, cells, entries })
  const revision = Object.fromEntries(
    ids.map((id) => [id, gates.find((gate) => gate._id === id)?.revision ?? 0]),
  )
  const source = rows.find((row) => row.id === body.lexemeId)!
  const target = rows.find((row) => row.id === targetId)
  const fields: ReviewField[] = []
  if (body.action === 'merge' || body.action === 'split') {
    const visible = workspaceColumns(columns, user)
    const theme = visible.filter(({ sourceColumnLetter }) => ['DI', 'DJ', 'DK'].includes(sourceColumnLetter))
    const mergingTheme = body.action === 'merge' && theme.some(({ id }) =>
      cellText(source.cells[id]) || cellText(target?.cells[id]),
    )
    for (const column of visible) {
      const letter = column.sourceColumnLetter
      const from = letter === 'CZ' ? source.definitionRaw ?? '' : cellText(source.cells[column.id])
      const to = letter === 'CZ' ? target?.definitionRaw ?? '' : cellText(target?.cells[column.id])
      if (!from && !to && letter !== 'CZ' && !(mergingTheme && theme.includes(column))) continue
      const group = theme.includes(column)
        ? 'theme'
        : ['domestic', 'external'].includes(column.sourceRole) ? column.sourceRole : 'meta'
      fields.push({ id: column.id, label: column.label, group, letter, source: from, target: to })
    }
  }

  const mergeHistory = mergeTargetId
    ? await db
        .collection<any>('faanjyut_row_history')
        .findOne(
          { sourceId: body.lexemeId, targetId: mergeTargetId, action: 'merge' },
          { sort: { createdAt: -1 } },
        )
    : null

  const blockingCells = rows.flatMap((row) => {
    const expected = splitHistory?.afterVersions[row.id] ??
      (row.id === mergeTargetId ? mergeHistory?.afterVersions : undefined)
    if (!expected) return []
    return columns
      .filter(({ id }) => (row.cells[id]?.version ?? 0) !== (expected[id] ?? 0))
      .map(({ id }) => ({ lexemeId: row.id, columnId: id }))
  })
  const splitConflict = !!splitHistory && blockingCells.length > 0
  const restoreConflict = !!mergeTargetId &&
    (!mergeHistory || target?.publicationStatus === 'archived' || blockingCells.length > 0)
  const restoreSnapshot = splitHistory?.beforeCells ?? mergeHistory?.beforeCells
  const reverted = splitHistory ? source : target
  let restoredDefinition: string | undefined
  let restoreWarnings: string[] = []
  if (restoreSnapshot && reverted && !splitConflict && !restoreConflict) {
    const visible = workspaceColumns(columns, user)
    const definition = visible.find((column) => column.sourceColumnLetter === 'CZ')
    const text = definition && restoreSnapshot[definition.id]?.value
    if (definition && typeof text === 'string') {
      restoredDefinition = text
      const references = visible.flatMap(({ id, label }) => {
        const raw = restoreSnapshot[id]?.value
        return raw && id !== definition.id ? [{ label, raw, previousRaw: cellText(reverted.cells[id]) }] : []
      })
      restoreWarnings = getFaanjyutSenseWarnings(text, references, reverted.definitionRaw)
    }
  }

  if (body.preview) {
    const bounds = body.action === 'move' ? await moveBounds(body.lexemeId, body.beforeId, null) : null
    return {
      action: body.action,
      rows: rows.map(({ id, representativeChar, sourceKey, definitionRaw }) => ({
        id, representativeChar, sourceKey, definitionRaw,
      })),
      versions: Object.fromEntries(rows.map(({ id, cells }) => [
        id, Object.fromEntries(Object.entries(cells).map(([key, cell]) => [key, cell.version ?? 0])),
      ])),
      revision,
      fields,
      blockingCells,
      restoredDefinition,
      restoreWarnings,
      neighbors: bounds ? { previous: bounds.previous?.meta, next: bounds.destination?.meta } : undefined,
      ...(mergeTargetId
        ? { restoreMerge: { targetId: mergeTargetId, conflict: restoreConflict } }
        : {}),
      ...(splitHistory
        ? { restoreSplit: { targetId: splitHistory.targetId, conflict: splitConflict } }
        : {}),
    }
  }

  if (splitConflict) {
    throw createError({ statusCode: 409, message: '拆分後詞條已有修改，請先處理衝突' })
  }
  if (restoreConflict) {
    throw createError({ statusCode: 409, message: '合併目標已有後續修改，請先處理衝突' })
  }
  if (body.action !== 'move' && ids.some((id) => body.revision?.[id] === undefined || !body.versions?.[id])) {
    throw createError({ statusCode: 400, message: '請先預覽操作' })
  }
  requireSenseReview(restoreWarnings, body.ackWarnings)
  if (body.action === 'merge' || body.action === 'split') {
    if (!body.values || (body.action === 'split' && !body.newValues)) {
      throw createError({ statusCode: 400, message: '請確認每格的結果' })
    }
    const review = reviewRowValues(fields, body.values, body.action === 'split' ? body.newValues : undefined)
    if (review.errors.length) throw createError({ statusCode: 422, message: review.errors[0] })
    requireSenseReview(review.issues.map(({ message }) => message), body.ackWarnings)
  }

  const columnsById = new Map(columns.map((column) => [column.id, column]))
  let changedIds = ids
  const session = await mongoose.connection.startSession()
  try {
    await session.withTransaction(async () => {
      if (body.action !== 'move') {
        for (const id of [...ids].sort()) {
          const expected = body.revision![id]
          const gate = await db
            .collection<any>('faanjyut_row_gates')
            .findOneAndUpdate(
              { _id: id, revision: expected },
              { $inc: { revision: 1 } },
              { session, returnDocument: 'after', upsert: expected === 0 },
            )
          if (!gate) {
            throw createError({ statusCode: 409, message: '詞條已變更，請重新預覽' })
          }
          if (
            await db
              .collection('faanjyut_leases')
              .findOne({ lexemeId: id, expiresAt: { $gt: new Date() } }, { session })
          ) {
            throw createError({ statusCode: 409, message: '詞條有編輯中的格' })
          }
          const current = await FaanJyutCellState.find({ lexemeId: id })
            .select('columnId version')
            .session(session)
            .lean()
          const live = new Map(current.map((cell) => [cell.columnId, cell.version]))
          const expectedVersions = body.versions![id]
          if (!expectedVersions || columns.some(({ id }) => expectedVersions[id] !== (live.get(id) ?? 0))) {
            throw createError({ statusCode: 409, message: '詞條已變更，請重新預覽' })
          }
        }
      }

      const lexemeCache = new Map<string, any>(lexemes.map((l) => [l.id, l]))
      await checkWithdrawal(session)
      const saveCell = async (lexemeId: string, column: any, value: string) => {
        if (!workspaceCanEdit(column, user)) throw createError({ statusCode: 403, message: '無權修改「' + column.label + '」列' })
        const lexDoc = lexemeCache.get(lexemeId)
        if (!lexDoc) throw createError({ statusCode: 404, message: '詞條不存在' })
        await writeWorkspaceCell({
          session,
          db,
          lexeme: lexDoc,
          column,
          rawValue: value,
          user,
        })
      }

      if (body.action === 'merge') {
        for (const field of fields) {
          const value = body.values![field.id]!
          if (value !== field.target) await saveCell(body.targetId!, columnsById.get(field.id), value)
        }
        const after = await FaanJyutCellState.find({ lexemeId: body.targetId })
          .session(session)
          .lean()
        const beforeCells = snapshotCells(target!)
        const afterVersions = Object.fromEntries(
          columns.map((column) => [
            column.id,
            after.find((cell) => cell.columnId === column.id)?.version ?? 0,
          ]),
        )
        await db.collection('faanjyut_row_history').insertOne(
          {
            action: 'merge',
            sourceId: body.lexemeId,
            targetId: body.targetId,
            beforeCells,
            afterVersions,
            createdAt: new Date(),
            userId: user.id,
          },
          { session },
        )
        await Lexeme.updateOne(
          { id: body.lexemeId },
          {
            $set: {
              'status.publicationStatus': 'archived',
              'meta.mergedInto': body.targetId,
              'meta.preTrashPublicationStatus': source.publicationStatus ?? 'draft',
            },
          },
          { session },
        )
      } else if (body.action === 'split') {
        const counter = await db
          .collection<any>('faanjyut_counters')
          .findOneAndUpdate(
            { _id: 'lexeme_sourceKey' },
            { $inc: { seq: 1 } },
            { upsert: true, returnDocument: 'after', session },
          )
        const newId = `fjl_${nanoid(20)}`
        const sourceKey = `JC-${String(counter!.seq).padStart(8, '0')}`
        const splitOrder = await computeSplitOrder(body.lexemeId, session)
        const newLexemeDoc = {
          id: newId,
          meta: {
            sourceBook: FAANJYUT_SOURCE_BOOK,
            sourceKey,
            matrixOrder: splitOrder,
            editedAfterImport: true,
            createdBy: user.id,
          },
          status: {
            publicationStatus: 'draft',
            qualityStatus: 'needs_work',
          },
        }
        await Lexeme.create([newLexemeDoc], { session })
        lexemeCache.set(newId, newLexemeDoc)

        for (const field of fields) {
          const column = columnsById.get(field.id)
          const retained = body.values![field.id]!
          const moved = body.newValues![field.id]!
          if (retained !== field.source) await saveCell(body.lexemeId, column, retained)
          if (moved) await saveCell(newId, column, moved)
        }
        const after = await FaanJyutCellState.find({
          lexemeId: { $in: [body.lexemeId, newId] },
        })
          .session(session)
          .lean()
        const beforeCells = snapshotCells(source)
        const afterVersions = Object.fromEntries(
          [body.lexemeId, newId].map((id) => [
            id,
            Object.fromEntries(
              columns.map((column) => [
                column.id,
                after.find((cell) => cell.lexemeId === id && cell.columnId === column.id)?.version ?? 0,
              ]),
            ),
          ]),
        )
        await db.collection('faanjyut_row_history').insertOne(
          {
            action: 'split',
            sourceId: body.lexemeId,
            targetId: newId,
            beforeCells,
            afterVersions,
            createdAt: new Date(),
            userId: user.id,
          },
          { session },
        )
        changedIds = [...ids, newId]
      } else if (body.action === 'undoSplit' && splitHistory) {
        for (const column of columns) {
          const before = splitHistory.beforeCells[column.id]
          const current = source.cells[column.id]
          if (before && (before.state !== current?.state || before.value !== cellText(current))) {
            await saveCell(body.lexemeId, column, before.value)
          }
        }
        await Lexeme.updateOne(
          { id: splitHistory.targetId },
          {
            $set: {
              'status.publicationStatus': 'archived',
              'meta.splitRevertedInto': body.lexemeId,
            },
          },
          { session },
        )
        await db
          .collection('faanjyut_row_history')
          .updateOne(
            { _id: splitHistory._id, undoneAt: { $exists: false } },
            { $set: { undoneAt: new Date(), undoneBy: user.id } },
            { session },
          )
        await db.collection('faanjyut_row_history').insertOne(
          {
            action: 'undoSplit',
            sourceId: body.lexemeId,
            targetId: splitHistory.targetId,
            createdAt: new Date(),
            userId: user.id,
          },
          { session },
        )
      } else if (body.action === 'move') {
        const order = await computeMoveOrder(body.lexemeId, body.beforeId, session)
        await Lexeme.updateOne(
          { id: body.lexemeId },
          { $set: { 'meta.matrixOrder': order } },
          { session },
        )
      } else if (body.action === 'delete' || body.action === 'restore') {
        if (body.action === 'restore' && mergeTargetId && mergeHistory) {
          for (const column of columns) {
            const before = mergeHistory.beforeCells[column.id]
            const current = target!.cells[column.id]
            if (before && (before.state !== current?.state || before.value !== cellText(current))) {
              await saveCell(mergeTargetId, column, before.value)
            }
          }
          await db.collection('faanjyut_row_history').insertOne(
            {
              action: 'restoreMerge',
              sourceId: body.lexemeId,
              targetId: mergeTargetId,
              createdAt: new Date(),
              userId: user.id,
            },
            { session },
          )
        }
        const oldStatus =
          lexemes.find((row) => row.id === body.lexemeId)?.status?.publicationStatus ?? 'draft'
        const update =
          body.action === 'delete'
            ? {
                $set: {
                  'status.publicationStatus': 'archived',
                  'meta.preTrashPublicationStatus': oldStatus,
                },
              }
            : {
                $set: {
                  'status.publicationStatus':
                    (lexemes.find((row) => row.id === body.lexemeId)?.meta as any)
                      ?.preTrashPublicationStatus ?? 'draft',
                },
                $unset: {
                  'meta.mergedInto': 1,
                  'meta.preTrashPublicationStatus': 1,
                },
              }
        await Lexeme.updateOne({ id: body.lexemeId }, update, { session })
      }

      const now = new Date()
      if (body.action === 'move' || body.action === 'delete' || (body.action === 'restore' && !mergeTargetId)) {
        await db.collection('faanjyut_row_history').insertOne(
          {
            action: body.action,
            sourceId: body.lexemeId,
            ...(body.beforeId ? { targetId: body.beforeId } : {}),
            createdAt: now,
            userId: user.id,
          },
          { session },
        )
      }
      await db.collection('faanjyut_events').insertOne(
        {
          type: body.action === 'move' ? 'order.changed' : 'rows.changed',
          payload: { lexemeIds: changedIds },
          createdAt: now,
          expiresAt: new Date(now.getTime() + 86400000),
        },
        { session },
      )
    })
  } catch (error: any) {
    if (error.code === 11000) {
      throw createError({ statusCode: 409, message: '詞條已變更，請重新預覽' })
    }
    throw error
  } finally {
    await session.endSession()
  }

  return { orderChanged: true, rowsChanged: changedIds, targetId: body.action === 'split' ? changedIds[1] : targetId }
}
