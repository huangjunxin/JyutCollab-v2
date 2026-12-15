import categories from '../../../shared/faanjyut-categories.json'
export default defineEventHandler((event) => {
  if (!event.context.auth)
    throw createError({ statusCode: 401, message: '請先登錄' })
  const options: Array<{
    value: string
    label: string
    level: 1 | 2 | 3
    parentValue?: string
  }> = []
  for (const top of categories) {
    options.push({ value: top.value, label: top.value, level: 1 })
    for (const mid of top.children) {
      options.push({
        value: mid.value,
        label: [top.value, mid.value].join(' › '),
        level: 2,
        parentValue: top.value,
      })
      for (const leaf of mid.children)
        options.push({
          value: leaf,
          label: [top.value, mid.value, leaf].join(' › '),
          level: 3,
          parentValue: mid.value,
        })
    }
  }
  return { success: true, data: { options } }
})
