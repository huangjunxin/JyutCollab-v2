<template>
  <div class="filter-strip">
    <select v-model="mode" class="mini-pill" aria-label="修改分組">
      <option value="operation">合併同批修改</option>
      <option value="all">逐格顯示</option>
      <option value="person">每人最近一格</option>
    </select>
    <button class="mini-pill" :aria-pressed="onlyOthers" @click="onlyOthers = !onlyOthers">僅看他人</button>
    <button class="mini-pill" :aria-pressed="onlyColumn" :disabled="!columnId && !onlyColumn" @click="onlyColumn = !onlyColumn">
      僅當前列
    </button>
  </div>
  <p v-if="error" class="error" role="alert">
    {{ error }}
    <button class="link" @click="load()">重試</button>
  </p>
  <article v-for="item in entries" :key="item.id" class="record">
    <div class="meta">
      <span>{{ item.userDisplay || faanJyutHistoryActorLabel(item.userId) }}</span>
      <time :datetime="item.createdAt">{{ formatFaanJyutDateTime(item.createdAt) }}</time>
    </div>
    <button
      v-if="mode === 'operation' && item.operationId && (item.count > 1 || onlyColumn)"
      class="link"
      :aria-expanded="!!expanded[item.id]"
      @click="toggle(item)"
    >
      {{ expanded[item.id] ? '收合' : '展開' }}{{ onlyColumn ? '本列' : '這批' }} {{ item.count }} 格
    </button>
    <template v-if="expanded[item.id]">
      <button v-if="onlyColumn" class="link ml-3" :disabled="expanded[item.id]!.loading" @click="expand(item, !expanded[item.id]!.allColumns)">
        {{ expanded[item.id]!.allColumns ? '只看本列' : '查看整批' }}
      </button>
      <div v-if="expanded[item.id]!.summary" class="summary-box">
        <p class="text-xs">{{ expanded[item.id]!.allColumns ? '整批' : '本列' }}共 {{ expanded[item.id]!.summary!.rows }} 行，{{ expanded[item.id]!.summary!.cells }} 格</p>
        <BatchSummary :counts="expanded[item.id]!.summary!.columns" :labels="labels" />
      </div>
    </template>
    <button
      v-for="change in expanded[item.id]?.activity.length ? expanded[item.id]!.activity : [item]"
      :key="change.id" class="change"
      :class="{ focused: selectedId === change.id }"
      @click="navigate(change)"
    >
      <span class="link flex flex-wrap gap-x-2">
        <span>{{ change.lexemeLabel }}</span><span>{{ labels.get(change.columnId) || change.columnId }}</span>
      </span>
      <span>{{ display(change.previousValue, change.previousState) }} → {{ display(change.value, change.state) }}</span>
    </button>
    <template v-if="expanded[item.id]">
      <p v-if="expanded[item.id]!.error" class="error">{{ expanded[item.id]!.error }}</p>
      <button v-if="expanded[item.id]!.hasMore" class="link" :disabled="expanded[item.id]!.loading" @click="load(item)">
        {{ expanded[item.id]!.loading ? '載入中…' : '載入這批其餘修改' }}
      </button>
    </template>
  </article>
  <button v-if="more && !error" class="link mt-2" :disabled="loading" @click="load()">載入更多修改</button>
  <p v-if="loading" class="muted" role="status">載入中…</p>
  <p v-else-if="!error && !entries.length" class="muted">沒有近期修改</p>
</template>

<script setup lang="ts">
import BatchSummary from './BatchSummary.vue'
import type { BatchCounts } from '~shared/faanjyut-batch'
import type { CellAddress, WorkspaceColumn } from '~/types/faanjyut-workspace'
import { extractFaanJyutError, faanJyutHistoryActorLabel, formatFaanJyutDateTime } from '~/utils/faanjyutFormat'

interface Activity extends CellAddress {
  id: string
  lexemeLabel: string
  operationId?: string
  count: number
  previousValue: string
  value: string
  previousState?: string
  state?: string
  userDisplay?: string
  userId: string
  createdAt: string
}
interface Page {
  activity: Activity[]
  hasMore: boolean
  summary?: { rows: number; cells: number; columns: (BatchCounts & { columnId: string })[] }
}
type Group = Page & { loading: boolean; error: string; allColumns: boolean }
const props = defineProps<{ columnId?: string | null; columns: WorkspaceColumn[] }>()
const emit = defineEmits<{ navigate: [CellAddress] }>()
const mode = ref<'all' | 'person' | 'operation'>('operation')
const onlyColumn = ref(false)
const onlyOthers = ref(false)
const column = computed(() => onlyColumn.value ? props.columnId || undefined : undefined)
const labels = computed(() => new Map(props.columns.map((item) => [item.id, item.label])))
const entries = ref<Activity[]>([])
const expanded = ref<Record<string, Group>>({})
const selectedId = ref('')
const more = ref(false)
const loading = ref(false)
const error = ref('')
let request = 0

function display(raw: string, state?: string) {
  return raw === '_' ? '無此詞' : raw || (state === 'null' ? '未填' : '已清空')
}
function navigate(item: Activity) {
  selectedId.value = item.id
  emit('navigate', { lexemeId: item.lexemeId, columnId: item.columnId })
}
function toggle(item: Activity) {
  if (expanded.value[item.id]) delete expanded.value[item.id]
  else expand(item, !onlyColumn.value)
}
function expand(item: Activity, allColumns: boolean) {
  expanded.value[item.id] = { activity: [], hasMore: true, loading: false, error: '', allColumns }
  void load(item)
}
async function load(item?: Activity) {
  const group = item && expanded.value[item.id]
  if (group ? group.loading : loading.value) return
  const current = request
  if (group) {
    group.loading = true
    group.error = ''
  } else {
    loading.value = true
    error.value = ''
  }
  try {
    const { data } = await $fetch<{ data: Page }>('/api/faanjyut/activity', {
      query: {
        mode: mode.value,
        columnId: group?.allColumns ? undefined : column.value,
        onlyOthers: onlyOthers.value ? 'true' : undefined,
        operationId: item?.operationId,
        skip: group ? group.activity.length : entries.value.length,
      },
    })
    if (current !== request) return
    if (group) {
      if (data.summary) group.summary = data.summary
      group.activity.push(...data.activity)
      group.hasMore = data.hasMore
    } else {
      entries.value.push(...data.activity)
      more.value = data.hasMore
    }
  } catch (e) {
    if (current !== request) return
    const message = extractFaanJyutError(e, '載入修改失敗')
    if (group) group.error = message
    else error.value = message
  } finally {
    if (group) group.loading = false
    else if (current === request) loading.value = false
  }
}

watch([mode, onlyOthers, column], () => {
  request++
  entries.value = []
  expanded.value = {}
  selectedId.value = ''
  loading.value = false
  more.value = false
  void load()
}, { immediate: true })
</script>

<style scoped>
.meta { display: flex; justify-content: space-between; flex-wrap: wrap; gap: .2rem .5rem; }
.summary-box { margin-top: .4rem; padding: .4rem; background: var(--ui-bg-muted); border-radius: .3rem; }
.change { display: grid; width: 100%; gap: 2px; text-align: left; padding: 5px 3px; cursor: pointer; overflow-wrap: anywhere; }
.change:hover, .change.focused { background: var(--jc-accent-soft) }
</style>
