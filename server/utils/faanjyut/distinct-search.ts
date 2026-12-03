import type { Model } from 'mongoose'

export async function boundedDistinctIds(
  model: Model<any>,
  match: Record<string, unknown>,
  field: string,
  limit: number,
): Promise<string[]> {
  const ids = new Set<string>()
  const cursor = model.aggregate<{ value: unknown }>([
    { $match: match },
    { $project: { _id: 0, value: `$${field}` } },
  ]).cursor({ batchSize: 500 })
  for await (const row of cursor) {
    if (typeof row.value === 'string' && row.value) ids.add(row.value)
    if (ids.size >= limit) break
  }
  return [...ids]
}
