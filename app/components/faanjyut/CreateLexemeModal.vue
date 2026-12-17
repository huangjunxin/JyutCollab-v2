<template>
  <UModal
    :open="open"
    title="新增詞條"
    :dismissible="!saving"
    :ui="{ content: 'sm:max-w-3xl', body: 'min-h-0 overflow-y-auto', footer: 'flex-wrap' }"
    @update:open="close"
  >
    <template #body>
      <fieldset class="entry" :disabled="saving">
        <FaanjyutMeaningFields
          v-model:definition="definitionRaw"
          v-model:grammar="pos"
          required
          :show-grammar="showGrammar"
          @blur="touchedDef = true"
        />
        <p v-if="(touchedDef || submitted) && !definitionRaw.trim()" role="alert" class="text-sm text-error">
          請填寫釋義
        </p>
        <div class="identifiers">
          <label v-if="access.characters">
            代表字
            <UInput v-model="representativeChar" class="w-full" maxlength="5000" placeholder="佢" />
          </label>
          <label v-if="access.composite">
            綜合音
            <UInput v-model="compositePronunciation" class="w-full" maxlength="5000" placeholder="keoi5" />
          </label>
        </div>
        <div v-if="checkQuery" class="similar space-y-1 text-xs">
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
            <button v-else-if="checkFailed" type="button" class="underline" @click="checkAttempt++">
              查重失敗，重試
            </button>
            <span v-else>{{ similarMatches.length ? '可能相似的詞條' : '未找到相似詞條' }}</span>
          </div>
          <div class="max-h-32 overflow-y-auto">
            <div
              v-for="m in similarMatches.slice(0, expanded ? undefined : 3)"
              :key="m.lexemeId"
              class="flex items-center justify-between gap-2"
            >
              <span>{{ m.extra?.sourceKey }}　{{ m.snippet }}</span>
              <button
                type="button"
                class="text-[var(--jc-accent)] underline shrink-0"
                @click="jumpToExisting(m.lexemeId)"
              >
                查看
              </button>
            </div>
          </div>
          <button v-if="similarMatches.length > 3" type="button" class="underline" @click="expanded = !expanded">
            {{ expanded ? '收起' : '查看其餘 ' + (similarMatches.length - 3) + ' 條' }}
          </button>
        </div>

        <section v-if="editableColumnOptions.length" class="pronunciations">
          <div class="flex items-center justify-between gap-2 mb-3">
            <h3>
              方音
              <small>可稍後補充</small>
            </h3>
            <UButton
              size="xs"
              color="neutral"
              variant="soft"
              icon="i-heroicons-plus"
              :disabled="initialCells.length >= MAX_INITIAL_CELLS"
              @click="addCellRow"
            >
              加入方言
            </UButton>
          </div>
          <div class="space-y-2">
            <div v-for="(cell, index) in initialCells" :key="index" class="pronunciation">
              <USelectMenu
                :model-value="cell.dialectId ?? undefined"
                :items="editableColumnOptions"
                value-key="value"
                size="sm"
                :search-input="{ placeholder: '搜索方言…' }"
                placeholder="選擇方言"
                class="w-full min-w-0"
                :aria-label="'方言 ' + (index + 1)"
                @update:model-value="cell.dialectId = $event ?? null"
              />
              <UInput
                v-model="cell.raw"
                size="sm"
                :aria-label="'方音 ' + (index + 1)"
                placeholder="輸入方音，無此詞填 _"
                class="flex-1 min-w-0"
                @blur="touchedCells = true"
              />
              <UButton
                size="xs"
                color="error"
                variant="ghost"
                icon="i-heroicons-trash"
                :aria-label="'移除方音 ' + (index + 1)"
                :disabled="initialCells.length <= 1"
                @click="removeCellRow(index)"
              />
            </div>
            <p v-if="(touchedCells || submitted) && cellValidation" class="text-xs text-amber-600">
              {{ cellValidation }}
            </p>
          </div>
        </section>
        <section class="extra">
          <h3 v-if="access.theme">詞場分類</h3>
          <ThemePicker v-if="access.theme" v-model:search="themeSearch" :values="theme" @change="theme = $event" />
          <label>
            備註
            <UTextarea v-model="note" class="w-full" :rows="2" />
          </label>
        </section>

        <div v-if="warnings.length" class="space-y-1 text-xs text-[var(--fj-warn)]">
          <p v-for="(warning, index) in warnings" :key="index">{{ warning }}</p>
          <label>
            <input v-model="accepted" type="checkbox" />
            已核對義項，保留現有引用
          </label>
        </div>
        <div
          v-if="sessionCreated.length"
          class="border-t border-[var(--jc-hairline)] dark:border-[var(--jc-dark-border)] pt-2 text-xs"
        >
          <div class="font-medium text-gray-500 mb-1">本次已建立（{{ sessionCreated.length }}）</div>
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
    </template>
    <template #footer>
      <p v-if="errorMessage" role="alert" class="text-xs mb-2 text-[var(--fj-danger)]">{{ errorMessage }}</p>
      <div class="flex flex-wrap items-center justify-end gap-2 w-full">
        <UButton
          class="mr-auto"
          color="neutral"
          variant="ghost"
          size="sm"
          :disabled="saving"
          @click="close(false)"
        >
          關閉
        </UButton>
        <UButton color="primary" variant="soft" size="sm" :loading="saving" @click="submit(true)">
          創建並繼續
        </UButton>
        <UButton color="primary" size="sm" icon="i-heroicons-plus" :loading="saving" @click="submit(false)">
          創建詞條
        </UButton>
      </div>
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
  access: import('~shared/faanjyut-access').SheetAccess['items']
  showGrammar: boolean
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
const pos = ref('')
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
  const cells = initialCells.value.filter(cell => cell.raw.trim())
  if (cells.some((cell) => !cell.dialectId || !cell.raw.trim())) {
    return '請為每條讀音選擇方言'
  }
  if (new Set(cells.map((cell) => cell.dialectId)).size !== cells.length) {
    return '每種方言只填一次'
  }
  return ''
})

const warnings = computed(() => getFaanjyutSenseWarnings(definitionRaw.value, [
  ...initialCells.value.map(({ dialectId, raw }) => ({ label: dialectId || '方音', raw: raw.trim() })),
  { label: '語法', raw: pos.value },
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
  pos.value = ''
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
    errorMessage.value = '請選擇有效的詞場路徑或清除搜索文字'
    return
  }
  if (warnings.value.length && !accepted.value) {
    errorMessage.value = '請先核對義項與圈號引用'
    return
  }
  const definition = normalizeDefinition(definitionRaw.value)
  if ([definition, pos.value.trim(), compositePronunciation.value.trim(), representativeChar.value.trim()].includes('_')) {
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
    .filter(cell => cell.raw)
  if (cells.some((cell) => !cell.dialectId)) {
    errorMessage.value = '請為每條讀音選擇方言'
    return
  }
  if (cells.some((cell) => cell.raw.length > 500)) {
    errorMessage.value = '每個方音格最多 500 字'
    return
  }
  if (cells.length > MAX_INITIAL_CELLS) {
    errorMessage.value = `最多添加 ${MAX_INITIAL_CELLS} 種方言`
    return
  }
  if (new Set(cells.map((cell) => cell.dialectId)).size !== cells.length) {
    errorMessage.value = '每種方言只填一次'
    return
  }

  const payload: FaanJyutCreateLexemePayload = {
    definitionRaw: definitionRaw.value.trim(),
    pos: props.showGrammar && pos.value.trim() ? pos.value : undefined,
    compositePronunciation: props.access.composite && compositePronunciation.value.trim() || undefined,
    representativeChar: props.access.characters && representativeChar.value.trim() || undefined,
    note: note.value.trim() || undefined,
    theme: props.access.theme && theme.value.DI ? {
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
      title: '已創建詞條',
      description: `已創建詞條 ${data.sourceKey}`,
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
    const message = extractFaanJyutError(e, '創建詞條失敗')
    errorMessage.value = message
    toast.add({ title: '創建詞條失敗', description: message, color: 'error' })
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
      pos.value = props.showGrammar && typeof data.pos === 'string' ? data.pos : ''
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
  [definitionRaw, pos, compositePronunciation, representativeChar, note, initialCells, themeSearch, theme],
  () => {
    if (!import.meta.client || !props.open || !storageKey.value) return
    try {
      localStorage.setItem(
        storageKey.value,
        JSON.stringify({
          definitionRaw: definitionRaw.value,
          pos: pos.value,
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

<style scoped>
.entry, .extra { display: grid; min-width: 0; gap: 16px; }
.entry { color: var(--fj-ink); }
.entry h3, .identifiers label, .extra label { font-size: 14px; font-weight: 600; }
.entry small { font-weight: 400; color: var(--fj-muted); margin-left: 4px; }
.identifiers, .pronunciation { display: grid; gap: 12px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.identifiers label, .extra label { display: grid; min-width: 0; gap: 6px; }
.similar, .pronunciations { padding: 14px; border-radius: 8px; background: var(--fj-surface-soft); }
.similar select { padding: 4px; border: 1px solid var(--fj-border); border-radius: 4px; }
.pronunciation { grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) auto; align-items: center; }
.extra { gap: 8px; }
@media (max-width: 540px) {
  .pronunciation { grid-template-columns: minmax(0, 1fr) auto; gap: 6px; }
  .pronunciation > :nth-child(2) { grid-row: 2; grid-column: 1 / -1; }
}
</style>
