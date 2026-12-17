/**
 * 泛粵協作格讀寫領域服務（統一 edit / lease / rows / theme 的格現值解析、四態寫入、
 * Lexeme.meta 投影、Entry/ExternalEtymon 同步與審計記錄）。
 */
import { createError } from 'h3'
import type mongoose from 'mongoose'
import { FAANJYUT_SOURCE_BOOK } from '../../../shared/faanjyut'
import { FAANJYUT_METADATA_FIELDS } from '../../../shared/faanjyut-collaboration'
import { Entry } from '../Entry'
import { Lexeme } from '../Lexeme'
import { FaanJyutCellState } from '../FaanJyutCellState'
import { computeCellState, entryCellView, type MatrixCellDoc, type MatrixCellStateName } from './matrix'
import { normalizeDefinition } from '../../../shared/faanjyut-senses'
import { buildCompositePronunciation } from './composite'
import {
  applySet,
  applySetExternal,
  applyClearAbsent,
  applyClearAbsentExternal,
  type CellsColumnDoc,
  type CellsLexemeDoc,
  type CellsUser,
  type CellOp
} from './cells'
import { adaptMongooseCellsTx } from './mongo-db'

export interface ResolvedCellCurrent {
  state: MatrixCellStateName
  value: string
  version: number
  cellState: MatrixCellDoc | null
}

/**
 * 統一的格現值解析：
 * 當列為 domestic 且無 FaanJyutCellState 或其為 normal 但無 raw 時，在同一 session 內回退查詢 Entry.phonetic.original。
 */
export async function resolveCellCurrentValue(args: {
  lexemeId: string
  column: { id: string; sourceRole?: string; dialectId?: string }
  cellState?: MatrixCellDoc | null
  session?: mongoose.ClientSession
}): Promise<ResolvedCellCurrent> {
  const { lexemeId, column, session } = args
  const cellState = args.cellState !== undefined
    ? args.cellState
    : (await FaanJyutCellState.findOne({ lexemeId, columnId: column.id })
        .session(session ?? null)
        .lean()) as MatrixCellDoc | null

  const view = computeCellState(cellState)
  const version = cellState?.version ?? 0

  if (
    column.sourceRole === 'domestic' &&
    column.dialectId &&
    (view.state === 'null' || (view.state === 'normal' && !view.raw))
  ) {
    const entry = await Entry.findOne({
      lexemeId,
      'dialect.name': column.dialectId,
      sourceBook: FAANJYUT_SOURCE_BOOK
    })
      .select('phonetic.original meta.sourceCell meta.editedAfterImport')
      .session(session ?? null)
      .lean()
    const entryView = entryCellView(entry as any)
    if (entryView.raw) {
      return { state: 'normal', value: entryView.raw, version, cellState }
    }
  }

  const value =
    view.state === 'absent'
      ? '_'
      : view.state === 'normal'
        ? (view.raw ?? '')
        : ''

  return { state: view.state, value, version, cellState }
}

/** 元數據列投影到 Lexeme.meta：clear 與 absent（_）一律清空，不寫入字面 '_' */
export function projectMetadataField(field: string, op: CellOp, value: string): unknown {
  if (op !== 'set') {
    if (field === 'compositePronunciation' || field === 'representativeChar') return null
    return ''
  }
  if (field === 'compositePronunciation') return buildCompositePronunciation(value)
  if (field === 'representativeChar') return value ? { raw: value, display: value } : null
  return value
}

export interface WriteWorkspaceCellArgs {
  session: mongoose.ClientSession
  db: mongoose.mongo.Db
  lexeme: CellsLexemeDoc
  column: CellsColumnDoc & { sourceColumnLetter?: string }
  rawValue: string
  restoreNull?: boolean
  user: CellsUser
  /** 若提供則校驗樂觀鎖版本（不匹配拋 409） */
  baseVersion?: number
  now?: Date
  /** 是否直接投影到 Lexeme.meta（theme.post.ts 由外層一次寫入時可設 false） */
  updateLexemeMeta?: boolean
  /** 是否發送 cell.changed SSE 事件 */
  operationId?: string
  emitEvent?: boolean
}

export interface WriteWorkspaceCellResult {
  changed: boolean
  state: MatrixCellStateName
  previousState: MatrixCellStateName
  value: string
  previousValue: string
  version: number
}

/**
 * 單一泛粵格寫入領域服務（在調用方事務 session 內執行）：
 * 統一處理元數據列、域內方言列、域外語言列的四態寫入、投影、EditHistory、faanjyut_cell_history 與事件。
 */
export async function writeWorkspaceCell(
  args: WriteWorkspaceCellArgs
): Promise<WriteWorkspaceCellResult> {
  const { session, db, lexeme, column, user } = args
  const now = args.now ?? new Date()
  const field = FAANJYUT_METADATA_FIELDS[column.sourceColumnLetter ?? '']
  const value =
    field === 'definitionRaw'
      ? normalizeDefinition(args.rawValue)
      : args.rawValue.trim()

  const current = await resolveCellCurrentValue({
    lexemeId: lexeme.id,
    column,
    session
  })

  if (args.baseVersion !== undefined && current.version !== args.baseVersion) {
    throw createError({
      statusCode: 409,
      message: '此格已被修改，請重新載入'
    })
  }

  const restoreNull = !!args.restoreNull && !value
  const state = restoreNull ? 'null' : !value ? 'cleared' : value === '_' ? 'absent' : 'normal'
  if (current.value === value && (args.restoreNull === undefined || current.state === state)) {
    return {
      changed: false,
      previousState: current.state,
      state: current.state,
      value,
      previousValue: current.value,
      version: current.version
    }
  }

  const op: CellOp = value === '' ? 'clear' : value === '_' ? 'absent' : 'set'
  const tx = adaptMongooseCellsTx(session, db)

  try {
    if (field) {
      await tx.upsertCellState({
        lexemeId: lexeme.id,
        columnId: column.id,
        userId: user.id,
        baseVersion: current.version,
        ...(op === 'set' ? { raw: value } : {}),
        projectionEntryId: null,
        flags: {
          explicitlyAbsent: op === 'absent',
          explicitlyCleared: op === 'clear',
          modifiedPendingReview: true
        }
      })

      if (args.updateLexemeMeta !== false) {
        const projected = projectMetadataField(field, op, value)
        await Lexeme.updateOne(
          { id: lexeme.id },
          {
            $set: {
              [`meta.${field}`]: projected,
              'meta.editedAfterImport': true
            }
          },
          { session }
        )
      }

      await tx.createEditHistory({
        entryId: `faanjyut:${lexeme.id}:${column.id}`,
        userId: user.id,
        beforeSnapshot: { value: current.value },
        afterSnapshot: { value },
        changedFields: [field],
        action: 'update'
      })
    } else if (column.sourceRole === 'domestic' && column.dialectId) {
      const edit = {
        lexemeId: lexeme.id,
        columnId: column.id,
        dialectId: column.dialectId,
        op,
        ...(op === 'set' ? { raw: value } : {}),
        baseVersion: current.version
      }
      if (op === 'set') {
        await applySet(tx, edit, { column, lexeme, user })
      } else {
        await applyClearAbsent(
          tx,
          edit,
          column,
          user,
          op === 'clear' ? { explicitlyCleared: true } : { explicitlyAbsent: true }
        )
      }
    } else if (column.sourceRole === 'external' && column.languageCode) {
      const edit = {
        lexemeId: lexeme.id,
        columnId: column.id,
        op,
        ...(op === 'set' ? { raw: value } : {}),
        baseVersion: current.version
      }
      if (op === 'set') {
        await applySetExternal(tx, edit, { column, lexeme, user })
      } else {
        await applyClearAbsentExternal(
          tx,
          edit,
          column,
          user,
          op === 'clear' ? { explicitlyCleared: true } : { explicitlyAbsent: true }
        )
      }
    } else {
      throw createError({ statusCode: 403, message: '此格不可編輯' })
    }
  } catch (error: any) {
    if (error?.statusCode) throw error
    if (error?.code === 11000 || error?.code === 'VERSION_CONFLICT') {
      throw createError({ statusCode: 409, message: '此格已被修改，請重新載入' })
    }
    throw error
  }

  if (restoreNull) {
    await FaanJyutCellState.updateOne(
      { lexemeId: lexeme.id, columnId: column.id },
      { $set: { 'status.flags.restoredNull': true, 'status.flags.explicitlyCleared': false } },
      { session },
    )
  }
  const nextVersion = current.version + 1
  await db.collection('faanjyut_cell_history').insertOne(
    {
      ...(args.operationId ? { operationId: args.operationId } : {}),
      lexemeId: lexeme.id,
      columnId: column.id,
      userId: user.id,
      value,
      previousValue: current.value,
      previousState: current.state,
      state,
      version: nextVersion,
      createdAt: now
    },
    { session }
  )

  if (args.emitEvent) {
    await db.collection('faanjyut_events').insertOne(
      {
        type: 'cell.changed',
        payload: {
          lexemeId: lexeme.id,
          columnId: column.id,
          value,
          state,
          previousState: current.state,
          previousValue: current.value,
          version: nextVersion,
          userId: user.id
        },
        createdAt: now,
        expiresAt: new Date(now.getTime() + 86400000)
      },
      { session }
    )
  }

  return {
    changed: true,
    previousState: current.state,
    state,
    value,
    previousValue: current.value,
    version: nextVersion
  }
}
