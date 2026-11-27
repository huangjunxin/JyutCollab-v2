<template>
  <UModal :open="open" :title="labels[action]" @update:open="close">
    <template #content>
      <div class="dialog">
        <header>
          <h2>{{ labels[action] }}</h2>
          <button type="button" class="close-btn" aria-label="關閉" @click="close(false)">
            ×
          </button>
        </header>
        <div class="body">
          <template v-if="action === 'merge' || action === 'move'">
            <label>
              {{ action === 'merge' ? '合併至詞條' : '移至詞條之前' }}
              <input
                v-model="query"
                class="field"
                placeholder="搜尋詞條、釋義或讀音"
                @keydown.enter.prevent="search"
              />
            </label>
            <UButton size="xs" color="neutral" :loading="searching" @click="search">
              搜尋
            </UButton>
            <p v-if="candidateTotal > candidates.length" class="muted">
              顯示前 {{ candidates.length }} 筆，共 {{ candidateTotal }} 筆；可輸入更精確的字詞。
            </p>
            <select
              v-model="destination"
              class="field"
              aria-label="選擇目標詞條"
              :size="Math.min(Math.max(candidates.length, 2), 7)"
            >
              <option v-for="row in candidates" :key="row.id" :value="row.id">
                {{ row.representativeChar?.display || row.sourceKey || row.id }}
                · {{ row.definitionRaw }}
              </option>
            </select>
            <label v-if="action === 'move'" class="checkbox-inline">
              <input v-model="moveToEnd" type="checkbox" /> 移至最後
            </label>
          </template>
          <UButton
            size="sm"
            :loading="loading"
            :disabled="!canPreview"
            @click="fetchPreview"
          >
            預覽
          </UButton>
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
                        />
                        <label class="checkbox-inline">
                          <input
                            v-model="confirmedConflicts[item.columnId]"
                            type="checkbox"
                          />
                          確認此結果
                        </label>
                      </template>
                      <span v-else>{{ item.result || '—' }}</span>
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
              >
                <input
                  type="checkbox"
                  :checked="selectedSenses.includes(sense.index)"
                  @change="toggleSense(sense.index)"
                />
                {{ sense.index }}. {{ sense.text }}
              </label>
              <p v-if="senses.warnings.length" class="warning">
                {{ senses.warnings.join('；') }}
              </p>
              <label>
                原詞條釋義
                <textarea
                  v-model="retainedDefinition"
                  class="field"
                  rows="3"
                />
              </label>
              <label>
                新詞條釋義
                <textarea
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
                      <span v-if="cell.references.length" class="muted">
                        （{{ cell.references.join('、') }}）
                      </span>
                      <span v-else class="warning">（無義項引用）</span>
                      <div v-if="cell.warnings.length" class="warning">
                        {{ cell.warnings.join('；') }}
                      </div>
                    </td>
                    <td>
                      <select
                        v-model="assignments[cell.id]"
                        class="field"
                        :aria-label="`${columnLabel(cell.id)}分配`"
                      >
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
              還原來源詞條時，目標詞條亦會回復合併前內容。
              <template v-if="preview.restoreMerge.conflict">
                目標已有後續修改，請先處理衝突。
              </template>
            </p>
            <p
              v-if="action === 'undoSplit' && preview.restoreSplit"
              class="warning"
            >
              原詞條會回復拆分前內容，新詞條移至回收站。
              <template v-if="preview.restoreSplit.conflict">
                詞條已有後續修改，請先處理衝突。
              </template>
            </p>
          </template>
          <p v-if="error" class="error">{{ error }}</p>
        </div>
        <footer>
          <template v-if="confirmingCommit">
            <span class="muted">確認按預覽結果執行「{{ labels[action] }}」？</span>
            <UButton
              color="neutral"
              variant="soft"
              :disabled="submitting"
              @click="() => { confirmingCommit = false }"
            >返回</UButton>
            <UButton
              color="primary"
              :loading="submitting"
              :disabled="!canCommit"
              @click="commit"
            >確認提交</UButton>
          </template>
          <template v-else>
            <UButton color="neutral" variant="soft" @click="close(false)">
              取消
            </UButton>
            <UButton
              :loading="submitting"
              :disabled="!canCommit"
              @click="() => { confirmingCommit = true }"
            >{{ labels[action] }}</UButton>
          </template>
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
  type FaanjyutSense,
} from '~shared/faanjyut-senses'
import type { WorkspaceColumn, WorkspaceRow } from '~/types/faanjyut-workspace'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'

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

const query = ref('')
const destination = ref('')
const moveToEnd = ref(false)
const candidates = ref<WorkspaceRow[]>([])
const candidateTotal = ref(0)
const preview = ref<Preview | null>(null)
const loading = ref(false)
const searching = ref(false)
const submitting = ref(false)
const confirmingCommit = ref(false)
const error = ref('')
const values = ref<Record<string, string>>({})
const confirmedConflicts = ref<Record<string, boolean>>({})
const assignments = ref<Record<string, '' | 'keep' | 'move' | 'copy'>>({})
const selectedSenses = ref<number[]>([])
const splitDefinition = ref('')
const retainedDefinition = ref('')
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
  const sourceRowData = sourceRow.value
  const targetRowData = preview.value.rows.find(
    (row) => row.id !== props.lexemeId,
  )
  const ids = new Set([
    ...Object.keys(sourceRowData?.cells || {}),
    ...Object.keys(targetRowData?.cells || {}),
    ...preview.value.conflicts.map((c) => c.columnId),
  ])
  return [...ids]
    .map((columnId) => {
      const a = sourceRowData?.cells[columnId]
      const b = targetRowData?.cells[columnId]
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
    searching.value = false
    confirmingCommit.value = false
    preview.value = null
    destination.value = ''
    query.value = ''
    candidates.value = []
    candidateTotal.value = 0
    values.value = {}
    confirmedConflicts.value = {}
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
  confirmingCommit.value = false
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
  searching.value = true
  error.value = ''
  try {
    const trimmed = query.value.trim()
    if (!trimmed) {
      const res = await $fetch<{
        data: { rows: WorkspaceRow[]; pagination: { total: number } }
      }>('/api/faanjyut/matrix', {
        query: { page: 1, perPage: 50, columns: '' },
      })
      if (generation === requestGeneration) {
        candidates.value = res.data.rows.filter(
          (row) => row.id !== props.lexemeId,
        )
        candidateTotal.value = res.data.pagination.total
      }
      return
    }
    const searchRes = await $fetch<{
      data: {
        groups: Array<{ hits: Array<{ lexemeId: string }> }>
      }
    }>('/api/faanjyut/search', {
      query: { q: trimmed, limit: 30 },
    })
    const uniqueIds = [
      ...new Set(
        searchRes.data.groups
          .flatMap((g) => g.hits.map((h) => h.lexemeId))
          .filter((id) => id && id !== props.lexemeId),
      ),
    ]
    if (!uniqueIds.length) {
      if (generation === requestGeneration) {
        candidates.value = []
        candidateTotal.value = 0
      }
      return
    }
    const ids = uniqueIds.slice(0, 120)
    const result = await $fetch<{ data: { rows: WorkspaceRow[] } }>(
      '/api/faanjyut/window',
      { method: 'POST', body: { ids, columnIds: [] } },
    )
    if (generation === requestGeneration) {
      candidates.value = result.data.rows
      candidateTotal.value = uniqueIds.length
    }
  } catch (e: unknown) {
    if (generation === requestGeneration) {
      error.value = extractFaanJyutError(e, '搜尋失敗')
    }
  } finally {
    if (generation === requestGeneration) searching.value = false
  }
}

async function fetchPreview() {
  if (!props.lexemeId) return
  const generation = ++requestGeneration
  loading.value = true
  confirmingCommit.value = false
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
    retainedDefinition.value = ''
  } catch (e: unknown) {
    if (generation === requestGeneration) {
      error.value = extractFaanJyutError(e, '預覽失敗')
    }
  } finally {
    if (generation === requestGeneration) loading.value = false
  }
}

function formatReindexedSenses(list: FaanjyutSense[]): string {
  if (list.length === 0) return ''
  if (
    list.length === 1 &&
    !list[0]!.text.includes('；') &&
    !list[0]!.text.includes(';')
  ) {
    return list[0]!.text
  }
  return list.map((s, idx) => `{${idx + 1}}${s.text}`).join('$')
}

function toggleSense(index: number) {
  selectedSenses.value = selectedSenses.value.includes(index)
    ? selectedSenses.value.filter((i) => i !== index)
    : [...selectedSenses.value, index]
  splitDefinition.value = formatReindexedSenses(
    senses.value.senses.filter((s) => selectedSenses.value.includes(s.index)),
  )
  retainedDefinition.value = formatReindexedSenses(
    senses.value.senses.filter((s) => !selectedSenses.value.includes(s.index)),
  )
  for (const cell of splitCells.value) {
    if (!cell.references.length || cell.warnings.length) continue
    const moved = cell.references.some((i) => selectedSenses.value.includes(i))
    const retained = cell.references.some(
      (i) => !selectedSenses.value.includes(i),
    )
    assignments.value[cell.id] =
      moved && retained ? 'copy' : moved ? 'move' : 'keep'
  }
}

async function commit() {
  if (!preview.value || !props.lexemeId || !canCommit.value) return
  submitting.value = true
  error.value = ''
  try {
    const versions =
      props.action === 'move'
        ? undefined
        : Object.fromEntries(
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
        ...(props.action === 'move'
          ? {}
          : { revision: preview.value.revision, versions }),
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
  } catch (e: unknown) {
    confirmingCommit.value = false
    error.value = extractFaanJyutError(e, '提交失敗')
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
.close-btn {
  font-size: 1.25rem;
  cursor: pointer;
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
.checkbox-inline {
  display: flex !important;
  align-items: center;
  gap: 0.4rem;
}
.field {
  width: 100%;
  border: 1px solid var(--ui-border);
  background: var(--ui-bg);
  padding: 0.35rem;
}
.field:focus-visible,
.close-btn:focus-visible {
  outline: 2px solid var(--jc-accent);
  outline-offset: 1px;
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
  color: #d97706;
  font-size: 0.85rem;
}
:global(.dark) .warning {
  color: #fbbf24;
}
.error {
  color: #dc2626;
}
:global(.dark) .error {
  color: #f87171;
}
.sense {
  display: flex !important;
  align-items: start;
  gap: 0.4rem;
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
