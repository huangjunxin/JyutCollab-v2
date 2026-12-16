<template>
  <div class="border border-amber-200 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-900/10">
    <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-amber-200 dark:border-amber-800">
      <div class="flex items-center gap-2 text-sm font-semibold text-amber-800 dark:text-amber-300">
        <UIcon name="i-heroicons-arrows-right-left" class="w-4 h-4" />
        修訂內容對比
      </div>
      <div class="flex flex-wrap items-center gap-1">
        <UBadge
          v-for="field in changedFieldNames"
          :key="field"
          color="warning"
          variant="subtle"
          size="xs"
        >
          {{ fieldLabel(field) }}
        </UBadge>
        <span class="text-xs text-gray-500 dark:text-gray-400">{{ changes.length }} 處改動</span>
      </div>
    </div>

    <div v-if="changes.length === 0" class="px-3 py-3 text-sm text-gray-500 dark:text-gray-400">
      沒有內容變更
    </div>
    <div v-else class="max-h-72 overflow-auto divide-y divide-amber-200/70 dark:divide-amber-800/60">
      <div
        v-for="(change, index) in changes"
        :key="`${change.path}-${index}`"
        class="px-3 py-2 space-y-1"
      >
        <div class="text-xs font-medium text-gray-600 dark:text-gray-300">
          {{ formatPath(change.path) }}
        </div>
        <div
          v-if="change.type !== 'added'"
          class="px-2 py-1 bg-red-50 dark:bg-red-900/20 border-l-2 border-red-400 text-xs text-red-700 dark:text-red-300"
        >
          <pre class="whitespace-pre-wrap break-words font-sans">{{ formatDiffValue(change.oldValue) }}</pre>
        </div>
        <div
          v-if="change.type !== 'removed'"
          class="px-2 py-1 bg-green-50 dark:bg-green-900/20 border-l-2 border-green-400 text-xs text-green-700 dark:text-green-300"
        >
          <pre class="whitespace-pre-wrap break-words font-sans">{{ formatDiffValue(change.newValue) }}</pre>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  computeEntryDiff,
  extractDiffFields,
  formatDiffValue
} from '~/utils/entryDiff'

const props = defineProps<{
  before: Record<string, any>
  after: Record<string, any>
}>()

const DIFF_FIELDS = [
  'headword',
  'dialect',
  'phonetic',
  'entryType',
  'senses',
  'theme',
  'meta',
  'lexemeId',
  'morphemeRefs'
]

const FIELD_LABELS: Record<string, string> = {
  headword: '詞頭',
  dialect: '方言',
  phonetic: '粵拼',
  entryType: '詞條類型',
  senses: '釋義',
  theme: '主題',
  meta: '備註',
  lexemeId: '詞語組',
  morphemeRefs: '詞素引用',
  display: '顯示',
  normalized: '標準寫法',
  variants: '異形詞',
  name: '名稱',
  regionCode: '區域代碼',
  original: '原始記音',
  jyutping: '粵拼',
  toneSandhi: '變調',
  definition: '釋義',
  label: '標籤',
  examples: '例句',
  text: '內容',
  translation: '翻譯',
  explanation: '解釋',
  scenario: '場景',
  source: '來源',
  isFeatured: '精選',
  images: '圖片',
  subSenses: '分義項',
  level1: '一級',
  level2: '二級',
  level3: '三級',
  level1Id: '一級ID',
  level2Id: '二級ID',
  level3Id: '三級ID',
  register: '語域',
  usage: '使用說明',
  notes: '備註',
  etymology: '詞源',
  pos: '詞性',
  targetEntryId: '目標詞條',
  position: '位置',
  char: '字',
  note: '說明'
}

const beforeSnapshot = computed(() => pickFields(props.before))
const afterSnapshot = computed(() => pickFields(props.after))
const changes = computed(() => computeEntryDiff(beforeSnapshot.value, afterSnapshot.value))
const changedFieldNames = computed(() => extractDiffFields(changes.value))

function pickFields(source: Record<string, any> | null | undefined) {
  const result: Record<string, any> = {}
  for (const field of DIFF_FIELDS) {
    if (source?.[field] !== undefined) {
      result[field] = JSON.parse(JSON.stringify(source[field]))
    }
  }
  return result
}

function fieldLabel(field: string) {
  return FIELD_LABELS[field] || field
}

function formatPath(path: string) {
  return path.split('.').map((segment) => {
    const match = segment.match(/^([A-Za-z0-9_]+)(.*)$/)
    if (!match) return segment
    const key = match[1] ?? segment
    return `${FIELD_LABELS[key] || key}${match[2] ?? ''}`
  }).join(' › ')
}
</script>
