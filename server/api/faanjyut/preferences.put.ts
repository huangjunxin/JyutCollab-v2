import { z } from 'zod'
import { User } from '../../utils/User'
import { parseFaanjyutInput } from '../../utils/faanjyut/http'

const MAX_COLUMNS = 250
const MAX_FROZEN_COLUMNS = 50
const MAX_WIDTH_KEYS = 250

const Preferences = z.object({
  matrixColumns: z.array(z.string().max(128)).max(MAX_COLUMNS).default([]),
  frozenColumnIds: z.array(z.string().max(128)).max(MAX_FROZEN_COLUMNS).default([]),
  widths: z
    .record(z.string().max(128), z.number().min(40).max(1000))
    .refine((obj) => Object.keys(obj).length <= MAX_WIDTH_KEYS, `欄寬設定最多 ${MAX_WIDTH_KEYS} 項`)
    .default({}),
  presets: z
    .array(
      z.object({
        id: z.string().max(128),
        name: z.string().max(100),
        columnIds: z.array(z.string().max(128)).max(MAX_COLUMNS),
        frozenColumnIds: z.array(z.string().max(128)).max(MAX_FROZEN_COLUMNS).default([]),
        density: z.enum(['ultra', 'compact', 'standard', 'comfortable']).optional(),
        filters: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .max(100)
    .default([]),
  currentPresetId: z.string().max(128).nullable().optional(),
  density: z.enum(['ultra', 'compact', 'standard', 'comfortable']).default('compact'),
  showGroupHeaders: z.boolean().default(true),
})

export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user) throw createError({ statusCode: 401, message: '請先登錄' })
  const data = parseFaanjyutInput(Preferences, await readBody(event))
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
  return null
})
