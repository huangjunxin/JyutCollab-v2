import { User } from '../../utils/User'
export default defineEventHandler(async (event) => {
  const user = event.context.auth
  if (!user) throw createError({ statusCode: 401, message: '請先登錄' })
  await connectDB()
  const doc = await User.findById(user.id).lean()
  const data = (doc as any)?.faanjyutWorkspacePreferences ?? {
    matrixColumns: doc?.faanjyutMatrixColumns ?? [],
    frozenColumnIds: [],
    widths: {},
    presets: [],
    currentPresetId: null,
  }
  return { success: true, data }
})
