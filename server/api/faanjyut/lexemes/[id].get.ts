/**
 * 泛粵字表詞條詳情聚合（FaanjyutV1Design §7、§12 API 面清單）。
 */
import { workspaceColumnLabel } from '../../../utils/faanjyut/workspace'
import mongoose from 'mongoose'
import { assembleLexemeDetail } from '../../../utils/faanjyut/lexeme-detail'
import { checkWriteFlag } from '../../../utils/faanjyut/cells'
import { cellStateId } from '../../../utils/faanjyut/stable-id'
import { Lexeme } from '../../../utils/Lexeme'
import { Entry } from '../../../utils/Entry'
import { ExternalEtymon } from '../../../utils/ExternalEtymon'
import { FaanJyutColumn } from '../../../utils/FaanJyutColumn'
import { FaanJyutCellState } from '../../../utils/FaanJyutCellState'
import { FaanJyutComment } from '../../../utils/FaanJyutComment'
import { FaanJyutLink } from '../../../utils/FaanJyutLink'
import { EditHistory } from '../../../utils/EditHistory'

export default defineEventHandler(async (event) => {
  try {
    await connectDB()

    const id = getRouterParam(event, 'id')
    if (!id) {
      throw createError({
        statusCode: 400,
        message: '缺少詞條ID'
      })
    }

    const lexeme = await Lexeme.findOne({ id, 'meta.sourceBook': 'faanjyut' }).lean()
    if (!lexeme) {
      throw createError({
        statusCode: 404,
        message: '詞條不存在'
      })
    }

    const [allActiveColumns, cells, entries, etymons, links] = await Promise.all([
      FaanJyutColumn.find({ sourceBook: 'faanjyut', status: 'active' })
        .select('id label fullName displayLabel shortLabel sourceRole sourceColumnLetter dialectId languageCode regionCode order style status')
        .lean(),
      FaanJyutCellState.find({ lexemeId: id })
        .select('id columnId raw status projection source')
        .lean(),
      Entry.find({ lexemeId: id, sourceBook: 'faanjyut' })
        .select('_id id dialect headword phonetic senses')
        .lean(),
      ExternalEtymon.find({ lexemeId: id, 'meta.sourceBook': 'faanjyut', 'meta.softDeleted': { $ne: true } })
        .select('_id id languageCode scriptForm raw phonetic gloss sourceType sourceDetail note meta')
        .lean(),
      FaanJyutLink.find({ fromLexemeId: id })
        .select('id fromLexemeId toLexemeId targetKey targetRaw type rawSource rawLabel rawValue status')
        .lean()
    ])

    const readingColumns = allActiveColumns.filter((col: any) => col.sourceRole === 'domestic' || col.sourceRole === 'external')
    const columnLabelById = new Map(allActiveColumns.map(col => [col.id, workspaceColumnLabel(col)]))

    const linkTargetIds = [...new Set(
      links
        .map((link: any) => link.toLexemeId)
        .filter((value): value is string => Boolean(value))
    )]
    const targetLexemes = linkTargetIds.length
      ? await Lexeme.find({ id: { $in: linkTargetIds }, 'meta.sourceBook': 'faanjyut' })
          .select('id meta.sourceKey meta.representativeChar')
          .lean()
      : []
    const targetLexemeById = new Map(targetLexemes.map((target: any) => [target.id, target]))
    const enrichedLinks = links.map((link: any) => {
      const target = link.toLexemeId ? targetLexemeById.get(link.toLexemeId) : undefined
      return {
        ...link,
        targetLexeme: target
          ? {
              id: target.id,
              sourceKey: target.meta?.sourceKey ?? null,
              representativeChar: target.meta?.representativeChar ?? null
            }
          : null
      }
    })

    // 批注：按現有 CellState + 全量 active 列預計算的 cellStateId 查詢，避免漏查無 CellState 的格批注
    const cellIds = [...new Set([
      ...cells.map((cell: any) => cell.id),
      ...allActiveColumns.map((col: any) => cellStateId(id, col.id))
    ])]
    const etymonIds = etymons.map((etymon: any) => etymon.id)
    const comments = await FaanJyutComment.find({
      deletedAt: null,
      $or: [
        { targetType: 'lexeme', targetId: id },
        ...(cellIds.length ? [{ targetType: 'cell', targetId: { $in: cellIds } }] : []),
        ...(etymonIds.length ? [{ targetType: 'externalEtymon', targetId: { $in: etymonIds } }] : [])
      ]
    }).lean()

    // 編輯歷史：聚合 Entry、ExternalEtymon、元數據列 EditHistory 以及 faanjyut_cell_history
    const historyEntryIds = [
      ...entries.map((entry: any) => entry._id?.toString?.() ?? entry._id),
      ...etymons.map((etymon: any) => etymon._id?.toString?.() ?? etymon._id),
      ...allActiveColumns.map((col: any) => `faanjyut:${id}:${col.id}`)
    ].filter((value: unknown): value is string => typeof value === 'string' && value.length > 0)

    const [editHistories, cellHistories] = await Promise.all([
      historyEntryIds.length
        ? EditHistory.find({ entryId: { $in: historyEntryIds } }).sort({ createdAt: -1 }).limit(200).lean()
        : Promise.resolve([]),
      mongoose.connection.db
        ? mongoose.connection.db
            .collection<any>('faanjyut_cell_history')
            .find({ lexemeId: id })
            .sort({ createdAt: -1 })
            .limit(200)
            .toArray()
        : Promise.resolve([])
    ])

    // 僅補充 EditHistory 未覆蓋的格變更（如已刪 Entry 的格清空、新建初始格等）
    const existingHistoryKeys = new Set(
      editHistories.map((h: any) => {
        const ts = h.createdAt ? Math.floor(new Date(h.createdAt).getTime() / 2000) : 0
        return `${h.userId}:${ts}`
      })
    )
    const supplementaryHistories = cellHistories
      .filter((ch: any) => {
        const ts = ch.createdAt ? Math.floor(new Date(ch.createdAt).getTime() / 2000) : 0
        return !existingHistoryKeys.has(`${ch.userId}:${ts}`)
      })
      .map((ch: any) => ({
        _id: String(ch._id),
        entryId: `faanjyut:${ch.lexemeId}:${ch.columnId}`,
        userId: String(ch.userId ?? ''),
        action: ch.previousValue ? (ch.value ? 'update' : 'delete') : 'create',
        changedFields: [columnLabelById.get(ch.columnId) ?? ch.columnId],
        beforeSnapshot: { value: ch.previousValue ?? '' },
        afterSnapshot: { value: ch.value ?? '' },
        createdAt: ch.createdAt
      }))

    const data = assembleLexemeDetail({
      lexeme,
      columns: readingColumns.map((column: any) => ({ ...column, label: column.fullName || column.label, style: column.style ? { ...column.style } : null })),
      allColumns: allActiveColumns.map((column: any) => ({ ...column, style: column.style ? { ...column.style } : null })),
      cells,
      entries: entries.map((entry: any) => ({
        ...entry,
        headword: entry.headword ? { ...entry.headword } : null,
        phonetic: entry.phonetic ? { ...entry.phonetic } : null,
        senses: entry.senses?.map((sense: any) => ({ ...sense }))
      })),
      etymons,
      links: enrichedLinks,
      comments,
      histories: [...editHistories, ...supplementaryHistories] as any
    })

    const config = useRuntimeConfig(event)
    const writeEnabled = !checkWriteFlag(config)

    return { success: true, data, writeEnabled, access: event.context.auth?.faanjyut?.items }
  } catch (error: any) {
    console.error('Get faanjyut lexeme detail error:', error?.message ?? error)
    if (error?.statusCode) throw error
    throw createError({
      statusCode: 500,
      message: '獲取詞條詳情失敗'
    })
  }
})
