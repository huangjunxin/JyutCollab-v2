<template>
  <div class="glyphs" @mousedown.prevent>
    <p class="jc-headword-rare-font text-2xl">{{ text }}</p>
    <p v-if="ids">IDS <span class="jc-headword-rare-font">{{ ids }}</span></p>
    <dl class="grid grid-cols-[auto_1fr] gap-x-3">
      <template v-for="g in groups" :key="g.index">
        <dt class="whitespace-pre">{{ g.segment }}</dt>
        <dd class="font-mono">{{ g.codes }}</dd>
      </template>
    </dl>
    <button class="underline" @click="copy">複製碼位</button>
    <span role="status">{{ status }}</span>
  </div>
</template>

<script setup lang="ts">
import { readGridRows } from '~/utils/faanjyutGrid'
const props = defineProps<{ text: string; rowId: string; idsColumn?: string }>()
const ids = ref('')
const status = ref('')
const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' })
const groups = computed(() => Array.from(segmenter.segment(props.text), ({ segment, index }) => ({
  segment, index, codes: Array.from(segment, c => 'U+' + c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')).join(' '),
})))
watch(() => props.rowId, async (id, _, onCleanup) => {
  ids.value = ''
  status.value = ''
  const column = props.idsColumn
  if (!column) return
  let stale = false
  onCleanup(() => { stale = true })
  try {
    const rows = await readGridRows([id], [column], [])
    if (!stale) ids.value = rows.get(id)?.cells[column]?.raw || ''
  } catch {
    if (!stale) status.value = '未能讀取 IDS'
  }
}, { immediate: true })

async function copy() {
  const codes = groups.value.map(g => g.codes).join(' ')
  try {
    await navigator.clipboard.writeText(codes)
    status.value = '已複製'
  } catch {
    status.value = codes
  }
}
</script>

<style scoped>
.glyphs { max-height: 25vh; overflow: auto; overflow-wrap:anywhere; padding: .5rem .75rem; white-space:pre-wrap; font-size:13px; }
.glyphs button { margin-right:.5rem; }
</style>
