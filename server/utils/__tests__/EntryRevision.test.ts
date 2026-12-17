import { describe, expect, it } from 'vitest'
import { EntryRevision } from '../EntryRevision'

describe('EntryRevision model', () => {
  it('allows at most one pending revision per entry', () => {
    const indexes = EntryRevision.schema.indexes() as Array<[Record<string, unknown>, Record<string, unknown>?]>
    const pendingIndex = indexes.find(([fields, options]) =>
      fields.entryId === 1 && options?.unique && options?.partialFilterExpression
    )

    expect(pendingIndex?.[1]?.partialFilterExpression).toEqual({ status: 'pending' })
  })
})
