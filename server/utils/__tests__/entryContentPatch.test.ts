import { describe, expect, it } from 'vitest'
import {
  EntryContentPatchSchema,
  applyEntryContentPatch,
  entryContentSnapshot,
  getChangedContentFields
} from '../entryContentPatch'

function baseEntry(): Record<string, any> {
  return {
    id: 'entry-1',
    status: 'approved',
    headword: { display: '旧词', normalized: '旧词', isPlaceholder: false, variants: [] },
    dialect: { name: 'guangzhou' },
    phonetic: { jyutping: ['gau6'] },
    entryType: 'word',
    senses: [{ definition: '旧释义' }],
    theme: { level3Id: 60 },
    meta: { usage: '旧用法', notes: '旧备注' },
    lexemeId: 'lex-1',
    morphemeRefs: []
  }
}

describe('entryContentPatch', () => {
  it('normalizes patched fields to Hong Kong Traditional and preserves untouched fields', () => {
    const entry = baseEntry()
    const changedFields = applyEntryContentPatch(entry, {
      headword: { display: '测试' },
      senses: [{ definition: '测试释义', examples: [{ text: '例句' }] }]
    })

    expect(changedFields).toEqual(['headword', 'senses'])
    expect(entry.headword.display).toBe('測試')
    expect(entry.headword.normalized).toBe('測試')
    expect(entry.senses[0].definition).toBe('測試釋義')
    expect(entry.dialect).toEqual({ name: 'guangzhou' })
    expect(entry.lexemeId).toBe('lex-1')
  })

  it('keeps existing meta fields not present in the patch', () => {
    const entry = baseEntry()
    applyEntryContentPatch(entry, { meta: { register: '口語' } })

    expect(entry.meta.register).toBe('口語')
    expect(entry.meta.usage).toBe('旧用法')
    expect(entry.meta.notes).toBe('旧备注')
  })

  it('computes content diffs only over revision content fields', () => {
    const entry = baseEntry()
    const before = entryContentSnapshot(entry)
    const proposal = {
      ...entry,
      senses: [{ definition: '新释义' }],
      status: 'pending_review',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }
    const after = entryContentSnapshot(proposal)

    expect(getChangedContentFields(before, after)).toEqual(['senses'])
    expect(after).not.toHaveProperty('status')
    expect(after).not.toHaveProperty('updatedAt')
    expect(getChangedContentFields(before, entryContentSnapshot(baseEntry()))).toEqual([])
  })

  it('preserves example metadata when patching senses', () => {
    const entry = baseEntry()
    const parsed = EntryContentPatchSchema.parse({
      senses: [{
        definition: '測試釋義',
        examples: [{
          text: '例句',
          explanation: '舊時用法',
          source: 'literature',
          isFeatured: true
        }]
      }]
    })
    applyEntryContentPatch(entry, parsed)

    expect(entry.senses[0].examples[0]).toMatchObject({
      text: '例句',
      explanation: '舊時用法',
      source: 'literature',
      isFeatured: true
    })
  })
})
