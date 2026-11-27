<template>
  <div ref="searchRoot" class="relative">
    <UInput
      v-model="query"
      icon="i-heroicons-magnifying-glass"
      size="lg"
      class="w-full"
      placeholder="搜尋使用方法、快捷鍵、欄位、審核流程……"
      autocomplete="off"
      aria-label="搜尋使用指南"
      @focus="handleFocus"
      @keydown.esc="isOpen = false"
    />

    <div
      v-if="isOpen && query.trim()"
      class="absolute left-0 right-0 top-full z-30 mt-2 max-h-96 overflow-y-auto rounded-2xl border border-gray-200 bg-white p-2 shadow-xl dark:border-gray-800 dark:bg-gray-900"
    >
      <NuxtLink
        v-for="result in results"
        :key="result.path"
        :to="result.path"
        class="block rounded-xl p-3 hover:bg-gray-100 dark:hover:bg-gray-800"
        @click="isOpen = false"
      >
        <div class="flex items-center gap-2 flex-wrap">
          <UIcon name="i-heroicons-document-magnifying-glass" class="h-4 w-4 text-primary shrink-0" />
          <span class="font-medium text-gray-900 dark:text-white">{{ result.title }}</span>
          <UBadge v-if="result.category" color="neutral" variant="soft" size="xs">{{ result.category }}</UBadge>
        </div>
        <p v-if="result.snippet" class="mt-1 line-clamp-2 text-sm text-gray-500 dark:text-gray-400">{{ result.snippet }}</p>
      </NuxtLink>

      <div v-if="results.length === 0" class="p-4 text-center text-sm text-gray-500 dark:text-gray-400">
        找不到相關文檔。可以試試搜尋「Tab」、「粵拼」、「審核」、「AI」或「快捷鍵」。
      </div>
    </div>
  </div>
</template>

<script lang="ts">
let normalizeConverterPromise: Promise<(text: string) => string> | null = null

function loadNormalizer(): Promise<(text: string) => string> {
  if (!import.meta.client) {
    return Promise.resolve((value: string) => value.toLowerCase())
  }
  if (!normalizeConverterPromise) {
    normalizeConverterPromise = (
      // @ts-expect-error opencc-js lacks bundled TypeScript declarations
      import('opencc-js')
    )
      .then((OpenCC: any) => {
        const cn2hk = OpenCC.Converter({ from: 'cn', to: 'hk' })
        const t2hk = OpenCC.Converter({ from: 't', to: 'hk' })
        return (value: string) => t2hk(cn2hk(value)).toLowerCase()
      })
      .catch(() => (value: string) => value.toLowerCase())
  }
  return normalizeConverterPromise
}
</script>

<script setup lang="ts">
type DocsSearchDoc = {
  path: string
  title: string
  description: string
  category: string
}

type DocsSearchSection = {
  id: string
  title: string
  titles: string[]
  level: number
  content: string
}

const props = defineProps<{
  docs: DocsSearchDoc[]
  sections?: DocsSearchSection[]
}>()

const query = ref('')
const isOpen = ref(false)
const searchRoot = ref<HTMLElement | null>(null)
const normalizeFn = ref<(value: string) => string>((value: string) => value.toLowerCase())

async function ensureNormalizer() {
  const fn = await loadNormalizer()
  normalizeFn.value = fn
}

function handleFocus() {
  isOpen.value = true
  ensureNormalizer()
}

watch(query, (val) => {
  if (val.trim()) {
    isOpen.value = true
    ensureNormalizer()
  }
})

const docsByPath = computed(() => new Map(props.docs.map(doc => [doc.path, doc])))

const indexedItems = computed(() => {
  const normalize = normalizeFn.value
  const docMap = docsByPath.value
  const sections = props.sections && props.sections.length > 0
    ? props.sections
    : props.docs.map(doc => ({
        id: doc.path,
        title: doc.title,
        titles: [] as string[],
        level: 1,
        content: doc.description
      }))

  return sections.map((section) => {
    const basePath = section.id.split('#')[0] || section.id
    const doc = docMap.get(basePath)
    const displayTitle = section.level > 1 && doc && section.title !== doc.title
      ? `${doc.title} · ${section.title}`
      : (section.title || doc?.title || '')
    const snippet = section.content.trim() || doc?.description || ''
    const rawHaystack = [
      doc?.title,
      doc?.description,
      doc?.category,
      ...section.titles,
      section.title,
      section.content
    ].filter(Boolean).join(' ')
    const lower = rawHaystack.toLowerCase()
    const normalized = normalize(rawHaystack)
    const titleNormalized = normalize(`${doc?.title ?? ''} ${section.title}`)

    return {
      path: section.id,
      title: displayTitle,
      category: doc?.category || '',
      snippet,
      haystack: lower === normalized ? lower : `${lower} ${normalized}`,
      titleHaystack: `${displayTitle.toLowerCase()} ${titleNormalized}`
    }
  })
})

function getSearchTerms(value: string): string[] {
  const normalize = normalizeFn.value
  const rawTerms = value.trim().split(/\s+/).filter(Boolean)
  return [...new Set(rawTerms.flatMap(term => [term.toLowerCase(), normalize(term)]))]
}

const results = computed(() => {
  const terms = getSearchTerms(query.value)
  if (terms.length === 0) return []

  const scored = indexedItems.value
    .map((item) => {
      let score = 0
      for (const term of terms) {
        if (item.titleHaystack.includes(term)) score += 3
        else if (item.haystack.includes(term)) score += 1
      }
      return { ...item, score }
    })
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'zh-Hant-HK'))

  // Keep highest-scoring match per unique path (or section) up to 8 results
  const seen = new Set<string>()
  const unique: typeof scored = []
  for (const item of scored) {
    if (seen.has(item.path)) continue
    seen.add(item.path)
    unique.push(item)
    if (unique.length >= 8) break
  }
  return unique
})

function handleClickOutside(event: MouseEvent) {
  if (!searchRoot.value?.contains(event.target as Node)) {
    isOpen.value = false
  }
}

onMounted(() => document.addEventListener('click', handleClickOutside))
onBeforeUnmount(() => document.removeEventListener('click', handleClickOutside))
</script>
