<template>
  <UModal :open="!!batchPrompt" :title="batchPrompt?.title" :ui="{ content: 'max-w-3xl' }"
    @update:open="open => { if (!open) answerBatch(false) }">
    <template #body>
      <div v-if="batchPrompt" class="space-y-2">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm tabular-nums">
          <strong v-if="batchPrompt.clearCount" class="text-error">將清空 {{ batchPrompt.clearCount }} 格</strong>
          <span v-if="batchPrompt.rows">{{ batchPrompt.rows }} 行</span>
          <span v-if="batchPrompt.batches && batchPrompt.batches > 1">{{ batchPrompt.batches }} 批</span>
          <span v-if="batchPrompt.unchanged">相同 {{ batchPrompt.unchanged }}</span>
          <button v-if="batchPrompt.skipped" class="text-primary cursor-pointer" :aria-pressed="onlySkipped"
            @click="onlySkipped = !onlySkipped">
            {{ onlySkipped ? '顯示全部' : '只看跳過的 ' + batchPrompt.skipped + ' 格' }}
          </button>
        </div>
        <BatchSummary v-if="batchPrompt.counts" :counts="batchPrompt.counts" :labels="labels" />
        <div class="changes">
          <div v-for="(line, i) in lines" :key="i" class="change">
            <button v-if="line.target" type="button" class="text-primary cursor-pointer text-left" @click="emit('locate', line.target)">
              {{ line.label }}
            </button>
            <span v-else>{{ line.label }}</span>
            <strong v-if="line.reason" class="text-warning">{{ line.reason }}</strong>
            <div v-if="line.after !== undefined" class="values">
              <span v-if="line.written !== undefined">上次寫入「{{ line.written }}」</span>
              <span v-if="line.before !== undefined">{{ line.before }} → {{ line.after }}</span>
              <span v-else>{{ line.after }}</span>
            </div>
          </div>
        </div>
        <div v-if="retryReasons.length" class="flex flex-wrap gap-2">
          <UButton v-for="reason in retryReasons" :key="reason" variant="outline" size="sm" @click="retrySkipped(reason)">
            {{ reason === '有本地草稿' ? '另行寫入，保留本地草稿' : '重試「' + reason + '」' }}
          </UButton>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full flex-wrap gap-2">
        <UButton v-if="batchPrompt?.source" variant="ghost" @click="emit('copy', batchPrompt.source)">複製原文</UButton>
        <UButton v-if="problemRows" variant="ghost" @click="emit('copy', problemRows)">複製問題行</UButton>
        <UButton v-if="lines.length" variant="ghost" @click="copyList">複製列表</UButton>
        <UButton class="ml-auto" color="neutral" variant="outline" @click="answerBatch(false)">{{ batchPrompt?.action ? '取消' : '關閉' }}</UButton>
        <UButton v-if="batchPrompt?.nonEmptyCount" @click="answerBatch('skipEmpty')">
          跳過空白，寫入 {{ batchPrompt.nonEmptyCount }} 格
        </UButton>
        <UButton v-if="batchPrompt?.action" :color="batchPrompt.clearCount ? 'error' : 'primary'" @click="answerBatch(true)">
          {{ batchPrompt.action }}{{ batchPrompt.clearCount ? '，清空 ' + batchPrompt.clearCount + ' 格' : '' }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { CellAddress } from '~/types/faanjyut-workspace'
import type { useFaanjyutWorkspace } from '~/composables/useFaanjyutWorkspace'
import { encodeGridText } from '~/utils/faanjyutGrid'
import BatchSummary from './BatchSummary.vue'

const props = defineProps<{ workspace: ReturnType<typeof useFaanjyutWorkspace> }>()
const emit = defineEmits<{ copy: [text: string]; locate: [address: CellAddress] }>()
const { columns, batchPrompt, answerBatch, retryReasons, retrySkipped } = props.workspace
const labels = computed(() => new Map(columns.value.map(c => [c.id, c.label])))
const onlySkipped = ref(false)
watch(batchPrompt, () => { onlySkipped.value = false })
const lines = computed(() => {
  const entries = batchPrompt.value?.lines ?? []
  return onlySkipped.value ? entries.filter(item => item.reason) : entries
})
const problemRows = computed(() => lines.value.flatMap(item => item.sourceLine ? [item.sourceLine] : []).join('\n'))
function copyList() {
  const rows = lines.value.map(item => [item.label, item.reason ?? '', item.written ?? '', item.before ?? '', item.after ?? ''])
  rows.unshift(['詞條', '跳過原因', '上次寫入', '當前值', '目標值'])
  emit('copy', rows.map(row => row.map(encodeGridText).join('\t')).join('\n'))
}
</script>

<style scoped>
.changes { max-height: 43vh; overflow: auto; font-size: .85rem; }
.change { display: flex; flex-wrap: wrap; gap: 2px .8rem; padding: .4rem 0; border-top: 1px solid var(--ui-border); white-space: pre-wrap; overflow-wrap: anywhere; }
.values { flex: 1 1 15rem; display: grid; }
</style>
