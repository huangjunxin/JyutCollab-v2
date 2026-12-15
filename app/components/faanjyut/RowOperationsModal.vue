<template>
  <UModal
    :open="open"
    :title="labels[action]"
    :dismissible="!submitting"
    :ui="{ content: 'rounded-none sm:max-w-4xl' }"
    @update:open="close"
  >
    <template #content>
      <div class="dialog">
        <header>
          <h2>{{ labels[action] }}</h2>
          <button type="button" class="close-btn" aria-label="關閉" :disabled="submitting" @click="close(false)">×</button>
        </header>
        <fieldset class="body" :disabled="submitting">
          <template v-if="needsTarget">
            <label v-if="action === 'move'" class="checkbox-inline">
              <input v-model="moveToEnd" type="checkbox" @change="destination = ''" /> 移至最後
            </label>
            <template v-if="!moveToEnd">
              <label>
                {{ action === 'merge' ? '合併至詞條' : '移至詞條之前' }}
                <input
                  v-model="query"
                  class="field"
                  placeholder="輸入字頭、釋義或讀音自動檢索…"
                  @input="destination = ''"
                />
              </label>
              <p v-if="searchError" class="error" role="alert">
                {{ searchError }}
                <button type="button" class="mini-btn" @click="searchAttempt++">重試</button>
              </p>
              <p v-else-if="searching" class="muted" role="status">搜尋中…</p>
              <p v-else-if="!candidates.length" class="muted" role="status">找不到其他詞條</p>
              <p v-else-if="candidateTotal > candidates.length" class="muted">
                顯示前 {{ candidates.length }} 筆，共 {{ candidateTotal }} 筆
              </p>
              <div v-if="candidates.length" class="candidate-list">
                <button
                  v-for="row in candidates"
                  :key="row.id"
                  type="button"
                  class="candidate-card"
                  :class="{ active: destination === row.id }"
                  :aria-pressed="destination === row.id"
                  @click="destination = row.id"
                >
                  <span class="cand-char jc-headword-rare-font">{{ headword(row) }}</span>
                  <span class="cand-def truncate">{{ row.definitionRaw || '—' }}</span>
                  <span class="cand-key">{{ row.sourceKey }}</span>
                </button>
              </div>
            </template>
          </template>
          <p v-if="loading" class="muted" role="status">正在載入預覽…</p>
          <template v-if="preview">
            <template v-if="action === 'move'">
              <strong class="preview-title">移動後的原表順序</strong>
              <p v-if="originalOrder === false" class="warning">目前按其他順序顯示。移動會調整原表順序。</p>
            </template>
            <div v-for="({ row, label }, index) in summaries" :key="index" class="row-summary">
              <span class="muted">{{ label }}　</span>
              <template v-if="row">
                <strong class="jc-headword-rare-font">{{ headword(row) }}</strong>
                <span class="muted ml-2">{{ row.sourceKey }}</span>
                <div>{{ row.definitionRaw || '—' }}</div>
              </template>
              <span v-else>無</span>
            </div>
            <RowValueReview
              v-if="editing"
              ref="review"
              :split="action === 'split'"
              :fields="preview.fields"
            />
            <p v-if="action === 'delete'" class="warning">詞條將移至回收站，可從回收站還原。</p>
            <p v-if="preview.restoreMerge" class="warning">還原來源詞條時，目標詞條亦會回復合併前內容。</p>
            <p v-if="preview.restoreSplit" class="warning">原詞條會回復拆分前內容，新詞條移至回收站。</p>
            <p v-if="preview.restoredDefinition !== undefined" class="row-summary">
              <strong>{{ preview.restoreMerge ? '目標' : '原行' }}還原後釋義</strong>
              {{ preview.restoredDefinition || '未填' }}
            </p>
            <section v-if="preview.restoreWarnings.length" class="warning">
              <p v-for="(warning, index) in preview.restoreWarnings" :key="index">{{ warning }}</p>
              <label class="checkbox-inline">
                <input v-model="restoreAccepted" type="checkbox" /> 已核對還原後的義項與圈號
              </label>
            </section>
            <div v-if="blocked" class="warning">
              <p v-if="preview.blockingCells.length">以下格已有後續修改，請先查看歷史。</p>
              <p v-else>目標已移除或缺少合併紀錄，無法還原。</p>
              <button
                v-for="cell in preview.blockingCells"
                :key="cell.lexemeId + cell.columnId"
                class="mini-btn"
                type="button"
                @click="showHistory(cell)"
              >
                {{ preview.rows.find((row) => row.id === cell.lexemeId)?.sourceKey }}
                <span class="mx-1">{{ columns.find((column) => column.id === cell.columnId)?.label || cell.columnId }}</span>歷史
              </button>
            </div>
          </template>
        </fieldset>
        <footer>
          <p v-if="error" class="error" role="alert">
            {{ error }}
            <button type="button" class="mini-btn" :disabled="submitting" @click="previewAttempt++">重新預覽</button>
          </p>
          <template v-if="confirming">
            <UButton color="neutral" variant="soft" :disabled="submitting" @click="() => { confirming = false }">返回</UButton>
            <UButton :loading="submitting" :disabled="!canCommit" @click="commit">確認{{ actionLabel }}</UButton>
          </template>
          <template v-else>
            <UButton color="neutral" variant="soft" @click="close(false)">取消</UButton>
            <UButton :disabled="!canCommit" @click="() => { confirming = true }">{{ actionLabel }}</UButton>
          </template>
        </footer>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { ReviewField } from '~shared/faanjyut-row-review'
import type { WorkspaceColumn, WorkspaceRow } from '~/types/faanjyut-workspace'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'
import RowValueReview from './RowValueReview.vue'

const labels = {
  merge: '合併詞條',
  split: '拆分詞條',
  move: '移動詞條',
  delete: '移至回收站',
  restore: '還原詞條',
  undoSplit: '還原拆分',
}
type Action = keyof typeof labels
type Identity = Pick<WorkspaceRow, 'definitionRaw' | 'sourceKey' | 'representativeChar'>
type CellPosition = { lexemeId: string; columnId: string }
type Preview = {
  rows: Array<Identity & { id: string }>
  versions: Record<string, Record<string, number>>
  revision: Record<string, number>
  fields: ReviewField[]
  neighbors?: { previous?: Identity; next?: Identity }
  blockingCells: CellPosition[]
  restoredDefinition?: string
  restoreWarnings: string[]
  restoreMerge?: { targetId: string; conflict: boolean }
  restoreSplit?: { targetId: string; conflict: boolean }
}
const props = withDefaults(defineProps<{
  open: boolean
  action: Action
  lexemeId?: string | null
  columns: WorkspaceColumn[]
  originalOrder?: boolean
}>(), { originalOrder: true })
const emit = defineEmits<{
  'update:open': [boolean]
  committed: [{ action: Action; lexemeId: string; targetId?: string }]
  history: [CellPosition]
}>()

const query = ref('')
const destination = ref('')
const moveToEnd = ref(false)
const candidates = ref<WorkspaceRow[]>([])
const candidateTotal = ref(0)
const searching = ref(false)
const searchError = ref('')
const searchAttempt = ref(0)
const previewAttempt = ref(0)
const preview = shallowRef<Preview | null>(null)
const review = ref<InstanceType<typeof RowValueReview>>()
const loading = ref(false)
const submitting = ref(false)
const confirming = ref(false)
const restoreAccepted = ref(false)
const error = ref('')

const needsTarget = computed(() => ['merge', 'move'].includes(props.action))
const editing = computed(() => ['merge', 'split'].includes(props.action))
const blocked = computed(() => preview.value?.restoreMerge?.conflict || preview.value?.restoreSplit?.conflict)
const canCommit = computed(() => !!preview.value && !loading.value && !blocked.value &&
  (!preview.value.restoreWarnings.length || restoreAccepted.value) &&
  (!needsTarget.value || !!destination.value || moveToEnd.value) &&
  (!editing.value || !!review.value?.ready))

function headword(row: Identity) {
  return row.representativeChar?.display || row.representativeChar?.raw || '—'
}
const actionLabel = computed(() => {
  if (!preview.value) return labels[props.action]
  if (props.action === 'move' && moveToEnd.value) return '移至最後'
  const target = props.action === 'move' ? preview.value.neighbors?.next
    : props.action === 'merge' ? preview.value.rows.find((row) => row.id === destination.value) : null
  if (!target) return labels[props.action]
  const name = [target.representativeChar?.display || target.representativeChar?.raw, target.sourceKey].filter(Boolean).join(' ')
  return props.action === 'move' ? `移至「${name}」之前` : `合併至「${name}」`
})
const summaries = computed(() => {
  const source = preview.value?.rows.find((row) => row.id === props.lexemeId)
  const target = preview.value?.rows.find((row) => row.id !== props.lexemeId)
  if (props.action === 'move') return [
    { row: preview.value?.neighbors?.previous, label: '上一行' },
    { row: source, label: '移動詞條' },
    { row: preview.value?.neighbors?.next, label: '下一行' },
  ]
  const split = props.action === 'undoSplit'
  return [
    { row: source, label: target ? (split ? '原行' : '來源') : '詞條' },
    ...(target ? [{ row: target, label: split ? '新行' : '目標' }] : []),
  ]
})

const context = computed(() => [props.open, props.action, props.lexemeId] as const)
watch(context, () => {
  query.value = ''
  destination.value = ''
  moveToEnd.value = false
})

async function search(q: string, signal: AbortSignal) {
  if (!q) {
    const { data } = await $fetch<{ data: { rows: WorkspaceRow[]; pagination: { total: number } } }>(
      '/api/faanjyut/matrix', { query: { page: 1, perPage: 30, columns: '' }, signal },
    )
    return { rows: data.rows.filter((row) => row.id !== props.lexemeId), total: data.pagination.total - 1 }
  }
  const result = await $fetch<{ data: { groups: Array<{ hits: Array<{ lexemeId: string }> }> } }>(
    '/api/faanjyut/search', { query: { q, limit: 30 }, signal },
  )
  const ids = [...new Set(result.data.groups.flatMap((group) => group.hits.map((hit) => hit.lexemeId)))]
    .filter((id) => id && id !== props.lexemeId)
  if (!ids.length) return { rows: [], total: 0 }
  const { data } = await $fetch<{ data: { rows: WorkspaceRow[] } }>('/api/faanjyut/window', {
    method: 'POST', body: { ids: ids.slice(0, 60), columnIds: [] }, signal,
  })
  return { rows: data.rows, total: ids.length }
}

watch([context, query, moveToEnd, searchAttempt, destination], (_, __, onCleanup) => {
  if (destination.value) {
    searching.value = false
    return
  }
  candidates.value = []
  searchError.value = ''
  searching.value = false
  if (!props.open || !needsTarget.value || moveToEnd.value) return
  const controller = new AbortController()
  const { signal } = controller
  const q = query.value.trim()
  searching.value = true
  const timer = setTimeout(async () => {
    try {
      const { rows, total } = await search(q, signal)
      if (signal.aborted) return
      candidates.value = rows
      candidateTotal.value = total
    } catch (e) {
      if (!signal.aborted) searchError.value = extractFaanJyutError(e, '搜尋失敗')
    } finally {
      if (!signal.aborted) searching.value = false
    }
  }, q ? 280 : 0)
  onCleanup(() => {
    clearTimeout(timer)
    controller.abort()
  })
}, { immediate: true })

const request = computed(() => ({
  action: props.action,
  lexemeId: props.lexemeId,
  targetId: props.action === 'merge' ? destination.value : undefined,
  beforeId: props.action === 'move' && destination.value ? destination.value : undefined,
  moveToEnd: props.action === 'move' && moveToEnd.value,
}))
watch([context, request, previewAttempt], async (_, __, onCleanup) => {
  preview.value = null
  confirming.value = false
  restoreAccepted.value = false
  loading.value = false
  error.value = ''
  if (!props.open || !props.lexemeId || (needsTarget.value && !destination.value && !moveToEnd.value)) return
  const controller = new AbortController()
  const { signal } = controller
  onCleanup(() => controller.abort())
  loading.value = true
  try {
    const { data } = await $fetch<{ data: Preview }>('/api/faanjyut/rows', {
      method: 'POST', body: { ...request.value, preview: true }, signal,
    })
    if (!signal.aborted) preview.value = data
  } catch (e) {
    if (!signal.aborted) error.value = extractFaanJyutError(e, '預覽失敗')
  } finally {
    if (!signal.aborted) loading.value = false
  }
}, { immediate: true })

function close(open: boolean) {
  if (!submitting.value) emit('update:open', open)
}
watch(() => review.value?.payload, () => { confirming.value = false }, { deep: true })
function showHistory(cell: CellPosition) {
  close(false)
  emit('history', cell)
}
async function commit() {
  const { action, lexemeId } = request.value
  if (!lexemeId || !canCommit.value || submitting.value || !preview.value) return
  const { revision, versions } = preview.value
  submitting.value = true
  error.value = ''
  try {
    const { data } = await $fetch<{ data: { targetId?: string } }>('/api/faanjyut/rows', {
      method: 'POST',
      body: {
        ...request.value, revision, versions,
        ackWarnings: restoreAccepted.value ? preview.value.restoreWarnings : undefined,
        ...review.value?.payload,
      },
    })
    emit('update:open', false)
    emit('committed', { action, lexemeId, targetId: data.targetId })
  } catch (e) {
    error.value = extractFaanJyutError(e, '操作失敗')
    confirming.value = false
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.dialog {
  background: var(--fj-surface);
  color: var(--fj-ink);
  width: 100%;
  max-height: 90dvh;
  display: flex;
  flex-direction: column;
}
.dialog header,
.dialog footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--fj-border);
}
.dialog h2 {
  font-size: 16px;
  font-weight: 700;
}
.close-btn {
  font-size: 20px;
  cursor: pointer;
}
.dialog footer {
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  border-top: 1px solid var(--fj-border);
  border-bottom: 0;
}
.body {
  min-width: 0;
  min-height: 0;
  grid-template-columns: minmax(0, 1fr);
  grid-auto-rows: max-content;
  overflow: auto;
  padding: 14px 16px;
  display: grid;
  gap: 10px;
}
.body label {
  display: grid;
  gap: 4px;
  font-size: 12px;
}
.candidate-list {
  max-height: 180px;
  overflow: auto;
  border: 1px solid var(--fj-border);
}
.candidate-card {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  font-size: 12px;
  text-align: left;
  border-bottom: 1px solid var(--fj-hairline);
  cursor: pointer;
}
.candidate-card.active {
  background: var(--jc-accent-soft);
  box-shadow: inset 3px 0 0 var(--jc-accent);
}
.cand-char {
  font-size: 15px;
  font-weight: 700;
  min-width: 24px;
}
.cand-def {
  flex: 1;
  min-width: 0;
}
.cand-key {
  font-family: var(--jc-font-mono);
  font-size: 11px;
  color: var(--fj-muted);
}
.mini-btn {
  border: 1px solid var(--fj-border);
  padding: 2px 7px;
  font-size: 11px;
  cursor: pointer;
}
.checkbox-inline {
  display: flex !important;
  align-items: center;
  gap: 6px;
}
.field {
  width: 100%;
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  padding: 5px 8px;
  font-size: 13px;
}
.preview-title {
  font-weight: 700;
  font-size: 13px;
}
.row-summary {
  border: 1px solid var(--fj-border);
  padding: 8px;
  font-size: 13px;
}
.muted {
  color: var(--fj-muted);
  font-size: 12px;
}
.warning {
  color: var(--fj-warn);
  font-size: 12px;
}
.error {
  color: var(--fj-danger);
}
</style>
