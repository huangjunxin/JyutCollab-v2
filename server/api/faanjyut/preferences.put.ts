import { z } from 'zod'
import { User } from '../../utils/User'
const Preferences = z.object({
  matrixColumns: z.array(z.string()).default([]),
  frozenColumnIds: z.array(z.string()).default([]),
  widths: z.record(z.string(), z.number().min(40).max(1000)).default({}),
  presets: z
    .array(
      z.object({
        id: z.string(),
        name: z.string().max(100),
        columnIds: z.array(z.string()),
        frozenColumnIds: z.array(z.string()).default([]),
      }),
    )
    .max(100)
    .default([]),
  currentPresetId: z.string().nullable().optional(),
})
export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user) throw createError({ statusCode: 401, message: '請先登錄' })
  const data = Preferences.parse(await readBody(event))
  await connectDB()
  await User.updateOne(
    { _id: user.id },
    {
      $set: {
        faanjyutWorkspacePreferences: data,
        faanjyutMatrixColumns: data.matrixColumns,
      },
    },
  )
  return { success: true, data }
})
