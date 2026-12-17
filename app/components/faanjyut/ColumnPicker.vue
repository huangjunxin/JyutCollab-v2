<template>
  <UModal v-model:open="open" :title="widths ? '批量設置全站默認列寬' : '補錄參考列'">
    <template #body>
      <div class="grid gap-3 text-sm">
        <div class="flex flex-wrap gap-2">
          <UInput v-model="term" class="grow" placeholder="列名、簡稱或原表列" />
          <select v-model="group" class="border border-default px-2" aria-label="列範圍">
            <option value="">全部列</option><option value="visible">顯示中</option>
            <option value="domestic">域內</option><option value="external">域外</option><option value="meta">資料列</option>
          </select>
        </div>
        <div class="flex gap-4 text-primary">
          <button @click="pick(true)">全選結果 ({{ filtered.length }})</button>
          <button @click="pick(false)">取消選中結果</button>
          <button class="ml-auto" @click="chosen = []">清空</button>
        </div>
        <div class="grid grid-cols-2 gap-2 max-h-[42vh] overflow-auto">
          <label v-for="c in filtered" :key="c.id" class="flex items-center gap-2 cursor-pointer p-1 hover:bg-muted">
            <input v-model="chosen" type="checkbox" :value="c.id" />
            <span class="text-muted text-xs w-6">{{ c.sourceColumnLetter }}</span>{{ c.label }}
          </label>
        </div>
        <template v-if="widths">
          <label class="flex items-center gap-3">默認列寬
            <input v-model.number="width" class="w-24 border border-default px-2 py-1" type="number" min="32" max="640" /> px
            <button type="button" class="text-primary" :disabled="!selected.length" @click="estimate">按列名和本頁內容估算</button>
          </label>
          <div class="text-xs text-muted">個人列寬優先</div>
          <div class="flex overflow-auto">
            <div v-for="c in selected" :key="c.id" class="shrink-0 text-center text-xs truncate py-2 border-r"
              :style="{ ...getColumnSwatchStyle(c, dark), width: width + 'px' }">{{ c.label }}</div>
          </div>
        </template>
        <p v-if="error" role="alert" class="text-error">{{ error }}</p>
      </div>
    </template>
    <template #footer>
      <span class="mr-auto text-sm">已選 {{ selected.length }} 列</span>
      <UButton variant="ghost" color="neutral" @click="() => { open = false }">取消</UButton>
      <UButton :loading="saving" :disabled="widths && (!selected.length || !Number.isInteger(width) || width < 32 || width > 640)" @click="apply">
        {{ widths ? '保存全站列寬' : '應用參考列' }}
      </UButton>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { WorkspaceColumn, WorkspaceRow } from '~/types/faanjyut-workspace'
import { getColumnSwatchStyle } from '~/utils/faanjyutColor'
import { resolveFaanjyutColumnMeta } from '~shared/faanjyut-columns'
const open = defineModel<boolean>('open')
const props = defineProps<{ columns: WorkspaceColumn[]; rows: WorkspaceRow[]; visible: string[]; references: string[]; widths: boolean; dark: boolean }>()
const emit = defineEmits<{ saved: []; references: [ids: string[]] }>()
const term = ref('')
const group = ref('')
const chosen = ref<string[]>([])
const width = ref(58)
const saving = ref(false)
const error = ref('')
watch(open, value => {
  if (!value) return
  chosen.value = props.widths ? [] : [...props.references]
  term.value = error.value = group.value = ''
})
const filtered = computed(() => props.columns.filter(c => {
  const meta = resolveFaanjyutColumnMeta(c)
  if (group.value === 'visible' ? !props.visible.includes(c.id) : group.value && meta.role !== group.value) return false
  return [c.label, c.shortLabel, c.fullName, c.sourceColumnLetter, ...meta.aliases].some(s => s?.toLowerCase().includes(term.value.trim().toLowerCase()))
}))
const selected = computed(() => props.columns.filter(c => chosen.value.includes(c.id)))
function pick(all: boolean) {
  const ids = new Set(chosen.value)
  for (const c of filtered.value) all ? ids.add(c.id) : ids.delete(c.id)
  chosen.value = [...ids]
}
function estimate() {
  const ctx = document.createElement('canvas').getContext('2d')!
  ctx.font = '13px ' + getComputedStyle(document.body).fontFamily
  const measure = (text: string) => Math.ceil(ctx.measureText(text).width) + 10
  const headings = selected.value.map(c => measure(c.shortLabel || c.label))
  const samples = selected.value.flatMap(c => props.rows.flatMap(row => {
    const raw = row.cells[c.id]?.raw
    return raw ? raw.split(/[\n；/]/).map(measure) : []
  })).sort((a, b) => a - b)
  width.value = Math.min(640, Math.max(32, ...headings, samples[Math.floor(samples.length * 0.9)] ?? 0))
}
async function apply() {
  if (props.widths) {
    saving.value = true
    try {
      await $fetch('/api/faanjyut/columns/settings', { method: 'PUT', body: {
        columns: selected.value.map(c => ({ id: c.id, defaultWidth: width.value })),
      } })
      emit('saved')
    } catch {
      error.value = '列寬保存失敗，請重試'
      return
    } finally {
      saving.value = false
    }
  } else emit('references', selected.value.map(c => c.id))
  open.value = false
}
</script>
