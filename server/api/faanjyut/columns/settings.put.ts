import mongoose from 'mongoose'
import { z } from 'zod'
import { FaanJyutColumn } from '../../../utils/FaanJyutColumn'
import { FAANJYUT_SOURCE_BOOK } from '../../../../shared/faanjyut'
import { workspaceColumns } from '../../../utils/faanjyut/workspace'
const Body = z.object({
  columns: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().trim().min(1).max(100).optional(),
        shortLabel: z.string().max(100).optional(),
        style: z
          .object({
            color: z.string().optional(),
            defaultTextColor: z.string().optional(),
          })
          .optional(),
      }),
    )
    .max(300),
})
export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user || user.role !== 'admin')
    throw createError({ statusCode: 403, message: '需要管理員權限' })
  const { columns } = Body.parse(await readBody(event))
  await connectDB()
  const session = await mongoose.connection.startSession()
  try {
    await session.withTransaction(async () => {
      for (const { id, ...changes } of columns)
        await FaanJyutColumn.updateOne(
          { id, sourceBook: FAANJYUT_SOURCE_BOOK },
          { $set: { ...changes, updatedBy: user.id } },
          { session },
        )
      const now = new Date()
      await mongoose.connection
        .db!.collection('faanjyut_events')
        .insertOne(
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
