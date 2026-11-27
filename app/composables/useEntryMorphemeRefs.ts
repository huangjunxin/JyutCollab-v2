import { ref } from 'vue'
import type { Entry } from '~/types'
import type { ReferenceHelperEventPayload } from '~/composables/useReferenceHelperTracking'

export type MorphemeSearchResult = {
  id: string
  headword: string
  jyutping: string
  definition: string
  dialect: string
  entryType: string
}

export type UnlinkedMorphemeCandidate = {
  position: number
  char: string
  jyutping: string
  note: string
}

export interface UseEntryMorphemeRefsOptions {
  onReferenceHelperEvent?: (payload: ReferenceHelperEventPayload) => Promise<string | null> | string | null
}

/**
 * 在 Unicode 碼點陣列中查找子串出現的字序下標（支援 CJK Ext-B+ 輔助平面漢字）。
 */
function findCodePointIndex(headword: string, target: string): number | undefined {
  if (!headword || !target) return undefined
  const headChars = Array.from(headword)
  const targetChars = Array.from(target)
  if (targetChars.length === 0 || targetChars.length > headChars.length) return undefined

  for (let i = 0; i <= headChars.length - targetChars.length; i++) {
    let matched = true
    for (let j = 0; j < targetChars.length; j++) {
      if (headChars[i + j] !== targetChars[j]) {
        matched = false
        break
      }
    }
    if (matched) return i
  }
  return undefined
}

export function useEntryMorphemeRefs(getEntryIdString: (entry: Entry) => string, options: UseEntryMorphemeRefsOptions = {}) {
  const { onReferenceHelperEvent } = options
  const toast = useToast()
  const morphemeSearchModalOpen = ref(false)
  const morphemeSearchTargetEntry = ref<Entry | null>(null)
  const morphemeSearchResults = ref<MorphemeSearchResult[]>([])
  const morphemeSearchLoading = ref(false)
  const unlinkedMorphemeEntryId = ref<string | null>(null)
  const unlinkedMorphemeCandidates = ref<UnlinkedMorphemeCandidate[]>([])

  function getTrackingEntryId(entry: Entry): string | undefined {
    return (entry as any)._isNew ? undefined : getEntryIdString(entry)
  }

  function logReferenceHelperEvent(payload: ReferenceHelperEventPayload) {
    void onReferenceHelperEvent?.(payload)
  }

  function openUnlinkedMorphemeForm(entry: Entry) {
    unlinkedMorphemeEntryId.value = getEntryIdString(entry)
    const headword = entry.headword?.display || entry.text || ''
    const rawJyutping = entry.phonetic?.jyutping
    let syllables: string[] = []
    if (Array.isArray(rawJyutping)) {
      syllables = rawJyutping.join(' ').split(/\s+/).filter(Boolean)
    } else if (typeof rawJyutping === 'string') {
      syllables = (rawJyutping as string).split(/\s+/).filter(Boolean)
    }
    const existingPositions = new Set((entry.morphemeRefs || []).map((r: any) => r.position))
    const chars = Array.from(headword)
    const candidates: UnlinkedMorphemeCandidate[] = []
    for (let i = 0; i < chars.length; i++) {
      if (existingPositions.has(i)) continue
      const char = chars[i]
      if (!char || char === '□') continue
      candidates.push({ position: i, char, jyutping: syllables[i] ?? '', note: '' })
    }
    unlinkedMorphemeCandidates.value = candidates
  }

  function confirmUnlinkedMorphemeRefs(entry: Entry) {
    const list = entry.morphemeRefs ? [...entry.morphemeRefs] : []
    for (const cand of unlinkedMorphemeCandidates.value) {
      list.push({
        position: cand.position,
        char: cand.char,
        jyutping: (cand.jyutping || '').trim() || undefined,
        note: (cand.note || '').trim() || undefined
      })
    }
    ;(entry as any).morphemeRefs = list
    entry._isDirty = true
    logReferenceHelperEvent({
      entryId: getTrackingEntryId(entry),
      clientEntryKey: getEntryIdString(entry),
      helperType: 'morpheme_unlinked',
      sourceProvider: 'morpheme',
      field: 'morphemeRefs',
      resultCount: unlinkedMorphemeCandidates.value.length,
      acceptedContent: unlinkedMorphemeCandidates.value.map(candidate => ({
        position: candidate.position,
        char: candidate.char,
        jyutping: candidate.jyutping,
        note: candidate.note
      })),
      userAction: 'accepted'
    })
    closeUnlinkedMorphemeForm()
  }

  function closeUnlinkedMorphemeForm() {
    unlinkedMorphemeEntryId.value = null
    unlinkedMorphemeCandidates.value = []
  }

  function openMorphemeSearch(entry: Entry) {
    morphemeSearchTargetEntry.value = entry
    morphemeSearchModalOpen.value = true
    searchMorphemes(entry)
  }

  async function searchMorphemes(entry: Entry, searchText = '') {
    morphemeSearchLoading.value = true
    morphemeSearchResults.value = []
    try {
      const query: Record<string, string> = {}
      const trimmedSearch = searchText.trim()
      if (trimmedSearch) {
        if (/\p{Script=Han}/u.test(trimmedSearch)) {
          query.headword = trimmedSearch
        } else {
          query.jyutping = trimmedSearch
          query.definition = trimmedSearch
        }
      } else if (entry.headword?.display) query.headword = entry.headword.display
      if (entry.dialect?.name) query.dialect = entry.dialect.name
      if (!trimmedSearch && entry.phonetic?.jyutping?.length) query.jyutping = entry.phonetic.jyutping.join(' ')
      if (!trimmedSearch && entry.senses?.[0]?.definition) query.definition = entry.senses[0].definition
      const response = await $fetch<{ success: boolean; data: Array<any> }>('/api/entries/search-morphemes', { query })
      if (response.success && Array.isArray(response.data)) {
        morphemeSearchResults.value = response.data
        logReferenceHelperEvent({
          entryId: getTrackingEntryId(entry),
          clientEntryKey: getEntryIdString(entry),
          helperType: 'morpheme_search',
          sourceProvider: 'morpheme',
          field: 'morphemeRefs',
          query: trimmedSearch || query.headword,
          resultCount: response.data.length,
          suggestedContent: response.data.slice(0, 5).map(item => ({
            id: item.id,
            headword: item.headword,
            jyutping: item.jyutping,
            dialect: item.dialect
          }))
        })
      }
    } catch (e: any) {
      console.error('Failed to search morphemes:', e)
      toast.add({ title: e?.data?.message || e?.message || '搜索詞素失敗', color: 'error' })
    } finally {
      morphemeSearchLoading.value = false
    }
  }

  function addMorphemeRef(targetEntryId: string, morphemeEntry: { headword: string; jyutping: string }) {
    const entry = morphemeSearchTargetEntry.value
    if (!entry) return
    const refs = entry.morphemeRefs ?? []
    if (!entry.morphemeRefs) entry.morphemeRefs = refs
    if (refs.some((r: any) => r.targetEntryId === targetEntryId)) {
      toast.add({ title: '該詞素已引用', color: 'warning' })
      return
    }
    const headword = entry.headword?.display || ''
    const char = morphemeEntry.headword
    const position = findCodePointIndex(headword, char)
    refs.push({
      targetEntryId,
      position,
      char: morphemeEntry.headword,
      jyutping: morphemeEntry.jyutping || undefined
    })
    entry._isDirty = true
    logReferenceHelperEvent({
      entryId: getTrackingEntryId(entry),
      clientEntryKey: getEntryIdString(entry),
      helperType: 'morpheme_linked',
      sourceProvider: 'morpheme',
      field: 'morphemeRefs',
      sourceEntryId: targetEntryId,
      acceptedContent: {
        targetEntryId,
        position,
        char: morphemeEntry.headword,
        jyutping: morphemeEntry.jyutping || undefined
      },
      userAction: 'accepted'
    })
    morphemeSearchModalOpen.value = false
  }

  function removeMorphemeRef(entry: Entry, refIdx: number) {
    if (!entry.morphemeRefs || refIdx < 0 || refIdx >= entry.morphemeRefs.length) return
    const removed = entry.morphemeRefs[refIdx]
    entry.morphemeRefs.splice(refIdx, 1)
    entry._isDirty = true
    logReferenceHelperEvent({
      entryId: getTrackingEntryId(entry),
      clientEntryKey: getEntryIdString(entry),
      helperType: removed?.targetEntryId ? 'morpheme_linked' : 'morpheme_unlinked',
      sourceProvider: 'morpheme',
      field: 'morphemeRefs',
      sourceEntryId: removed?.targetEntryId,
      finalContent: {
        removed,
        morphemeRefs: entry.morphemeRefs
      },
      userAction: 'modified',
      metadata: { operation: 'remove' }
    })
  }

  return {
    morphemeSearchModalOpen,
    morphemeSearchTargetEntry,
    morphemeSearchResults,
    morphemeSearchLoading,
    unlinkedMorphemeEntryId,
    unlinkedMorphemeCandidates,
    openUnlinkedMorphemeForm,
    confirmUnlinkedMorphemeRefs,
    closeUnlinkedMorphemeForm,
    openMorphemeSearch,
    searchMorphemes,
    addMorphemeRef,
    removeMorphemeRef
  }
}
