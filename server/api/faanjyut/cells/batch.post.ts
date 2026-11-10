export default defineEventHandler(() => {
  throw createError({
    statusCode: 410,
    message: '請從泛粵字表取得編輯權後儲存',
  })
})
