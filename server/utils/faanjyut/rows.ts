/**
 * 泛粵協作行操作領域服務（move / merge / split / delete / restore / undoSplit）。
 * 統一使用 writeWorkspaceCell 寫格，並在 matrixOrder 間距不足時於事務內自動重平衡。
 */
import { createError } from 'h3'
import mongoose from 'mongoose'
import { nanoid } from 'nanoid'
import { z } from 'zod'
import categories from '../../../shared/faanjyut-categories.json'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import { Lexeme } from '../Lexeme'
import { Entry } from '../Entry'
import { FaanJyutColumn } from '../FaanJyutColumn'
import { FaanJyutCellState } from '../FaanJyutCellState'
import { pivotMatrix } from './matrix'
import { writeWorkspaceCell } from './cell-service'
import type { CellsUser } from './cells'

const ORDER_GAP_EPSILON = 1e-9
const ORDER_REBALANCE_STEP = 1024

export const RowActionBodySchema = z.object({
  action: z.enum(['move', 'merge', 'split', 'delete', 'restore', 'undoSplit']),
  lexemeId: z.string().min(1),
  targetId: z.string().optional(),
  beforeId: z.string().nullish(),
  preview: z.boolean().optional(),
  revision: z.record(z.string(), z.number()).optional(),
  versions: z.record(z.string(), z.record(z.string(), z.number())).optional(),
  values: z.record(z.string(), z.string()).optional(),
  split: z
    .object({
      definition: z.string(),
      retainedDefinition: z.string(),
      cells: z.record(z.string(), z.enum(['keep', 'move', 'copy'])),
    })
    .optional(),
})

export type RowActionBody = z.infer<typeof RowActionBodySchema>

function cellText(cell: any): string {
  return cell?.state === 'absent'
    ? '_'
    : cell?.state === 'normal'
      ? (cell.raw ?? '')
      : ''
}

function isValidThemeTriple(values: string[]): boolean {
  const top = categories.find((item) => item.value === values[0])
  const mid = top?.children.find((item) => item.value === values[1])
  return (
    (!values[0] && !values[1] && !values[2]) ||
    (!!top &&
      (!values[1]
        ? !values[2]
        : !!mid && (!values[2] || mid.children.includes(values[2]))))
  )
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

async function computeMoveOrder(
  lexemeId: string,
  beforeId: string | null | undefined,
  session: mongoose.ClientSession
): Promise<number> {
  const findBounds = async () => {
    const destination = beforeId
      ? await Lexeme.findOne({
          id: beforeId,
          'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
          'status.publicationStatus': { $ne: 'archived' },
        })
          .session(session)
          .lean()
      : null
    if (beforeId && (!destination || beforeId === lexemeId)) {
      throw createError({ statusCode: 400, message: '請選擇其他目標詞條' })
    }
    const upper = destination?.meta?.matrixOrder ?? Number.MAX_SAFE_INTEGER
    const previous = await Lexeme.findOne({
      id: { $ne: lexemeId },
      'meta.sourceBook': FAANJYUT_SOURCE_BOOK,
      'status.publicationStatus': { $ne: 'archived' },
      'meta.matrixOrder': { $lt: upper },
    })
      .sort({ 'meta.matrixOrder': -1, id: -1 })
      .session(session)
      .lean()
    const lower = previous?.meta?.matrixOrder ?? upper - ORDER_REBALANCE_STEP
    return { destination, lower, upper, hasPrevious: Boolean(previous) }
  }

  let { destination, lower, upper, hasPrevious } = await findBounds()
  if (!destination) {
    return hasPrevious ? lower + ORDER_REBALANCE_STEP : ORDER_REBALANCE_STEP
  }

  let order = (lower + upper) / 2
  if (upper - lower <= ORDER_GAP_EPSILON || order <= lower || order >= upper) {
    await rebalanceMatrixOrder(session)
    ;({ destination, lower, upper } = await findBounds())
    order = (lower + upper) / 2
  }
  return order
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
  if (
    body.action === 'merge' &&
    (!body.targetId || body.targetId === body.lexemeId)
  ) {
    throw createError({ statusCode: 400, message: '請選擇另一詞條' })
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

  if (lexemes.length !== ids.length) {
    throw createError({ statusCode: 404, message: '詞條不存在' })
  }
  if (
    ['merge', 'split', 'move', 'undoSplit'].includes(body.action) &&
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
  const conflicts = target
    ? columns.flatMap((column) => {
        const sourceValue = cellText(source.cells[column.id])
        const targetValue = cellText(target.cells[column.id])
        return sourceValue && targetValue && sourceValue !== targetValue
          ? [{ columnId: column.id, sourceValue, targetValue }]
          : []
      })
    : []

  const mergeHistory = mergeTargetId
    ? await db
        .collection<any>('faanjyut_row_history')
        .findOne(
          { sourceId: body.lexemeId, targetId: mergeTargetId, action: 'merge' },
          { sort: { createdAt: -1 } },
        )
    : null

  const splitConflict =
    !!splitHistory &&
    ids.some((id) =>
      columns.some(
        (column) =>
          (cells.find((cell) => cell.lexemeId === id && cell.columnId === column.id)?.version ?? 0) !==
          (splitHistory.afterVersions[id]?.[column.id] ?? 0),
      ),
    )

  const restoreConflict =
    !!mergeTargetId &&
    (!mergeHistory ||
      target?.publicationStatus === 'archived' ||
      columns.some(
        (column) =>
          (cells.find((cell) => cell.lexemeId === mergeTargetId && cell.columnId === column.id)?.version ?? 0) !==
          (mergeHistory.afterVersions[column.id] ?? 0),
      ))

  if (body.preview) {
    return {
      action: body.action,
      rows,
      revision,
      conflicts,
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
  if (body.action !== 'move' && (!body.revision || !body.versions)) {
    throw createError({ statusCode: 400, message: '請先預覽操作' })
  }
  if (
    body.action === 'merge' &&
    conflicts.some((conflict) => !Object.hasOwn(body.values ?? {}, conflict.columnId))
  ) {
    throw createError({ statusCode: 400, message: '請確認所有衝突欄位' })
  }
  if (
    body.action === 'split' &&
    (!body.split?.definition || !body.split.retainedDefinition)
  ) {
    throw createError({ statusCode: 400, message: '請確認拆分後的釋義' })
  }
  if (
    body.action === 'split' &&
    columns.some(
      (column) =>
        column.sourceColumnLetter !== 'CZ' &&
        cellText(source.cells[column.id]) &&
        !body.split?.cells[column.id],
    )
  ) {
    throw createError({ statusCode: 400, message: '請選擇每個格的歸屬' })
  }

  if (body.action === 'merge' || body.action === 'split') {
    const themeColumns = ['DI', 'DJ', 'DK'].map((letter) =>
      columns.find((column) => column.sourceColumnLetter === letter),
    )
    if (themeColumns.every(Boolean)) {
      const original = themeColumns.map((column) => cellText(source.cells[column!.id]))
      const targetValues = themeColumns.map((column) => cellText(target?.cells[column!.id]))
      const unchanged = (a: string[], b: string[]) => a.every((v, i) => v === b[i])
      if (body.action === 'merge') {
        const merged = themeColumns.map((column, index) =>
          Object.hasOwn(body.values ?? {}, column!.id)
            ? body.values![column!.id]!
            : targetValues[index] || original[index] || '',
        )
        if (!unchanged(merged, targetValues) && !isValidThemeTriple(merged)) {
          throw createError({ statusCode: 422, message: '合併後詞場層級不一致' })
        }
      } else {
        const kept = themeColumns.map((column, index) =>
          body.split!.cells[column!.id] === 'move' ? '' : original[index] || '',
        )
        const moved = themeColumns.map((column, index) =>
          ['move', 'copy'].includes(body.split!.cells[column!.id] ?? '')
            ? original[index] || ''
            : '',
        )
        if (
          (!unchanged(kept, original) && !isValidThemeTriple(kept)) ||
          (!unchanged(moved, original) && !isValidThemeTriple(moved))
        ) {
          throw createError({ statusCode: 422, message: '拆分後詞場層級不一致' })
        }
      }
    }
  }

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
            .session(session)
            .lean()
          const expectedVersions = body.versions![id] ?? {}
          if (
            current.some((cell) => (expectedVersions[cell.columnId] ?? 0) !== cell.version) ||
            Object.entries(expectedVersions).some(
              ([columnId, version]) =>
                version !== (current.find((cell) => cell.columnId === columnId)?.version ?? 0),
            )
          ) {
            throw createError({ statusCode: 409, message: '詞條已變更，請重新預覽' })
          }
        }
      }

      const lexemeCache = new Map<string, any>(lexemes.map((l) => [l.id, l]))
      const getLexeme = async (lexemeId: string) => {
        let doc = lexemeCache.get(lexemeId)
        if (!doc) {
          doc = await Lexeme.findOne({ id: lexemeId }).session(session).lean()
          if (doc) lexemeCache.set(lexemeId, doc)
        }
        return doc
      }

      const saveCell = async (lexemeId: string, column: any, value: string) => {
        const lexDoc = await getLexeme(lexemeId)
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
        for (const column of columns) {
          const sourceValue = cellText(source.cells[column.id])
          const targetValue = cellText(target!.cells[column.id])
          const finalValue = Object.hasOwn(body.values ?? {}, column.id)
            ? body.values![column.id]!
            : targetValue || sourceValue
          if (finalValue !== targetValue) {
            await saveCell(body.targetId!, column, finalValue)
          }
        }
        const after = await FaanJyutCellState.find({ lexemeId: body.targetId })
          .session(session)
          .lean()
        const beforeCells = Object.fromEntries(
          columns.map((column) => [
            column.id,
            {
              state: target!.cells[column.id]?.state ?? 'null',
              value: cellText(target!.cells[column.id]),
            },
          ]),
        )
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

        for (const column of columns) {
          const value = cellText(source.cells[column.id])
          const assignment = body.split!.cells[column.id]
          if (column.sourceColumnLetter === 'CZ') {
            await saveCell(body.lexemeId, column, body.split!.retainedDefinition)
            await saveCell(newId, column, body.split!.definition)
          } else if (value && (assignment === 'move' || assignment === 'copy')) {
            await saveCell(newId, column, value)
            if (assignment === 'move') await saveCell(body.lexemeId, column, '')
          }
        }
        const after = await FaanJyutCellState.find({
          lexemeId: { $in: [body.lexemeId, newId] },
        })
          .session(session)
          .lean()
        const beforeCells = Object.fromEntries(
          columns.map((column) => [
            column.id,
            {
              state: source.cells[column.id]?.state ?? 'null',
              value: cellText(source.cells[column.id]),
            },
          ]),
        )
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
        for (const id of ids) {
          const current = await FaanJyutCellState.find({ lexemeId: id })
            .session(session)
            .lean()
          if (
            columns.some(
              (column) =>
                (current.find((cell) => cell.columnId === column.id)?.version ?? 0) !==
                (splitHistory.afterVersions[id]?.[column.id] ?? 0),
            )
          ) {
            throw createError({ statusCode: 409, message: '拆分後詞條已有修改，請先處理衝突' })
          }
        }
        for (const column of columns) {
          const before = splitHistory.beforeCells[column.id]
          if (!before) continue
          await saveCell(body.lexemeId, column, before.value)
          if (before.state === 'null') {
            await FaanJyutCellState.updateOne(
              { lexemeId: body.lexemeId, columnId: column.id },
              { $set: { 'status.flags.restoredNull': true } },
              { session },
            )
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
            if (!before) continue
            const current = await FaanJyutCellState.findOne({
              lexemeId: mergeTargetId,
              columnId: column.id,
            })
              .session(session)
              .lean()
            if ((current?.version ?? 0) !== (mergeHistory.afterVersions[column.id] ?? 0)) {
              throw createError({ statusCode: 409, message: '合併目標已有後續修改，請先處理衝突' })
            }
            await saveCell(mergeTargetId, column, before.value)
            if (before.state === 'null') {
              await FaanJyutCellState.updateOne(
                { lexemeId: mergeTargetId, columnId: column.id },
                { $set: { 'status.flags.restoredNull': true } },
                { session },
              )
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

  return { orderChanged: true, rowsChanged: changedIds }
}
