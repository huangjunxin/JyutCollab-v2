import { describe, expect, it } from 'vitest'
import { computeEntryDiff, extractDiffFields, formatDiffValue } from '../entryDiff'

describe('entryDiff', () => {
  it('reports nested modifications and newly added fields', () => {
    const changes = computeEntryDiff(
      { senses: [{ definition: '舊釋義' }], headword: { display: '舊詞' } },
      { senses: [{ definition: '新釋義' }], headword: { display: '舊詞', variants: ['異形'] } }
    )

    expect(changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'senses[0].definition', type: 'modified', oldValue: '舊釋義', newValue: '新釋義' }),
      expect.objectContaining({ path: 'headword.variants', type: 'added', newValue: ['異形'] })
    ]))
    expect(extractDiffFields(changes).sort()).toEqual(['headword', 'senses'])
  })

  it('formats objects as readable JSON', () => {
    expect(formatDiffValue({ a: 1 })).toContain('"a": 1')
    expect(formatDiffValue('文字')).toBe('文字')
  })
})
