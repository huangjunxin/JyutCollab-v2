<template>
  <UModal :open="true" title="按詞條鍵粘貼" :ui="{ content: 'max-w-5xl' }" @update:open="v => { if (!v) emit('close') }">
    <template #body>
      <div class="space-y-3">
        <div class="flex flex-wrap items-center gap-3 text-sm">
          <strong class="rounded px-2 py-1" :style="getColumnSwatchStyle(column, colorMode.value === 'dark')">{{ column.label }}</strong>
          <span>當前篩選有 {{ orderedIds.length }} 行</span>
          <span v-if="width !== 6" class="text-muted">未附原版本，按當前數據核對</span>
        </div>
        <template v-if="!plan">
          <div class="flex flex-wrap items-center gap-4 text-sm">
            <select v-model.number="width" class="control" aria-label="粘貼格式" :disabled="busy">
              <option :value="2">詞條鍵、原文</option>
              <option :value="3">詞條鍵、代表字、原文</option>
              <option :value="6">本站複製的六列數據</option>
            </select>
            <label><input v-model="header" type="checkbox" :disabled="busy"> 首行是列名</label>
          </div>
          <textarea v-model="source" :disabled="busy" autofocus class="control w-full font-mono text-sm"
            spellcheck="false" aria-label="帶詞條鍵的數據" rows="10"
            placeholder="從電子表格粘貼以制表符分隔的數據" @input="detectHeader" />
          <p class="text-sm text-muted">按詞條鍵對齊，不按行號。空白默認跳過，無此詞請填 _。</p>
        </template>
        <template v-else>
          <div class="flex flex-wrap gap-x-4 gap-y-1 tabular-nums text-sm" role="status">
            <strong>{{ plan.lines.length }} 行</strong>
            <span v-for="([action, count]) in counts" :key="action">{{ action }} {{ count }}</span>
            <span>相同 {{ same }}</span>
            <span>空白跳過 {{ blanks }}</span>
            <span>待核對 {{ problems.length - blanks }}</span>
          </div>
          <div class="flex flex-wrap items-center gap-3 text-sm">
            <label><input v-model="onlyIssues" type="checkbox"> 只看待核對及空白</label>
            <UButton v-if="problems.length" size="sm" variant="ghost" @click="emit('copy', problemText(problems))">複製問題行</UButton>
            <UButton v-for="col in alternatives" :key="col.id" size="sm" variant="outline" @click="emit('switch', col.id)">
              改為粘貼到{{ col.label }}
            </UButton>
          </div>
          <div class="preview">
            <table>
              <thead>
                <tr><th>寫入</th><th>來源行</th><th>詞條鍵</th><th>當前值</th><th>粘貼值</th><th>核對</th></tr>
              </thead>
              <tbody>
                <tr v-for="line in shown" :key="line.number">
                  <td><input v-if="line.write" v-model="line.selected" type="checkbox" :aria-label="'寫入來源第 ' + line.number + ' 行'"></td>
                  <td>{{ line.number }}</td>
                  <td>
                    <span class="font-medium">{{ line.key }}</span>
                    <div class="text-muted">{{ line.head }} <span v-if="line.position">#{{ line.position }}</span></div>
                  </td>
                  <td>{{ line.current }}</td>
                  <td>{{ line.value || '空白' }}</td>
                  <td>
                    <strong v-if="line.action">{{ line.selected ? line.action : '待確認' + line.action }}</strong>
                    <div v-if="line.reason && (!line.selected || !['空白跳過', '已有記錄'].includes(line.reason))"
                      :class="{ 'text-warning': line.reason !== '相同' }">{{ line.reason }}</div>
                    <UButton v-if="line.targetId && !line.position" size="xs" variant="ghost" @click="locate(line.targetId)">定位詞條</UButton>
                  </td>
                </tr>
              </tbody>
            </table>
            <p v-if="!shown.length" class="p-3 text-muted">沒有待核對的資料</p>
          </div>
        </template>
        <p v-if="error" role="alert" class="text-error text-sm">{{ error }}</p>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full flex-wrap gap-2">
        <UButton v-if="plan" variant="ghost" @click="invalidate()">修改粘貼內容</UButton>
        <UButton variant="outline" class="ml-auto" color="neutral" @click="emit('close')">取消</UButton>
        <UButton v-if="!plan" :disabled="!source || busy || !canWrite" :loading="busy" @click="preview">預覽</UButton>
        <UButton v-else :disabled="!selected.length || !canWrite || batchBusy" @click="apply">確認寫入 {{ selected.length }} 格<span v-if="clearCount" class="font-bold">，清空 {{ clearCount }} 格</span></UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { CellAddress, WorkspaceColumn, WorkspaceRow } from '~/types/faanjyut-workspace'
import type { useFaanjyutWorkspace } from '~/composables/useFaanjyutWorkspace'
import { getColumnSwatchStyle } from '~/utils/faanjyutColor'
import { keyedHeader, isLanguageColumn } from '~/utils/faanjyutGrid'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'
import { keyInput, resolveKeyRows, matchKeyLine, problemText, type KeyLine } from '~/utils/faanjyutKeyPaste'

const props = defineProps<{ workspace: ReturnType<typeof useFaanjyutWorkspace>; column: WorkspaceColumn }>()
const emit = defineEmits<{ close: []; copy: [text: string]; switch: [columnId: string]; locate: [address: CellAddress] }>()
const { columns, orderedIds, query, batchEdit, batchBusy, batchBlocker, canWrite } = props.workspace
const colorMode = useColorMode()
const source = ref('')
const header = ref(false)
const width = ref(2)
const error = ref('')
const busy = ref(false)
const onlyIssues = ref(false)
const plan = ref<{ lines: KeyLine[]; rows: Map<string, WorkspaceRow> } | null>(null)
let sequence = 0

const lines = computed(() => plan.value?.lines ?? [])
const same = computed(() => lines.value.filter(line => line.reason === '相同').length)
const problems = computed(() => lines.value.filter(line => !line.selected && line.reason !== '相同'))
const clearCount = computed(() => selected.value.filter(line => !line.value).length)
const blanks = computed(() => problems.value.filter(line => line.reason === '空白跳過').length)
const shown = computed(() => onlyIssues.value
  ? lines.value.filter(line => line.reason !== '相同' && (line.reason || !line.selected))
  : lines.value)
const selected = computed(() => lines.value.flatMap(line => line.selected && line.write ? [line.write] : []))
const counts = computed(() => {
  const map = new Map<string, number>()
  for (const line of lines.value) if (line.selected && line.action) map.set(line.action, (map.get(line.action) ?? 0) + 1)
  return [...map]
})
const alternatives = computed(() => {
  const ids = new Set(lines.value.map(line => line.columnId))
  return columns.value.filter(col => col.id !== props.column.id && ids.has(col.id) && col.canEdit && isLanguageColumn(col))
})

function detectHeader(event: Event) {
  const first = (event.target as HTMLTextAreaElement).value.split('\n', 1)[0]
  if (first === keyedHeader.join('\t')) {
    width.value = keyedHeader.length
    header.value = true
  }
}

function invalidate(message = '') {
  sequence++
  plan.value = null
  onlyIssues.value = false
  error.value = message
  busy.value = false
}

watch([orderedIds, query], () => invalidate('篩選或行序已更新，請重新預覽'))
watch(() => props.column.id, () => {
  invalidate()
  void preview()
})

async function preview() {
  const run = ++sequence
  busy.value = true
  error.value = ''
  try {
    const entries = keyInput(source.value, width.value, header.value)
    const rows = await resolveKeyRows(entries, props.column.id, orderedIds.value)
    if (run !== sequence) return
    for (const line of entries) {
      if (line.reason || !line.targetId) continue
      const row = rows.get(line.targetId)!
      matchKeyLine(line, row, props.column.id)
      if (!line.write) continue
      const reason = batchBlocker(line.write, row.cells[props.column.id])
      if (reason) {
        line.reason = reason
        line.selected = false
        line.write = undefined
      }
    }
    plan.value = { lines: entries, rows: markRaw(rows) }
  } catch (err) {
    if (run === sequence) error.value = extractFaanJyutError(err, '未能核對詞條鍵')
  } finally {
    if (run === sequence) busy.value = false
  }
}

function locate(lexemeId: string) {
  emit('close')
  emit('locate', { lexemeId, columnId: props.column.id })
}

function apply() {
  if (!plan.value || !selected.value.length) return
  if (!navigator.onLine || props.workspace.error.value) {
    error.value = props.workspace.error.value || '請先恢復連接'
    return
  }
  const omitted = problems.value.map(line => ({
    label: '來源第 ' + line.number + ' 行 ' + line.key,
    target: line.targetId ? { lexemeId: line.targetId, columnId: props.column.id } : undefined,
    reason: line.reason || '未選中',
    before: line.current,
    after: line.value || '空白',
    sourceLine: problemText([line]),
  }))
  void batchEdit(selected.value, [], source.value, { rows: plan.value.rows, same: same.value, omitted })
  emit('close')
}
</script>

<style scoped>
.control { padding: .45rem .6rem; border: 1px solid var(--ui-border); border-radius: .3rem; background: var(--ui-bg); }
.preview { max-height: 50vh; overflow: auto; }
table { width: 100%; font-size: .85rem; text-align: left; }
th, td { padding: .5rem; border-bottom: 1px solid var(--ui-border); }
th { position: sticky; top: 0; white-space: nowrap; background: var(--ui-bg); }
td { white-space: pre-wrap; overflow-wrap: anywhere; }
input[type="checkbox"] { width: 1rem; height: 1rem; vertical-align: middle; }
</style>
