<template>
  <UModal v-model:open="open" title="查找和替換" :ui="{ content: 'max-w-4xl' }">
    <template #body>
      <form class="space-y-3 text-sm" @submit.prevent="preview">
        <div class="flex flex-wrap gap-2 items-center">
          <strong>當前結果 {{ orderedIds.length }} 行</strong>
          <FaanjyutColumnChoice v-model="ids" :columns="writable" />
        </div>
        <div class="grid gap-2 sm:grid-cols-2">
          <label>查找<input v-model="term" autofocus maxlength="100" placeholder="輸入查找內容" /></label>
          <label>替換為<input v-model="replacement" maxlength="5000" placeholder="留空可刪除匹配的文字" /></label>
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <label><input v-model="regex" type="checkbox" /> 正則表達式</label>
          <label><input v-model="caseSensitive" type="checkbox" /> 區分大小寫</label>
          <span v-if="regex" class="text-muted">用 $1、$2 引用捕獲組</span>
          <UButton type="submit" class="ml-auto" :loading="busy" :disabled="!term || !ids.length || ids.length > 32 || !orderedIds.length">預覽替換</UButton>
        </div>
        <p v-if="ids.length > 32 || !writable.length" class="text-error">{{ writable.length ? '最多可選 32 列' : '沒有可替換的列' }}</p>
        <p v-if="error" role="alert" class="text-error">{{ error }}</p>
      </form>
      <template v-if="results">
        <p v-if="!results.length" class="mt-4">沒有需要替換的單元格</p>
        <div v-else class="mt-4 text-sm">
          <div class="flex items-center gap-3 flex-wrap">
            <label><input type="checkbox" :checked="!!changes.length && changes.length === available.length"
              :indeterminate="!!changes.length && changes.length < available.length" @change="toggleAll" /> 全選</label>
            <span>共 {{ results.length }} 格，已選 {{ changes.length }} 格</span>
            <strong v-if="clears" class="text-error">將清空 {{ clears }} 格</strong>
            <span v-if="pages > 1" class="ml-auto">
              <button :disabled="page === 0" @click="page--">上一頁</button>
              {{ page + 1 }} / {{ pages }}
              <button :disabled="page + 1 >= pages" @click="page++">下一頁</button>
            </span>
          </div>
          <div :key="page" class="max-h-[38dvh] overflow-auto mt-2">
            <table class="w-full text-left">
              <thead><tr><th>位置</th><th>原文</th><th>替換後</th><th></th></tr></thead>
              <tbody>
                <tr v-for="item in results.slice(page * 50, page * 50 + 50)" :key="addressKey(item)">
                  <td><label><input v-model="item.selected" type="checkbox" :disabled="!!item.reason" />
                    #{{ positions.get(item.lexemeId) }} {{ labels.get(item.columnId) }}</label></td>
                  <td>{{ item.before }}</td>
                  <td :class="{ 'text-error': !item.value }">{{ item.value || '清空' }}</td>
                  <td><span v-if="item.reason">{{ item.reason }}</span>
                    <button v-else type="button" :disabled="batchBusy" @click="apply([item], true)">替換此格</button></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </template>
    </template>
    <template #footer>
      <UButton color="neutral" variant="outline" class="ml-auto" @click="() => { open = false }">關閉</UButton>
      <UButton :color="clears ? 'error' : 'primary'" :disabled="!changes.length || busy || batchBusy || !canWrite" @click="apply(changes)">
        確認替換 {{ changes.length }} 格
      </UButton>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { CellAddress, WorkspaceRow } from '~/types/faanjyut-workspace'
import type { useFaanjyutWorkspace } from '~/composables/useFaanjyutWorkspace'
import { addressKey } from '~/composables/useFaanjyutDrafts'
import { isThemeColumn } from '~/utils/faanjyutGrid'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'
import { faanJyutCellState } from '~shared/faanjyut'

type Change = CellAddress & { before: string; value: string; baseVersion: number }
type Item = Change & { selected: boolean; reason: string }
const emit = defineEmits<{ replaced: [] }>()
const props = defineProps<{ workspace: ReturnType<typeof useFaanjyutWorkspace>; initial: string; columnId?: string }>()
const open = defineModel<boolean>('open', { required: true })
const { columns, orderedIds, batchBlocker, batchEdit, batchBusy, canWrite, awaitPendingSaves } = props.workspace
const writable = computed(() => columns.value.filter(c => c.canEdit && !isThemeColumn(c)))
const labels = computed(() => new Map(writable.value.map(c => [c.id, c.label])))
const ids = ref(writable.value.filter(c => c.id === props.columnId).map(c => c.id))
const term = ref(props.initial)
const replacement = ref('')
const regex = ref(false)
const caseSensitive = ref(false)
const results = ref<Item[]>()
const positions = computed(() => new Map(orderedIds.value.map((id, i) => [id, i + 1])))
const available = computed(() => results.value?.filter(c => !c.reason) ?? [])
const changes = computed(() => available.value.filter(c => c.selected))
const clears = computed(() => changes.value.filter(c => !c.value).length)
const page = ref(0)
const pages = computed(() => Math.ceil((results.value?.length || 0) / 50))
const error = ref('')
const busy = ref(false)
let generation = 0
watch([term, replacement, regex, caseSensitive, ids, orderedIds], () => {
  generation++
  results.value = undefined
  error.value = ''
}, { flush: 'sync' })

function toggleAll() {
  const checked = changes.value.length !== available.value.length
  for (const c of available.value) c.selected = checked
}
function original(c: Change) {
  return { raw: c.before, state: faanJyutCellState(c.before), version: c.baseVersion }
}
async function preview() {
  if (busy.value || !term.value || !ids.value.length) return
  const request = ++generation
  busy.value = true
  results.value = undefined
  error.value = ''
  try {
    await awaitPendingSaves()
    const { data } = await $fetch<{ data: Change[] }>('/api/faanjyut/replacements', {
      method: 'POST', body: { term: term.value, replacement: replacement.value, columns: ids.value,
        ids: orderedIds.value, regex: regex.value, caseSensitive: caseSensitive.value },
    })
    if (request !== generation) return
    page.value = 0
    results.value = data.sort((a, b) => positions.value.get(a.lexemeId)! - positions.value.get(b.lexemeId)!).map(c => {
      const reason = batchBlocker(c, original(c))
      return { ...c, reason, selected: !reason }
    })
  } catch (cause) {
    if (request === generation) error.value = extractFaanJyutError(cause)
  } finally { busy.value = false }
}
async function apply(items: Item[], single = false) {
  const rows = new Map<string, WorkspaceRow>()
  for (const c of items) {
    const row: WorkspaceRow = rows.get(c.lexemeId) ?? { id: c.lexemeId, cells: {} }
    row.cells[c.columnId] = original(c)
    rows.set(row.id, row)
  }
  if (!single) open.value = false
  if (await batchEdit(items, [], undefined, { rows, same: 0, omitted: [] })) {
    emit('replaced')
    if (single && results.value) {
      results.value = results.value.filter(item => item !== items[0])
      page.value = Math.max(0, Math.min(page.value, pages.value - 1))
    }
  }
}
</script>
<style scoped>
input:not([type]) { width:100%; display:block; border:1px solid var(--ui-border); padding:6px; margin-top:4px }
button:not(:disabled) { cursor:pointer }
td, th { padding:6px; border-bottom:1px solid var(--ui-border); white-space:pre-wrap; overflow-wrap:anywhere }
td:nth-child(2), td:nth-child(3) { width:33% }
td button { color:var(--jc-accent) }
</style>
