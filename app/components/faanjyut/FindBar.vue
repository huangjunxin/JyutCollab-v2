<template>
  <div class="flex shrink-0 gap-2 px-2 py-1 text-xs items-center bg-default border-b border-default" @keydown.esc.stop.prevent="emit('close')">
    <input ref="field" v-model="term" class="w-64 border border-default px-2 py-1" placeholder="在目前結果中查找，保留上下文" maxlength="100"
      @keydown.enter.prevent="!$event.isComposing && move($event.shiftKey ? -1 : 1)" />
    <span role="status">{{ busy ? '查找中…' : error || (matches ? (index + 1) + ' / ' + hits.length : '') }}</span>
    <button :disabled="busy" @click="move(-1)">上一個</button>
    <button :disabled="busy" @click="move(1)">下一個</button>
    <button @click="emit('close')">關閉 Esc</button>
  </div>
</template>

<script setup lang="ts">
import type { CellAddress } from '~/types/faanjyut-workspace'
const props = defineProps<{ ids: string[]; columns: string[]; selected: CellAddress | null; locate: (cell: CellAddress) => Promise<void> }>()
const matches = defineModel<Record<string, string[]> | null>()
const emit = defineEmits<{ close: [] }>()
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
    if (token === generation) field.value?.focus()
  } catch {
    if (token === generation) error.value = '查找失敗，請重試'
  } finally {
    if (token === generation) busy.value = false
  }
}
function focus() { field.value?.focus(); field.value?.select() }
defineExpose({ focus })
onMounted(focus)
watch(term, () => { generation++; busy.value = false; error.value = ''; matches.value = null })
onBeforeUnmount(() => { generation++ })
</script>
