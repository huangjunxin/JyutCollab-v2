import { z } from 'zod'
import { DIALECT_IDS } from '../../shared/dialects'
import { convertToHongKongTraditional } from './textConversion'

const EntryExamplePatchSchema = z.object({
  text: z.string(),
  jyutping: z.string().optional(),
  translation: z.string().optional(),
  explanation: z.string().optional(),
  scenario: z.string().optional(),
  source: z.enum(['user_generated', 'ai_generated', 'literature', 'media']).optional(),
  isFeatured: z.boolean().optional()
})

export const EntryContentPatchSchema = z.object({
  headword: z.object({
    display: z.string().optional(),
    normalized: z.string().optional(),
    variants: z.array(z.string()).optional()
  }).optional(),
  dialect: z.object({
    name: z.enum(DIALECT_IDS as unknown as [string, ...string[]]),
    regionCode: z.string().optional()
  }).optional(),
  phonetic: z.object({
    original: z.union([z.string(), z.array(z.string())]).optional(),
    jyutping: z.array(z.string()).optional(),
    toneSandhi: z.array(z.string()).optional()
  }).optional(),
  entryType: z.enum(['character', 'word', 'phrase']).optional(),
  senses: z.array(z.object({
    definition: z.string().min(1, '釋義不能為空'),
    label: z.string().optional(),
    examples: z.array(EntryExamplePatchSchema).optional(),
    images: z.array(z.string()).optional(),
    subSenses: z.array(z.object({
      label: z.string(),
      definition: z.string(),
      examples: z.array(EntryExamplePatchSchema).optional()
    })).optional()
  })).optional(),
  theme: z.object({
    level1: z.string().optional(),
    level2: z.string().optional(),
    level3: z.string().optional(),
    level1Id: z.number().optional(),
    level2Id: z.number().optional(),
    level3Id: z.number().optional()
  }).optional(),
  meta: z.object({
    register: z.enum(['', '口語', '書面', '粗俗', '文雅', '中性']).optional(),
    usage: z.string().optional(),
    notes: z.string().optional(),
    etymology: z.string().optional(),
    pos: z.string().optional()
  }).optional(),
  lexemeId: z.string().optional(),
  morphemeRefs: z.array(z.object({
    targetEntryId: z.string().optional(),
    position: z.number().optional(),
    char: z.string().optional(),
    jyutping: z.string().optional(),
    note: z.string().optional()
  })).optional()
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
  'lexemeId',
  'morphemeRefs'
] as const

function mapEntryExample(ex: any) {
  return {
    text: convertToHongKongTraditional(ex.text),
    jyutping: ex.jyutping,
    translation: convertToHongKongTraditional(ex.translation || ''),
    ...(ex.explanation !== undefined ? { explanation: convertToHongKongTraditional(ex.explanation) } : {}),
    scenario: ex.scenario,
    source: ex.source || 'user_generated' as const,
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
    const validSenses = data.senses.filter(
      (s): s is { definition: string; label?: string; examples?: any[]; subSenses?: any[]; images?: string[] } =>
        typeof s.definition === 'string' && s.definition.trim().length > 0
    )
    if (validSenses.length > 0) {
      existingEntry.senses = validSenses.map(sense => ({
        definition: convertToHongKongTraditional(sense.definition.trim()),
        label: sense.label,
        examples: sense.examples?.map(mapEntryExample),
        images: Array.isArray(sense.images) ? sense.images.slice(0, 3) : undefined,
        subSenses: sense.subSenses?.map((sub: any) => ({
          label: sub.label || '',
          definition: convertToHongKongTraditional((sub.definition || '').trim()),
          examples: sub.examples?.map(mapEntryExample)
        }))
      }))
      changedFields.push('senses')
    }
  }

  if (data.theme) {
    existingEntry.theme = {
      ...existingEntry.theme,
      ...data.theme
    }
    changedFields.push('theme')
  }

  if (data.meta) {
    existingEntry.meta = {
      ...existingEntry.meta,
      ...data.meta,
      register: data.meta.register || undefined,
      usage: data.meta.usage ? convertToHongKongTraditional(data.meta.usage) : existingEntry.meta?.usage,
      notes: data.meta.notes ? convertToHongKongTraditional(data.meta.notes) : existingEntry.meta?.notes
    }
    changedFields.push('meta')
  }

  if (data.lexemeId !== undefined && data.lexemeId !== '' && !String(data.lexemeId).startsWith('__unassigned__:')) {
    existingEntry.lexemeId = data.lexemeId
    changedFields.push('lexemeId')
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
