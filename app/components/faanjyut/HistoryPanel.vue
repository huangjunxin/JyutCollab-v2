<template>
  <div class="filter-strip">
    <button v-if="target.columnId" class="mini-pill" :aria-pressed="!wholeRow" @click="wholeRow = false">本格</button>
    <button class="mini-pill" :aria-pressed="!columnId" @click="wholeRow = true">整行</button>
  </div>
  <p v-if="error" class="error" role="alert">{{ error }} <button class="link" @click="load()">重試</button></p>
  <article v-for="(item, index) in history" :key="item.id" class="record">
    <div class="meta">
      {{ item.userDisplay || faanJyutHistoryActorLabel(item.userId) }} <time class="ml-2">{{ formatFaanJyutDateTime(item.createdAt) }}</time>
    </div>
    <template v-if="'action' in item">
      <strong>{{ actions[item.action] || item.action }}</strong>
      <span v-if="item.undoneAt" class="ml-2">已還原</span>
      <div>
        <template v-for="side in sides" :key="side">
          <template v-if="item[side]">
            <span v-if="side === 'target'">{{ item.action === 'move' ? ' 移至此詞之前 ' : ' → ' }}</span>
            <NuxtLink v-if="item[side]!.archived" :to="'/faanjyut/lexemes/' + (side === 'source' ? item.sourceId : item.targetId)" class="link">
              {{ item[side]!.label }}（已移除）
            </NuxtLink>
            <button v-else class="link" @click="navigateRow(item, side)">{{ item[side]!.label }}</button>
          </template>
        </template>
        <span v-if="item.action === 'move' && !item.targetId"> → 最後</span>
      </div>
      <button
        v-if="writeEnabled && user?.role === 'admin' && item.canUndoSplit && !item.target?.archived"
        class="link" @click="emit('undoSplit', item.sourceId)"
      >還原拆分</button>
    </template>
    <template v-else>
      <button v-if="!columnId" class="link" @click="emit('navigate', address(item))">
        {{ columnsById.get(item.columnId)?.label || item.columnId }}
      </button>
      <span class="meta">第 {{ item.version }} 版{{ item.version === item.currentVersion ? '（目前）' : '' }}</span>
      <div class="diff-line">
        <template v-for="(seg, idx) in diffStrings(display(item, true), display(item, false))" :key="idx">
          <del v-if="seg.type === 'remove'" class="diff-del">{{ seg.text }}</del>
          <ins v-else-if="seg.type === 'add'" class="diff-add">{{ seg.text }}</ins>
          <span v-else>{{ seg.text }}</span>
        </template>
      </div>
      <template v-if="writeEnabled && columnsById.get(item.columnId)?.canEdit">
        <div v-if="confirmation?.id === item.id" class="confirm-row">
          <span>還原為「{{ display(item, confirmation.before) }}」？</span>
          <button class="link" @click="confirmRestore(item, confirmation.before)">確認還原</button>
          <button class="link" @click="confirmation = null">取消</button>
        </div>
        <template v-else>
          <button class="link" @click="confirmation = { id: item.id, before: true }">
            {{ columnId && !more && index === history.length - 1 ? '還原原始值' : '還原修改前' }}
          </button>
          <button v-if="item.currentVersion !== item.version" class="link" @click="confirmation = { id: item.id, before: false }">
            還原修改後
          </button>
        </template>
      </template>
    </template>
  </article>
  <button v-if="more && !error" class="link" :disabled="loading" @click="load()">載入更早歷史</button>
  <p v-if="loading" class="muted" role="status">載入中…</p>
  <p v-else-if="!history.length && !error" class="muted">沒有歷史記錄</p>
</template>

<script setup lang="ts">
import type { CellAddress, WorkspaceColumn } from '~/types/faanjyut-workspace'
import { extractFaanJyutError, faanJyutHistoryActorLabel, formatFaanJyutDateTime } from '~/utils/faanjyutFormat'
import { diffStrings } from '~/utils/faanjyutDiff'

interface RecordInfo {
  id: string
  userId: string
  userDisplay?: string
  createdAt: string
}
interface Change extends RecordInfo {
  columnId: string
  previousState?: string
  state?: string
  previousValue: string
  value: string
  version: number
  currentVersion: number
}
interface RowAction extends RecordInfo {
  action: string
  sourceId: string
  targetId?: string
  source?: { label: string; archived: boolean }
  target?: { label: string; archived: boolean }
  undoneAt?: string
  canUndoSplit: boolean
}
type Timeline = Array<Change | RowAction>
const props = defineProps<{
  target: { lexemeId: string; columnId?: string | null }
  columns: WorkspaceColumn[]
  writeEnabled?: boolean
}>()
const emit = defineEmits<{
  navigate: [CellAddress]
  restore: [{ target: CellAddress; value: string; expectedVersion: number; restoreNull: boolean }]
  undoSplit: [string]
}>()

const { user } = useAuth()
const actions: Record<string, string> = {
  move: '移動詞條', delete: '刪除詞條', restore: '還原詞條', split: '拆分詞條',
  merge: '合併詞條', undoSplit: '還原拆分', restoreMerge: '還原合併',
}
const sides = ['source', 'target'] as const
const wholeRow = ref(true)
const columnId = computed(() => wholeRow.value ? undefined : props.target.columnId || undefined)
const columnsById = computed(() => new Map(props.columns.map((column) => [column.id, column])))
const history = ref<Timeline>([])
const more = ref(false)
const loading = ref(false)
const error = ref('')
const confirmation = ref<{ id: string; before: boolean } | null>(null)
let request = 0

function display(item: Change, before: boolean) {
  const state = before ? item.previousState : item.state
  const raw = before ? item.previousValue : item.value
  return raw === '_' ? '無此詞' : raw || (state === 'null' ? '未填' : '已清空')
}
function address(item: Change) {
  return { lexemeId: props.target.lexemeId, columnId: item.columnId }
}
function navigateRow(item: RowAction, side: 'source' | 'target') {
  const id = side === 'source' ? item.sourceId : item.targetId
  const column = props.target.columnId || props.columns[0]?.id
  if (id && column) emit('navigate', { lexemeId: id, columnId: column })
}
function confirmRestore(item: Change, before: boolean) {
  confirmation.value = null
  emit('restore', {
    target: address(item),
    value: (before ? item.previousValue : item.value) ?? '',
    restoreNull: (before ? item.previousState : item.state) === 'null',
    expectedVersion: item.currentVersion,
  })
}

async function load() {
  if (loading.value) return
  const current = request
  loading.value = true
  error.value = ''
  try {
    const { data } = await $fetch<{ data: { history: Timeline; hasMore: boolean } }>('/api/faanjyut/history', {
      query: { lexemeId: props.target.lexemeId, columnId: columnId.value, skip: history.value.length },
    })
    if (current !== request) return
    history.value.push(...data.history)
    more.value = data.hasMore
  } catch (e) {
    if (current === request) error.value = extractFaanJyutError(e, '載入歷史失敗')
  } finally {
    if (current === request) loading.value = false
  }
}
function reload() {
  request++
  history.value = []
  confirmation.value = null
  loading.value = false
  more.value = false
  return load()
}
watch([() => props.target.lexemeId, columnId], reload, { immediate: true })
defineExpose({ reload })
</script>

<style scoped>
.diff-line { margin: 4px 0; white-space: pre-wrap; }
.diff-del { background: var(--fj-del-bg); color: var(--fj-del-fg); padding: 0 2px; }
.diff-add { background: var(--fj-add-bg); color: var(--fj-add-fg); padding: 0 2px; }
.confirm-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
</style>
