import { createError } from 'h3'
import type { z } from 'zod'
import { formatZodErrorToMessage } from '../validation'

export function parseFaanjyutInput<T>(
  schema: z.ZodType<T>,
  input: unknown,
  fieldLabels?: Record<string, string>,
): T {
  const result = schema.safeParse(input)
  if (!result.success) {
    throw createError({
      statusCode: 400,
      message: formatZodErrorToMessage(result.error, fieldLabels),
    })
  }
  return result.data
}
