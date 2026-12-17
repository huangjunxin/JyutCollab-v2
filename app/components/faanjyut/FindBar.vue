<template>
  <form class="fj-find" :class="{ mobile }" role="search" @submit.prevent="move(1)" @keydown.esc.stop.prevent="emit('close')">
    <input ref="field" v-model="term" class="fj-search" aria-label="在當前結果中查找"
      :placeholder="mobile ? '查找字表' : '查找字頭、釋義、方音 (Ctrl+F)'" maxlength="100"
      @keydown.enter="onEnter" @keydown.ctrl.f.prevent="focus" @keydown.meta.f.prevent="focus" />
    <button type="submit" :disabled="busy || !term.trim()">{{ matches ? '下一個' : '查找' }}</button>
    <button v-if="canReplace && !mobile" type="button" title="查找和替換 (Ctrl+H)" @click="emit('replace', term)">替換</button>
    <div v-if="matches || error || busy" class="results">
      <span role="status">{{ busy ? '查找中…' : error || (hits.length ? (index + 1) + ' / ' + hits.length : '沒有結果') }}</span>
      <button v-if="hits.length" type="button" title="上一個 (Shift+Enter)" :disabled="busy" @click="move(-1)">↑</button>
      <button type="button" title="清除查找 (Esc)" @click="emit('close')">×</button>
    </div>
  </form>
</template>

<script setup lang="ts">
import type { CellAddress } from '~/types/faanjyut-workspace'
const props = defineProps<{ canReplace?: boolean; mobile?: boolean; ids: string[]; columns: string[]; selected: CellAddress | null; locate: (cell: CellAddress) => Promise<void> }>()
const matches = defineModel<Record<string, string[]> | null>()
const emit = defineEmits<{ start: []; close: []; replace: [term: string] }>()
const term = ref('')
const field = ref<HTMLInputElement>()
const error = ref('')
const busy = ref(false)
let generation = 0
const hits = computed(() => {
  const map = matches.value
  if (!map || !props.columns.length) return []
  const order = new Map(props.columns.map((id, i) => [id, i]))
  return props.ids.flatMap(lexemeId => {
    const cols = map[lexemeId]
    if (!cols) return []
    return (cols.length ? [...cols].sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity)) : [props.columns[0]!])
      .map(columnId => ({ lexemeId, columnId }))
  })
})
const index = computed(() => hits.value.findIndex(c => c.lexemeId === props.selected?.lexemeId && c.columnId === props.selected.columnId))
async function move(direction: number) {
  const q = term.value.trim()
  if (!q || busy.value) return
  emit('start')
  const token = generation
  busy.value = true
  error.value = ''
  try {
    if (!matches.value) {
      const { data } = await $fetch<{ data: { orderedIds: string[]; matchColumns: Record<string, string[]> } }>('/api/faanjyut/workspace', { query: { view: 'rows', q } })
      if (token !== generation) return
      matches.value = Object.fromEntries(data.orderedIds.map(id => [id, data.matchColumns[id] ?? []]))
      await nextTick()
    }
    const list = hits.value
    if (!list.length) return
    const pos = index.value
    const start = pos < 0 && direction < 0 ? 0 : pos
    await props.locate(list[(start + direction + list.length) % list.length]!)
    if (token === generation && !props.mobile) field.value?.focus()
    else if (props.mobile) field.value?.blur()
  } catch {
    if (token === generation) error.value = '查找失敗，請重試'
  } finally {
    if (token === generation) busy.value = false
  }
}
function focus() { field.value?.focus(); field.value?.select() }
function clear() { term.value = '' }
function onEnter(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  void move(event.shiftKey ? -1 : 1)
}
defineExpose({ focus, clear, term })
watch(term, () => { generation++; busy.value = false; error.value = ''; matches.value = null })
onBeforeUnmount(() => { generation++ })
</script>

<style scoped>
.fj-find, .results {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  white-space: nowrap;
}
.fj-find { flex: 1; min-width: min(280px, 100%); }
.fj-find input, .fj-find button {
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  padding: 2px 7px;
  height: 26px;
}
.fj-find input { flex: 1; min-width: 80px; max-width: 360px; }
.fj-find button { cursor: pointer; min-width: 26px; }
.fj-find button:hover { border-color: var(--jc-accent); }
.fj-find button:disabled { cursor: default; color: var(--fj-muted); }
.results { font-variant-numeric: tabular-nums; }
.mobile { min-width: 0; flex-wrap: wrap; }
.mobile input, .mobile button { height: 44px; min-width: 44px; font-size: 14px; }
.mobile .results { flex-basis: 100%; justify-content: space-between; }
</style>
