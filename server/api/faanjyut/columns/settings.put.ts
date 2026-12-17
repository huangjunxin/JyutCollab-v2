import mongoose from 'mongoose'
import { z } from 'zod'
import { FaanJyutColumn } from '../../../utils/FaanJyutColumn'
import { FAANJYUT_SOURCE_BOOK } from '../../../../shared/faanjyut'
import { may } from '../../../../shared/faanjyut-access'
import { workspaceCanEdit, workspaceColumns } from '../../../utils/faanjyut/workspace'
import { checkWriteFlag } from '../../../utils/faanjyut/cells'
import { parseFaanjyutInput } from '../../../utils/faanjyut/http'

const hexColorSchema = z
  .string()
  .trim()
  .regex(/^$|^(#?[0-9a-fA-F]{3}|#?[0-9a-fA-F]{6})$/, '顏色格式須為 RGB 或 RRGGBB 十六進制')

const Body = z.object({
  columns: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().trim().min(1).max(100).optional(),
        displayLabel: z.string().trim().max(100).optional(),
        defaultWidth: z.number().int().min(32).max(640).optional(),
        shortLabel: z.string().max(100).optional(),
        fullName: z.string().max(200).optional(),
        note: z.string().max(10000).optional(),
        style: z
          .object({
            color: hexColorSchema.optional(),
            defaultTextColor: hexColorSchema.optional(),
          })
          .optional(),
      }),
    )
    .min(1).max(300),
})

export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user) throw createError({ statusCode: 401, message: '請先登錄' })
  const flagError = checkWriteFlag(useRuntimeConfig(event))
  if (flagError) throw createError({ statusCode: 503, message: flagError })

  const { columns } = parseFaanjyutInput(Body, await readBody(event))
  await connectDB()
  const session = await mongoose.connection.startSession()
  try {
    await session.withTransaction(async () => {
      const docs = await FaanJyutColumn.find({
        sourceBook: FAANJYUT_SOURCE_BOOK, status: 'active', id: { $in: columns.map(c => c.id) },
      }).session(session).lean()
      const byId = new Map(docs.map(doc => [doc.id, doc]))
      for (const { id, note, ...settings } of columns) {
        const column = byId.get(id)
        if (!column) throw createError({ statusCode: 404, message: '找不到此列' })
        if (!may(user, 'columns') && (!may(user, 'notation') || Object.keys(settings).length || note === undefined || !['domestic', 'external'].includes(column.sourceRole) || !workspaceCanEdit(column, user))) {
          throw createError({ statusCode: 403, message: '沒有權限修改此列設置' })
        }
        const { label, displayLabel, shortLabel, fullName, style, defaultWidth } = settings
        const $set: Record<string, unknown> = { updatedBy: user.id }
        if (defaultWidth !== undefined) $set.defaultWidth = defaultWidth
        if (label !== undefined) $set.label = label
        if (displayLabel !== undefined) $set.displayLabel = displayLabel
        if (shortLabel !== undefined) $set.shortLabel = shortLabel
        if (fullName !== undefined) $set.fullName = fullName
        if (note !== undefined) $set['sourceMeta.note'] = note
        if (style?.color !== undefined) $set['style.color'] = style.color
        if (style?.defaultTextColor !== undefined) {
          $set['style.defaultTextColor'] = style.defaultTextColor
        }
        await FaanJyutColumn.updateOne(
          { id, sourceBook: FAANJYUT_SOURCE_BOOK },
          { $set },
          { session },
        )
      }
      const now = new Date()
      await mongoose.connection.db!.collection('faanjyut_events').insertOne(
        {
          type: 'columns.changed',
          payload: {},
          createdAt: now,
          expiresAt: new Date(now.getTime() + 86400000),
        },
        { session },
      )
    })
  } finally {
    await session.endSession()
  }
  const docs = await FaanJyutColumn.find({
    sourceBook: FAANJYUT_SOURCE_BOOK,
    status: 'active',
  })
    .sort({ 'order.originalOrder': 1 })
    .lean()
  return { success: true, data: { columns: workspaceColumns(docs, user) } }
})
