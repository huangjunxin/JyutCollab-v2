import { z } from 'zod'
import { DIALECT_IDS } from '../../shared/dialects'
import { convertToHongKongTraditional } from './textConversion'

const ExampleUpdateSchema = z.object({
  text: z.string().max(500),
  jyutping: z.string().max(500).optional(),
  translation: z.string().max(500).optional(),
  explanation: z.string().max(1000).optional(),
  scenario: z.string().max(200).optional(),
  source: z.enum(['user_generated', 'ai_generated', 'literature', 'media']).optional(),
  isFeatured: z.boolean().optional()
})

export const EntryContentPatchSchema = z.object({
  headword: z.object({
    display: z.string().max(200).optional(),
    normalized: z.string().max(200).optional(),
    variants: z.array(z.string().max(200)).max(30).optional()
  }).optional(),
  dialect: z.object({
    name: z.enum(DIALECT_IDS as unknown as [string, ...string[]]),
    regionCode: z.string().max(50).optional()
  }).optional(),
  phonetic: z.object({
    original: z.union([z.string().max(200), z.array(z.string().max(200)).max(20)]).optional(),
    jyutping: z.array(z.string().max(200)).max(20).optional(),
    toneSandhi: z.array(z.string().max(200)).max(20).optional()
  }).optional(),
  entryType: z.enum(['character', 'word', 'phrase']).optional(),
  senses: z.array(z.object({
    definition: z.string().min(1, '釋義不能為空').max(2000),
    label: z.string().max(100).optional(),
    examples: z.array(ExampleUpdateSchema).max(20).optional(),
    images: z.array(z.string().max(300)).max(3).optional(),
    subSenses: z.array(z.object({
      label: z.string().max(100),
      definition: z.string().max(2000),
      examples: z.array(ExampleUpdateSchema).max(20).optional()
    })).max(20).optional()
  })).max(30).optional(),
  theme: z.object({
    level1: z.string().max(100).optional(),
    level2: z.string().max(100).optional(),
    level3: z.string().max(100).optional(),
    level1Id: z.number().optional(),
    level2Id: z.number().optional(),
    level3Id: z.number().optional()
  }).optional(),
  meta: z.object({
    register: z.enum(['', '口語', '書面', '粗俗', '文雅', '中性']).optional(),
    usage: z.string().max(2000).optional(),
    notes: z.string().max(2000).optional(),
    etymology: z.string().max(2000).optional(),
    pos: z.string().max(100).optional()
  }).optional(),
  lexemeId: z.string().max(64).optional(),
  morphemeRefs: z.array(z.object({
    targetEntryId: z.string().max(64).optional(),
    position: z.number().int().min(0).max(200).optional(),
    char: z.string().max(20).optional(),
    jyutping: z.string().max(100).optional(),
    note: z.string().max(500).optional()
  })).max(30).optional()
})

export type EntryContentPatch = z.infer<typeof EntryContentPatchSchema>

export const REVISION_CONTENT_FIELDS = [
  'headword',
  'dialect',
  'phonetic',
  'entryType',
  'senses',
  'theme',
  'meta',
  'morphemeRefs'
] as const

function mapExample(ex: z.infer<typeof ExampleUpdateSchema>) {
  return {
    text: convertToHongKongTraditional(ex.text),
    jyutping: ex.jyutping,
    translation: ex.translation !== undefined ? convertToHongKongTraditional(ex.translation) : '',
    explanation: ex.explanation !== undefined ? convertToHongKongTraditional(ex.explanation) : undefined,
    scenario: ex.scenario !== undefined ? convertToHongKongTraditional(ex.scenario) : undefined,
    source: ex.source || ('user_generated' as const),
    ...(ex.isFeatured !== undefined ? { isFeatured: ex.isFeatured } : {})
  }
}

export function applyEntryContentPatch(existingEntry: any, data: EntryContentPatch): string[] {
  const changedFields: string[] = []

  if (data.headword) {
    const displayRaw = data.headword.display ?? existingEntry.headword?.display ?? ''
    const displayText = convertToHongKongTraditional(displayRaw)

    let variants: string[] = existingEntry.headword?.variants ?? []
    if (Array.isArray(data.headword.variants)) {
      variants = data.headword.variants.map(v => convertToHongKongTraditional(v))
    }

    existingEntry.headword = {
      display: displayText,
      normalized: convertToHongKongTraditional(data.headword.normalized || displayText),
      isPlaceholder: displayText.includes('□'),
      variants
    }
    changedFields.push('headword')
  }

  if (data.dialect) {
    existingEntry.dialect = data.dialect
    changedFields.push('dialect')
  }

  if (data.phonetic) {
    existingEntry.phonetic = data.phonetic
    changedFields.push('phonetic')
  }

  if (data.entryType) {
    existingEntry.entryType = data.entryType
    changedFields.push('entryType')
  }

  if (data.senses) {
    const validSenses = data.senses.filter(s => typeof s.definition === 'string' && s.definition.trim().length > 0)
    if (validSenses.length > 0) {
      existingEntry.senses = validSenses.map(sense => ({
        definition: convertToHongKongTraditional(sense.definition.trim()),
        label: sense.label,
        examples: sense.examples?.map(mapExample),
        images: Array.isArray(sense.images) ? sense.images.slice(0, 3) : undefined,
        subSenses: sense.subSenses?.map(sub => ({
          label: sub.label || '',
          definition: convertToHongKongTraditional((sub.definition || '').trim()),
          examples: sub.examples?.map(mapExample)
        }))
      }))
      changedFields.push('senses')
    }
  }

  if (data.theme) {
    const existingTheme = (existingEntry.theme as any)?.toObject?.() ?? { ...(existingEntry.theme || {}) }
    existingEntry.theme = {
      ...existingTheme,
      ...data.theme
    }
    changedFields.push('theme')
  }

  if (data.meta) {
    const existingMeta = (existingEntry.meta as any)?.toObject?.() ?? { ...(existingEntry.meta || {}) }
    const nextMeta: Record<string, any> = { ...existingMeta }
    if ('register' in data.meta) {
      nextMeta.register = data.meta.register || undefined
    }
    if (data.meta.usage !== undefined) {
      nextMeta.usage = data.meta.usage ? convertToHongKongTraditional(data.meta.usage) : ''
    }
    if (data.meta.notes !== undefined) {
      nextMeta.notes = data.meta.notes ? convertToHongKongTraditional(data.meta.notes) : ''
    }
    if (data.meta.etymology !== undefined) {
      nextMeta.etymology = data.meta.etymology
    }
    if (data.meta.pos !== undefined) {
      nextMeta.pos = data.meta.pos
    }
    existingEntry.meta = nextMeta
    changedFields.push('meta')
  }

  if (data.morphemeRefs !== undefined) {
    existingEntry.morphemeRefs = Array.isArray(data.morphemeRefs) ? data.morphemeRefs : []
    changedFields.push('morphemeRefs')
  }

  return changedFields
}

export function entryContentSnapshot(entry: any): Record<string, any> {
  const plain = typeof entry?.toObject === 'function' ? entry.toObject() : entry
  const snapshot: Record<string, any> = {}
  for (const field of REVISION_CONTENT_FIELDS) {
    if (plain?.[field] !== undefined) {
      snapshot[field] = JSON.parse(JSON.stringify(plain[field]))
    }
  }
  return snapshot
}

export function getChangedContentFields(before: Record<string, any>, after: Record<string, any>): string[] {
  return REVISION_CONTENT_FIELDS.filter(field =>
    JSON.stringify(before?.[field]) !== JSON.stringify(after?.[field])
  )
}

export function applyProposedContent(entry: any, proposedData: Record<string, any>) {
  for (const field of REVISION_CONTENT_FIELDS) {
    if (proposedData[field] !== undefined) {
      entry.set(field, proposedData[field])
    }
  }
}
