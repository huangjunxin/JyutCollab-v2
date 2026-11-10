<template>
  <UModal :open="open" @update:open="close">
    <template #content>
      <div class="dialog">
        <header>
          <h2>{{ labels[action] }}</h2>
          <button aria-label="關閉" @click="close(false)">×</button>
        </header>
        <div class="body">
          <template v-if="action === 'merge' || action === 'move'">
            <label
              >{{ action === 'merge' ? '合併至詞條' : '移至詞條之前'
              }}<input
                v-model="query"
                class="field"
                placeholder="搜尋詞條、釋義或讀音"
                @keydown.enter.prevent="search"
            /></label>
            <UButton size="xs" color="neutral" @click="search">搜尋</UButton>
            <p v-if="candidateTotal > candidates.length" class="muted">
              顯示前 {{ candidates.length }} 筆，共
              {{ candidateTotal }} 筆；可輸入更精確的字詞。
            </p>
            <select
              v-model="destination"
              class="field"
              :size="Math.min(Math.max(candidates.length, 2), 7)"
            >
              <option v-for="row in candidates" :key="row.id" :value="row.id">
                {{ row.representativeChar?.display || row.sourceKey || row.id }}
                · {{ row.definitionRaw }}
              </option>
            </select>
            <label v-if="action === 'move'"
              ><input v-model="moveToEnd" type="checkbox" /> 移至最後</label
            >
          </template>
          <UButton
            size="sm"
            :loading="loading"
            :disabled="!canPreview"
            @click="fetchPreview"
            >預覽</UButton
          >
          <template v-if="preview">
            <div class="preview-title">確認以下內容</div>
            <div v-for="row in preview.rows" :key="row.id" class="row-summary">
              <strong>{{ row.sourceKey || row.id }}</strong>
              <div>{{ row.definitionRaw || '—' }}</div>
            </div>
            <template v-if="action === 'merge'">
              <p class="muted">
                合併後保留目標詞條，來源詞條移至回收站。釋義引用保留原文。
              </p>
              <table>
                <thead>
                  <tr>
                    <th>方言列</th>
                    <th>來源</th>
                    <th>目標</th>
                    <th>合併結果</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="item in mergedCells" :key="item.columnId">
                    <th>{{ columnLabel(item.columnId) }}</th>
                    <td>{{ item.source || '—' }}</td>
                    <td>{{ item.target || '—' }}</td>
                    <td>
                      <template v-if="item.conflict">
                        <textarea
                          v-model="values[item.columnId]"
                          class="field"
                          aria-label="合併結果"
                          rows="2"
                          @input="confirmedConflicts[item.columnId] = false"
                        /><label
                          ><input
                            v-model="confirmedConflicts[item.columnId]"
                            type="checkbox"
                          />
                          確認此結果</label
                        ></template
                      ><span v-else>{{ item.result || '—' }}</span>
                      <div
                        v-if="mergeWarnings[item.columnId]?.length"
                        class="warning"
                      >
                        {{ mergeWarnings[item.columnId]?.join('；') }}
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </template>
            <template v-if="action === 'split' && sourceRow">
              <p>選擇移到新詞條的義項，原詞條保留其他義項。</p>
              <label
                v-for="sense in senses.senses"
                :key="sense.index"
                class="sense"
                ><input
                  type="checkbox"
                  :checked="selectedSenses.includes(sense.index)"
                  @change="toggleSense(sense.index)"
                />
                {{ sense.index }}. {{ sense.text }}</label
              >
              <p v-if="senses.warnings.length" class="warning">
                {{ senses.warnings.join('；') }}
              </p>
              <label
                >原詞條釋義<textarea
                  v-model="retainedDefinition"
                  class="field"
                  rows="3"
                />
              </label>
              <label
                >新詞條釋義<textarea
                  v-model="splitDefinition"
                  class="field"
                  rows="3"
                />
              </label>
              <p class="muted">
                請逐列確認方音歸屬；圈號只作提示，原文保持不變。
              </p>
              <table>
                <thead>
                  <tr>
                    <th>方言列</th>
                    <th>原值與引用</th>
                    <th>分配</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="cell in splitCells" :key="cell.id">
                    <th>{{ columnLabel(cell.id) }}</th>
                    <td>
                      {{ cell.raw }}
                      <span v-if="cell.references.length" class="muted"
                        >（{{ cell.references.join('、') }}）</span
                      ><span v-else class="warning">（無義項引用）</span>
                      <div v-if="cell.warnings.length" class="warning">
                        {{ cell.warnings.join('；') }}
                      </div>
                    </td>
                    <td>
                      <select v-model="assignments[cell.id]" class="field">
                        <option value="">選擇</option>
                        <option value="keep">保留原行</option>
                        <option value="move">移至新行</option>
                        <option value="copy">兩行保留</option>
                      </select>
                    </td>
                  </tr>
                </tbody>
              </table>
            </template>
            <p v-if="action === 'delete'" class="warning">
              詞條將移至回收站，可從回收站還原。
            </p>
            <p
              v-if="action === 'restore' && preview.restoreMerge"
              class="warning"
            >
              還原來源詞條時，目標詞條亦會回復合併前內容。<template
                v-if="preview.restoreMerge.conflict"
                >目標已有後續修改，請先處理衝突。</template
              >
            </p>
            <p
              v-if="action === 'undoSplit' && preview.restoreSplit"
              class="warning"
            >
              原詞條會回復拆分前內容，新詞條移至回收站。<template
                v-if="preview.restoreSplit.conflict"
                >詞條已有後續修改，請先處理衝突。</template
              >
            </p>
          </template>
          <p v-if="error" class="error">{{ error }}</p>
        </div>
        <footer>
          <UButton color="neutral" variant="soft" @click="close(false)"
            >取消</UButton
          ><UButton
            :loading="submitting"
            :disabled="!canCommit"
            @click="commit"
            >{{ labels[action] }}</UButton
          >
        </footer>
      </div>
    </template>
  </UModal>
</template>
<script setup lang="ts">
import {
  getFaanjyutSenseReferenceWarnings,
  parseFaanjyutSenses,
  parseFaanjyutSenseReferences,
} from '~shared/faanjyut-senses'
import type { WorkspaceColumn, WorkspaceRow } from '~/types/faanjyut-workspace'
type Action = 'merge' | 'split' | 'move' | 'delete' | 'restore' | 'undoSplit'
type Cell = { raw?: string; state: string; version?: number }
type PreviewRow = {
  id: string
  sourceKey?: string
  definitionRaw?: string
  cells: Record<string, Cell>
}
type Preview = {
  action: Action
  rows: PreviewRow[]
  revision: Record<string, number>
  conflicts: Array<{
    columnId: string
    sourceValue: string
    targetValue: string
  }>
  restoreMerge?: { targetId: string; conflict: boolean }
  restoreSplit?: { targetId: string; conflict: boolean }
}
const props = defineProps<{
  open: boolean
  action: Action
  lexemeId?: string | null
  columns: WorkspaceColumn[]
}>()
const emit = defineEmits<{ 'update:open': [boolean]; committed: [] }>()
const labels: Record<Action, string> = {
  merge: '合併詞條',
  split: '拆分詞條',
  move: '移動詞條',
  delete: '刪除詞條',
  restore: '還原詞條',
  undoSplit: '還原拆分',
}
const query = ref(''),
  destination = ref(''),
  moveToEnd = ref(false),
  candidates = ref<WorkspaceRow[]>([]),
  candidateTotal = ref(0),
  preview = ref<Preview | null>(null)
const loading = ref(false),
  submitting = ref(false),
  error = ref(''),
  values = ref<Record<string, string>>({}),
  confirmedConflicts = ref<Record<string, boolean>>({}),
  assignments = ref<Record<string, '' | 'keep' | 'move' | 'copy'>>({}),
  selectedSenses = ref<number[]>([]),
  splitDefinition = ref(''),
  retainedDefinition = ref('')
let requestGeneration = 0
const canPreview = computed(
  () =>
    !!props.lexemeId &&
    ((props.action !== 'merge' && props.action !== 'move') ||
      !!destination.value ||
      (props.action === 'move' && moveToEnd.value)),
)
const sourceRow = computed(() =>
  preview.value?.rows.find((row) => row.id === props.lexemeId),
)
const senses = computed(() =>
  parseFaanjyutSenses(sourceRow.value?.definitionRaw || ''),
)
const splitCells = computed(() =>
  Object.entries(sourceRow.value?.cells || {})
    .filter(
      ([id, cell]) =>
        props.columns.find((column) => column.id === id)?.sourceColumnLetter !==
          'CZ' &&
        cell.state !== 'null' &&
        cell.state !== 'cleared',
    )
    .map(([id, cell]) => ({
      id,
      raw: cell.state === 'absent' ? '_' : cell.raw || '',
      references: parseFaanjyutSenseReferences(cell.raw || ''),
      warnings: getFaanjyutSenseReferenceWarnings(
        cell.raw || '',
        senses.value.senses,
      ),
    })),
)
const mergedCells = computed(() => {
  if (!preview.value) return []
  const sourceRowData = sourceRow.value,
    targetRowData = preview.value.rows.find((row) => row.id !== props.lexemeId)
  const ids = new Set([
    ...Object.keys(sourceRowData?.cells || {}),
    ...Object.keys(targetRowData?.cells || {}),
    ...preview.value.conflicts.map((c) => c.columnId),
  ])
  return [...ids]
    .map((columnId) => {
      const a = sourceRowData?.cells[columnId],
        b = targetRowData?.cells[columnId]
      const conflict = preview.value!.conflicts.find(
        (c) => c.columnId === columnId,
      )
      const source =
        conflict?.sourceValue ??
        (a?.state === 'absent' ? '_' : a?.state === 'normal' ? a.raw || '' : '')
      const target =
        conflict?.targetValue ??
        (b?.state === 'absent' ? '_' : b?.state === 'normal' ? b.raw || '' : '')
      return {
        columnId,
        source,
        target,
        result: target || source,
        conflict: !!conflict,
      }
    })
    .filter((item) => item.source || item.target || item.conflict)
})
const mergeWarnings = computed(() => {
  const definitionColumn = props.columns.find(
    (column) => column.sourceColumnLetter === 'CZ',
  )?.id
  const definition = mergedCells.value.find(
    (cell) => cell.columnId === definitionColumn,
  )
  const parsed = parseFaanjyutSenses(
    definition?.conflict
      ? values.value[definition.columnId] || ''
      : definition?.result || '',
  )
  return Object.fromEntries(
    mergedCells.value.map((cell) => [
      cell.columnId,
      cell.columnId === definitionColumn
        ? parsed.warnings
        : getFaanjyutSenseReferenceWarnings(
            cell.conflict ? values.value[cell.columnId] || '' : cell.result,
            parsed.senses,
          ),
    ]),
  )
})
const canCommit = computed(
  () =>
    !!preview.value &&
    !preview.value.restoreMerge?.conflict &&
    !preview.value.restoreSplit?.conflict &&
    (props.action !== 'merge' ||
      preview.value.conflicts.every(
        (c) => confirmedConflicts.value[c.columnId],
      )) &&
    (props.action !== 'split' ||
      (!!splitDefinition.value.trim() &&
        !!retainedDefinition.value.trim() &&
        selectedSenses.value.length > 0 &&
        selectedSenses.value.length < senses.value.senses.length &&
        splitCells.value.every((cell) => assignments.value[cell.id]))),
)
watch(
  () => [props.open, props.action, props.lexemeId],
  () => {
    requestGeneration++
    loading.value = false
    preview.value = null
    destination.value = ''
    query.value = ''
    candidates.value = []
    candidateTotal.value = 0
    values.value = {}
    assignments.value = {}
    selectedSenses.value = []
    splitDefinition.value = ''
    retainedDefinition.value = ''
    error.value = ''
    moveToEnd.value = false
  },
)
watch([destination, moveToEnd], () => {
  requestGeneration++
  loading.value = false
  preview.value = null
})
function close(open: boolean) {
  if (!open && submitting.value) return
  emit('update:open', open)
}
function columnLabel(id: string) {
  return props.columns.find((c) => c.id === id)?.label || id
}
async function search() {
  const generation = ++requestGeneration
  error.value = ''
  try {
    const list = await $fetch<{ data: { orderedIds: string[] } }>(
      '/api/faanjyut/workspace',
      { query: { q: query.value || undefined } },
    )
    const allIds = list.data.orderedIds.filter((id) => id !== props.lexemeId)
    const ids = allIds.slice(0, 120)
    const result = await $fetch<{ data: { rows: WorkspaceRow[] } }>(
      '/api/faanjyut/window',
      { method: 'POST', body: { ids, columnIds: [] } },
    )
    if (generation === requestGeneration) {
      candidates.value = result.data.rows
      candidateTotal.value = allIds.length
    }
  } catch (e: any) {
    if (generation === requestGeneration)
      error.value = e?.data?.message || e?.message || '搜尋失敗'
  }
}
async function fetchPreview() {
  if (!props.lexemeId) return
  const generation = ++requestGeneration
  loading.value = true
  error.value = ''
  preview.value = null
  try {
    const result = await $fetch<{ data: Preview }>('/api/faanjyut/rows', {
      method: 'POST',
      body: {
        action: props.action,
        lexemeId: props.lexemeId,
        targetId: props.action === 'merge' ? destination.value : undefined,
        beforeId:
          props.action === 'move' && !moveToEnd.value
            ? destination.value
            : undefined,
        preview: true,
      },
    })
    if (generation !== requestGeneration) return
    preview.value = result.data
    values.value = Object.fromEntries(
      result.data.conflicts.map((c) => [c.columnId, c.targetValue]),
    )
    confirmedConflicts.value = {}
    assignments.value = {}
    selectedSenses.value = []
    splitDefinition.value = ''
  } catch (e: any) {
    if (generation === requestGeneration)
      error.value = e?.data?.message || e?.message || '預覽失敗'
  } finally {
    if (generation === requestGeneration) loading.value = false
  }
}
function toggleSense(index: number) {
  selectedSenses.value = selectedSenses.value.includes(index)
    ? selectedSenses.value.filter((i) => i !== index)
    : [...selectedSenses.value, index]
  splitDefinition.value = senses.value.senses
    .filter((s) => selectedSenses.value.includes(s.index))
    .map((s) => `{${s.index}}${s.text}`)
    .join('$')
  retainedDefinition.value = senses.value.senses
    .filter((s) => !selectedSenses.value.includes(s.index))
    .map((s) => `{${s.index}}${s.text}`)
    .join('$')
  for (const cell of splitCells.value) {
    if (!cell.references.length || cell.warnings.length) continue
    const moved = cell.references.some((i) => selectedSenses.value.includes(i)),
      retained = cell.references.some((i) => !selectedSenses.value.includes(i))
    assignments.value[cell.id] =
      moved && retained ? 'copy' : moved ? 'move' : 'keep'
  }
}
async function commit() {
  if (
    !preview.value ||
    !props.lexemeId ||
    !canCommit.value ||
    !window.confirm('按預覽結果提交變更？')
  )
    return
  submitting.value = true
  error.value = ''
  try {
    const versions = Object.fromEntries(
      preview.value.rows.map((row) => [
        row.id,
        Object.fromEntries(
          Object.entries(row.cells).map(([id, cell]) => [
            id,
            cell.version || 0,
          ]),
        ),
      ]),
    )
    await $fetch('/api/faanjyut/rows', {
      method: 'POST',
      body: {
        action: props.action,
        lexemeId: props.lexemeId,
        targetId: props.action === 'merge' ? destination.value : undefined,
        beforeId:
          props.action === 'move' && !moveToEnd.value
            ? destination.value
            : undefined,
        revision: preview.value.revision,
        versions,
        values: props.action === 'merge' ? values.value : undefined,
        split:
          props.action === 'split'
            ? {
                definition: splitDefinition.value,
                retainedDefinition: retainedDefinition.value,
                cells: assignments.value,
              }
            : undefined,
      },
    })
    emit('committed')
    emit('update:open', false)
  } catch (e: any) {
    error.value = e?.data?.message || e?.message || '提交失敗'
  } finally {
    submitting.value = false
  }
}
</script>
<style scoped>
.dialog {
  background: var(--ui-bg);
  color: var(--ui-text);
  width: min(850px, 95vw);
  max-height: 90vh;
  display: flex;
  flex-direction: column;
}
.dialog header,
.dialog footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 1rem;
  border-bottom: 1px solid var(--ui-border);
}
.dialog h2 {
  font-size: 1.1rem;
  font-weight: 600;
}
.dialog footer {
  justify-content: flex-end;
  gap: 0.5rem;
  border-top: 1px solid var(--ui-border);
  border-bottom: 0;
}
.body {
  overflow: auto;
  padding: 1rem;
  display: grid;
  gap: 0.7rem;
}
.body label {
  display: grid;
  gap: 0.3rem;
}
.field {
  width: 100%;
  border: 1px solid var(--ui-border);
  background: var(--ui-bg);
  padding: 0.35rem;
}
.preview-title {
  font-weight: 600;
}
.row-summary {
  border: 1px solid var(--ui-border);
  padding: 0.5rem;
}
.muted {
  color: var(--ui-text-muted);
  font-size: 0.8rem;
}
.warning {
  color: var(--ui-warning);
  font-size: 0.85rem;
}
.error {
  color: var(--ui-error);
}
.sense {
  display: flex !important;
  align-items: start;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.85rem;
}
th,
td {
  text-align: left;
  border-bottom: 1px solid var(--ui-border);
  padding: 0.35rem;
  vertical-align: top;
}
</style>
