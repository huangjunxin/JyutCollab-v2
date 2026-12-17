<template>
  <div class="choice" @dragover.prevent @drop.prevent.stop="drop">
    <button v-for="id in ids" :key="id" type="button" class="chip" :title="'移除 ' + name(id)" @click="toggle(id)">
      {{ name(id) }} ×
    </button>
    <UPopover>
      <button type="button" class="pick">{{ ids.length ? '+ 列' : '選擇列或拖入列標題' }}</button>
      <template #content>
        <div class="w-64 p-2 text-sm">
          <input v-model="term" autofocus class="w-full border border-default px-2 py-1" placeholder="搜索列名、簡稱或原表列號" />
          <div class="max-h-[38vh] overflow-auto my-1">
            <label v-for="col in choices" :key="col.id" class="flex items-center gap-2 p-1 hover:bg-muted cursor-pointer">
              <input type="checkbox" :checked="ids.includes(col.id)" @change="toggle(col.id)" />
              <span>{{ col.label }}</span><small class="ml-auto">{{ col.sourceColumnLetter }}</small>
            </label>
            <p v-if="!choices.length" class="p-2">沒有匹配的列</p>
          </div>
        </div>
      </template>
    </UPopover>
  </div>
</template>
<script setup lang="ts">
import type { WorkspaceColumn } from '~/types/faanjyut-workspace'
import { resolveFaanjyutColumnMeta } from '~shared/faanjyut-columns'
const props = defineProps<{ columns: WorkspaceColumn[] }>()
const ids = defineModel<string[]>({ required: true })
const term = ref('')
const name = (id: string) => props.columns.find(c => c.id === id)?.label ?? id
const choices = computed(() => props.columns.filter(c =>
  [c.label, c.fullName, c.shortLabel, c.sourceColumnLetter, ...resolveFaanjyutColumnMeta(c).aliases]
    .some(label => label?.toLowerCase().includes(term.value.trim().toLowerCase()))))
function toggle(id: string) {
  ids.value = ids.value.includes(id) ? ids.value.filter(key => key !== id) : [...ids.value, id]
}
function drop(event: DragEvent) {
  const id = event.dataTransfer?.getData('application/x-faanjyut-column')
  if (id && props.columns.some(c => c.id === id) && !ids.value.includes(id)) toggle(id)
}
</script>
<style scoped>
.choice { display:flex; flex-wrap:wrap; align-items:center; gap:4px; min-width:0 }
button { padding:3px 7px; cursor:pointer; font-size:12px }
.chip { background:var(--jc-accent-soft); color:var(--jc-accent); }
.pick { border:1px dashed var(--fj-border); }
</style>
