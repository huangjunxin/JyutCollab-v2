<template>
  <UModal :open="open" title="新增詞條" :ui="{ content: 'rounded-none sm:max-w-2xl' }" @update:open="close">
    <template #content>
      <UCard class="jc-modal-card w-full max-w-2xl max-h-[90dvh] flex flex-col" :ui="{ body: 'overflow-y-auto min-h-0' }">
        <template #header>
          <div class="flex items-center justify-between gap-3">
            <div class="min-w-0">
              <h3 class="text-lg font-semibold text-gray-900 dark:text-white truncate">
                新增詞條
              </h3>
            </div>
            <UButton
              color="neutral"
              variant="ghost"
              size="sm"
              icon="i-heroicons-x-mark"
              aria-label="關閉"
              :disabled="saving"
              @click="close(false)"
            />
          </div>
        </template>

        <fieldset class="min-w-0 px-4 pb-4 space-y-4" :disabled="saving">

          <div v-if="checkQuery" class="space-y-1 text-xs">
            <div class="flex flex-wrap items-center gap-2">
              <label for="fj-similar-query">查重</label>
              <select id="fj-similar-query" v-model="checkBy" class="bg-[var(--fj-surface)]">
                <option value="auto">自動（{{ primary?.name }}）</option>
                <option v-for="item in checkOptions" :key="item.name" :value="item.name" :disabled="!item.text">
                  {{ item.name }}
                </option>
              </select>
              <label v-if="narrowOptions.length">
                再按
                <select v-model="narrowBy" class="bg-[var(--fj-surface)]">
                  <option value="">不限</option>
                  <option v-for="item in narrowOptions" :key="item.name" :value="item.name">{{ item.name }}</option>
                </select>
              </label>
              <span v-if="checking">查找中…</span>
              <button v-else-if="checkFailed" type="button" class="underline" @click="checkAttempt++">查重失敗，重試</button>
              <span v-else>{{ similarMatches.length ? '可能相似的詞條' : '未找到相似詞條' }}</span>
            </div>
            <div class="max-h-32 overflow-y-auto">
              <div
                v-for="m in similarMatches.slice(0, expanded ? undefined : 3)"
                :key="m.lexemeId"
                class="flex items-center justify-between gap-2"
              >
                <span>{{ m.extra?.sourceKey }}　{{ m.snippet }}</span>
                <button type="button" class="text-[var(--jc-accent)] underline shrink-0" @click="jumpToExisting(m.lexemeId)">
                  查看
                </button>
              </div>
            </div>
            <button v-if="similarMatches.length > 3" type="button" class="underline" @click="expanded = !expanded">
              {{ expanded ? '收合' : '查看其餘 ' + (similarMatches.length - 3) + ' 條' }}
            </button>
          </div>

          <div>
            <label class="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
              釋義<span class="text-red-500">*</span>
            </label>
            <UTextarea
              v-model="definitionRaw"
              size="sm"
              :rows="3"
              placeholder="輸入詞條釋義…"
              @blur="touchedDef = true"
            />
            <p
              v-if="(touchedDef || submitted) && !definitionRaw.trim()"
              class="text-xs text-amber-600 mt-1"
            >
              請填寫釋義
            </p>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
                綜合音（可選）
              </label>
              <UInput v-model="compositePronunciation" size="sm" placeholder="例如：keoi5" />
            </div>
            <div>
              <label class="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
                代表字（可選）
              </label>
              <UInput v-model="representativeChar" size="sm" placeholder="例如：佢" />
            </div>
          </div>

          <div>
            <label class="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
              詞場分類（可選）
            </label>
            <ThemePicker v-model:search="themeSearch" :values="theme" @change="theme = $event" />
          </div>

          <div>
            <div class="flex items-center justify-between gap-2 mb-1">
              <label class="block text-xs font-medium text-gray-600 dark:text-gray-400">
                初始方音格<span class="text-red-500">*</span>
                <span class="text-[11px] text-gray-400">
                  （{{ initialCells.length }}/{{ MAX_INITIAL_CELLS }}）
                </span>
              </label>
              <UButton
                size="xs"
                color="neutral"
                variant="soft"
                icon="i-heroicons-plus"
                :disabled="initialCells.length >= MAX_INITIAL_CELLS"
                @click="addCellRow"
              >
                添加一格
              </UButton>
            </div>
            <div class="space-y-2">
              <div
                v-for="(cell, index) in initialCells"
                :key="index"
                class="flex items-center gap-2"
              >
                <USelectMenu
                  :model-value="cell.dialectId ?? undefined"
                  :items="editableColumnOptions"
                  value-key="value"
                  size="sm"
                  :search-input="{ placeholder: '搜尋方言…' }"
                  placeholder="選擇方言"
                  class="w-44 shrink-0"
                  @update:model-value="cell.dialectId = $event ?? null"
                />
                <UInput
                  v-model="cell.raw"
                  size="sm"
                  placeholder="方音（無此詞填 _）"
                  class="flex-1 min-w-0"
                  @blur="touchedCells = true"
                />
                <UButton
                  size="xs"
                  color="error"
                  variant="ghost"
                  icon="i-heroicons-trash"
                  aria-label="刪除該格"
                  :disabled="initialCells.length <= 1"
                  @click="removeCellRow(index)"
                />
              </div>
              <p
                v-if="(touchedCells || submitted) && cellValidation"
                class="text-xs text-amber-600"
              >
                {{ cellValidation }}
              </p>
            </div>
          </div>

          <div>
            <label class="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
              備註（可選）
            </label>
            <UTextarea v-model="note" size="sm" :rows="2" placeholder="補充說明…" />
          </div>

          <div v-if="warnings.length" class="space-y-1 text-xs text-[var(--fj-warn)]">
            <p v-for="(warning, index) in warnings" :key="index">{{ warning }}</p>
            <label><input v-model="accepted" type="checkbox" /> 已核對義項，保留現有引用</label>
          </div>
          <div
            v-if="sessionCreated.length"
            class="border-t border-[var(--jc-hairline)] dark:border-[var(--jc-dark-border)] pt-2 text-xs"
          >
            <div class="font-medium text-gray-500 mb-1">
              本次已建立（{{ sessionCreated.length }}）
            </div>
            <div class="flex flex-wrap gap-1.5">
              <span
                v-for="item in sessionCreated"
                :key="item.lexemeId"
                class="border border-[var(--jc-border)] dark:border-[var(--jc-dark-border)] px-1.5 py-0.5"
              >
                {{ item.char || item.sourceKey }} ({{ item.sourceKey }})
              </span>
            </div>
          </div>
        </fieldset>

        <template #footer>
          <p v-if="errorMessage" role="alert" class="text-xs mb-2 text-[var(--fj-danger)]">{{ errorMessage }}</p>
          <div class="flex flex-wrap items-center justify-end gap-2 w-full">
            <UButton color="neutral" variant="soft" size="sm" :disabled="saving" @click="close(false)">
              關閉
            </UButton>
            <UButton color="primary" variant="soft" size="sm" :loading="saving" @click="submit(true)">
              建立並繼續
            </UButton>
            <UButton color="primary" size="sm" icon="i-heroicons-plus" :loading="saving" @click="submit(false)">
              建立詞條
            </UButton>
          </div>
        </template>
      </UCard>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { getFaanjyutSenseWarnings, normalizeDefinition } from '~shared/faanjyut-senses'
import { isValidTheme, type ThemeValues } from '~shared/faanjyut-theme'
import ThemePicker from './ThemePicker.vue'
import type {
  FaanJyutCreateLexemeData,
  FaanJyutCreateLexemePayload,
} from '~/types/faanjyut'
import type { WorkspaceColumn } from '~/types/faanjyut-workspace'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'

const props = defineProps<{
  open: boolean
  columns: WorkspaceColumn[]
  defaultDialectId?: string | null
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  saved: [value: { lexemeId: string; continue: boolean }]
  locateExisting: [lexemeId: string]
}>()

const MAX_INITIAL_CELLS = 30
const toast = useToast()
const { user } = useAuth()

const definitionRaw = ref('')
const compositePronunciation = ref('')
const representativeChar = ref('')
const note = ref('')
const themeSearch = ref('')
const theme = ref<ThemeValues>({ DI: '', DJ: '', DK: '' })
const initialCells = ref<Array<{ dialectId: string | null; raw: string }>>([
  { dialectId: null, raw: '' },
])
const saving = ref(false)
const errorMessage = ref('')
const touchedDef = ref(false)
const touchedCells = ref(false)
const submitted = ref(false)
type SimilarHit = { lexemeId: string; snippet: string; extra?: { sourceKey?: string } }
const similarMatches = ref<SimilarHit[]>([])
const sessionCreated = ref<Array<{ lexemeId: string; sourceKey: string; char?: string }>>([])

const checking = ref(false)
const checkFailed = ref(false)
const checkAttempt = ref(0)
const checkBy = ref('auto')
const narrowBy = ref('')
const expanded = ref(false)
const accepted = ref(false)

const storageKey = computed(() =>
  user.value?.id ? `faanjyut:create-draft:${user.value.id}` : null,
)

const editableColumnOptions = computed(() =>
  props.columns
    .filter((c) => c.canEdit && c.dialectId)
    .map((c) => ({ value: c.dialectId!, label: c.label || c.dialectId! })),
)

const editableDialectIds = computed(
  () => new Set(editableColumnOptions.value.map((o) => o.value)),
)

function resolveDefaultDialectId(): string | null {
  const candidate = props.defaultDialectId?.trim()
  return candidate && editableDialectIds.value.has(candidate) ? candidate : null
}

const cellValidation = computed(() => {
  const cells = initialCells.value
  if (cells.some((cell) => !cell.dialectId || !cell.raw.trim())) {
    return '請為每個初始方音格選擇方言並填寫方音'
  }
  if (new Set(cells.map((cell) => cell.dialectId)).size !== cells.length) {
    return '初始方音格不得重複同一方言'
  }
  return ''
})

const warnings = computed(() => getFaanjyutSenseWarnings(definitionRaw.value, [
  ...initialCells.value.map(({ dialectId, raw }) => ({ label: dialectId || '方音', raw: raw.trim() })),
  { label: '代表字', raw: representativeChar.value.trim() },
  { label: '綜合音', raw: compositePronunciation.value.trim() },
]))

watch(warnings, () => { accepted.value = false })
watch([warnings, themeSearch, theme, accepted, initialCells], () => { errorMessage.value = '' }, { deep: true })

function close(value: boolean) {
  if (!saving.value) emit('update:open', value)
}

function resetForm(preservedDialects?: Array<string | null>) {
  definitionRaw.value = ''
  compositePronunciation.value = ''
  representativeChar.value = ''
  note.value = ''
  themeSearch.value = ''
  theme.value = { DI: '', DJ: '', DK: '' }
  checkBy.value = 'auto'
  narrowBy.value = ''
  initialCells.value = preservedDialects?.length
    ? preservedDialects.map((dialectId) => ({ dialectId, raw: '' }))
    : [{ dialectId: resolveDefaultDialectId(), raw: '' }]
  errorMessage.value = ''
  touchedDef.value = false
  touchedCells.value = false
  submitted.value = false
  similarMatches.value = []
  saving.value = false
}

function addCellRow() {
  if (initialCells.value.length >= MAX_INITIAL_CELLS) return
  initialCells.value.push({ dialectId: null, raw: '' })
}

function removeCellRow(index: number) {
  if (initialCells.value.length <= 1) return
  initialCells.value.splice(index, 1)
}

function jumpToExisting(lexemeId: string) {
  emit('locateExisting', lexemeId)
  emit('update:open', false)
}

const checkOptions = computed(() => [
  { name: '代表字', text: representativeChar.value.trim() },
  { name: '釋義', text: Array.from(definitionRaw.value.trim()).slice(0, 12).join('') },
  { name: '方音', text: initialCells.value.find((cell) => cell.raw.trim() && cell.raw.trim() !== '_')?.raw.trim() ?? '' },
  { name: '綜合音', text: compositePronunciation.value.trim() },
])
const primary = computed(() => checkOptions.value.find((item) => item.name === checkBy.value && item.text) ??
  checkOptions.value.find((item) => item.text))
const checkQuery = computed(() => props.open ? primary.value?.text.slice(0, 100) ?? '' : '')
const narrowOptions = computed(() => checkOptions.value.filter(({ text }) => text && text !== primary.value?.text))
const narrowQuery = computed(() => narrowOptions.value.find(({ name }) => name === narrowBy.value)?.text.slice(0, 100) ?? '')
watch(primary, (current) => {
  if (checkBy.value !== current?.name) checkBy.value = 'auto'
  if (!narrowQuery.value) narrowBy.value = ''
})

async function findMatches(q: string, signal: AbortSignal) {
  const { data } = await $fetch<{ data: { groups: Array<{ hits: SimilarHit[] }> } }>(
    '/api/faanjyut/search', { query: { q, limit: 30 }, signal },
  )
  const hits = data.groups.flatMap((group) => group.hits)
  return new Map(hits.map((hit) => [hit.lexemeId, hit]))
}

watch([checkQuery, narrowQuery, checkAttempt], ([q, within], _, onCleanup) => {
  similarMatches.value = []
  checkFailed.value = false
  expanded.value = false
  checking.value = !!q
  if (!q) return
  const controller = new AbortController()
  const { signal } = controller
  const timer = setTimeout(async () => {
    try {
      const [matches, filter] = await Promise.all([
        findMatches(q, signal),
        within ? findMatches(within, signal) : undefined,
      ])
      if (signal.aborted) return
      similarMatches.value = [...matches.values()].filter((hit) => !filter || filter.has(hit.lexemeId))
    } catch {
      if (!signal.aborted) checkFailed.value = true
    } finally {
      if (!signal.aborted) checking.value = false
    }
  }, 350)
  onCleanup(() => {
    clearTimeout(timer)
    controller.abort()
  })
})

async function submit(continueCreating: boolean) {
  submitted.value = true
  if (saving.value) return
  if (themeSearch.value.trim() || !isValidTheme(theme.value)) {
    errorMessage.value = '請選擇有效的詞場路徑或清除搜尋文字'
    return
  }
  if (warnings.value.length && !accepted.value) {
    errorMessage.value = '請先核對義項與圈號引用'
    return
  }
  const definition = normalizeDefinition(definitionRaw.value)
  if ([definition, compositePronunciation.value.trim(), representativeChar.value.trim()].includes('_')) {
    errorMessage.value = '「無此詞」只適用於方音格'
    return
  }
  if (!definition) {
    errorMessage.value = '請填寫釋義'
    return
  }
  const cells = initialCells.value
    .map((cell) => ({
      dialectId: cell.dialectId?.trim() || '',
      raw: cell.raw.trim(),
    }))
    .filter((cell) => cell.dialectId || cell.raw)
  if (cells.length === 0) {
    errorMessage.value = '請至少填寫一個初始方音格'
    return
  }
  if (cells.some((cell) => !cell.dialectId)) {
    errorMessage.value = '請為每個初始方音格選擇方言'
    return
  }
  if (cells.some((cell) => !cell.raw)) {
    errorMessage.value = '請填寫每個初始方音格的方音'
    return
  }
  if (cells.some((cell) => cell.raw.length > 500)) {
    errorMessage.value = '每個方音格最多 500 字'
    return
  }
  if (cells.length > MAX_INITIAL_CELLS) {
    errorMessage.value = `初始方音格最多 ${MAX_INITIAL_CELLS} 個`
    return
  }
  if (new Set(cells.map((cell) => cell.dialectId)).size !== cells.length) {
    errorMessage.value = '初始方音格不得重複同一方言'
    return
  }

  const payload: FaanJyutCreateLexemePayload = {
    definitionRaw: definition,
    compositePronunciation: compositePronunciation.value.trim() || undefined,
    representativeChar: representativeChar.value.trim() || undefined,
    note: note.value.trim() || undefined,
    theme: theme.value.DI ? {
      level1: theme.value.DI,
      level2: theme.value.DJ,
      level3: theme.value.DK,
    } : undefined,
    initialCells: cells.map((cell) =>
      cell.raw === '_'
        ? { dialectId: cell.dialectId, raw: cell.raw, op: 'absent' }
        : { dialectId: cell.dialectId, raw: cell.raw },
    ),
  }

  saving.value = true
  errorMessage.value = ''
  try {
    const res = await $fetch<{ success: boolean; data: FaanJyutCreateLexemeData }>(
      '/api/faanjyut/lexemes',
      { method: 'POST', body: { ...payload, ackWarnings: accepted.value ? warnings.value : undefined } },
    )
    const data = res.data
    toast.add({
      title: '已建立詞條',
      description: `已建立詞條 ${data.sourceKey}`,
      color: 'success',
    })
    sessionCreated.value.unshift({
      lexemeId: data.lexemeId,
      sourceKey: data.sourceKey,
      char: payload.representativeChar,
    })
    const preserved = cells
      .map((c) => c.dialectId)
      .filter((id) => editableDialectIds.value.has(id))
    resetForm(preserved)
    if (import.meta.client && storageKey.value) {
      try {
        localStorage.removeItem(storageKey.value)
      } catch {}
    }
    emit('saved', { lexemeId: data.lexemeId, continue: continueCreating })
    if (!continueCreating) emit('update:open', false)
  } catch (e: unknown) {
    const message = extractFaanJyutError(e, '建立詞條失敗')
    errorMessage.value = message
    toast.add({ title: '建立詞條失敗', description: message, color: 'error' })
  } finally {
    saving.value = false
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen || !import.meta.client) return
    sessionCreated.value = []
    const key = storageKey.value
    const draft = key ? localStorage.getItem(key) : null
    if (!draft) {
      resetForm()
      return
    }
    try {
      const data = JSON.parse(draft)
      themeSearch.value = data.themeSearch ?? ''
      theme.value = data.theme ?? { DI: '', DJ: '', DK: '' }
      checkBy.value = 'auto'
      narrowBy.value = ''
      definitionRaw.value = typeof data.definitionRaw === 'string' ? data.definitionRaw : ''
      compositePronunciation.value =
        typeof data.compositePronunciation === 'string' ? data.compositePronunciation : ''
      representativeChar.value =
        typeof data.representativeChar === 'string' ? data.representativeChar : ''
      note.value = typeof data.note === 'string' ? data.note : ''
      const restored = Array.isArray(data.initialCells)
        ? data.initialCells.slice(0, MAX_INITIAL_CELLS).map((cell: any) => ({
            dialectId:
              typeof cell?.dialectId === 'string' &&
              editableDialectIds.value.has(cell.dialectId)
                ? cell.dialectId
                : null,
            raw: typeof cell?.raw === 'string' ? cell.raw : '',
          }))
        : []
      initialCells.value = restored.length
        ? restored
        : [{ dialectId: resolveDefaultDialectId(), raw: '' }]
      errorMessage.value = ''
      touchedDef.value = false
      touchedCells.value = false
      submitted.value = false
    } catch {
      if (key) {
        try {
          localStorage.removeItem(key)
        } catch {}
      }
      resetForm()
    }
  },
)

watch(
  [definitionRaw, compositePronunciation, representativeChar, note, initialCells, themeSearch, theme],
  () => {
    if (!import.meta.client || !props.open || !storageKey.value) return
    try {
      localStorage.setItem(
        storageKey.value,
        JSON.stringify({
          definitionRaw: definitionRaw.value,
          compositePronunciation: compositePronunciation.value,
          representativeChar: representativeChar.value,
          note: note.value,
          initialCells: initialCells.value,
          theme: theme.value,
          themeSearch: themeSearch.value,
        }),
      )
    } catch {}
  },
  { deep: true, flush: 'sync' },
)
</script>
