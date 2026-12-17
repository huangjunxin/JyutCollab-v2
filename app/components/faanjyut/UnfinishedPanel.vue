<template>
  <UModal v-model:open="open" title="草稿與待辦">
    <template #body>
      <div class="flex flex-wrap items-center gap-3">
        <button v-if="!connected" @click="emit('reconnect')">重新連接</button>
        <template v-if="draftList.length">
          <button :disabled="!canWrite || !!editing || !!pendingCount || retrying" @click="retryAll">全部重試保存</button>
          <button @click="emit('copyAll')">複製全部草稿</button>
        </template>
      </div>
      <p v-if="!draftList.length && !unsent.length && !pendingCount" class="text-muted">沒有待處理的內容</p>
      <p v-if="batchProgress" role="status">{{ batchProgress }}</p>
      <article v-for="draft in draftList" :key="addressKey(draft)">
        <header>
          <strong class="jc-headword-rare-font">{{ draft.representativeChar }}</strong>
          <span>{{ draft.sourceKey || draft.lexemeId }}</span>
          <span class="px-1" :style="swatch(draft.columnId)">{{ columnLabels.get(draft.columnId) || draft.columnId }}</span>
          <strong class="ml-auto">{{ draftStatus(draft) }}</strong>
        </header>
        <p v-if="draft.definitionSnippet" class="text-muted truncate">{{ draft.definitionSnippet }}</p>
        <pre>{{ draft.value || '（清空）' }}</pre>
        <p v-if="draft.error" class="text-error">{{ draft.error }}</p>
        <footer>
          <time class="mr-auto text-muted">{{ draftTime(draft.updatedAt) }}</time>
          <button @click="emit('copy', draft.value)">複製</button>
          <template v-if="!pending[addressKey(draft)] && !workspace.sameCell(editing, draft) && !retrying">
            <button :disabled="!canWrite || !!editing" @click="retrySingleDraft(draft)">重試保存</button>
            <button @click="emit('restore', draft)">{{ draft.conflict ? '定位並比較' : '定位並編輯' }}</button>
            <button @click="discardDraft(draft)">放棄</button>
          </template>
        </footer>
      </article>
      <section v-if="unsent.length" class="mt-3">
        <h3>未發批註，僅保留在本頁</h3>
        <article v-for="item in unsent" :key="item.key">
          <header>
            <strong>{{ item.label || item.lexemeId }}</strong>
            <span>{{ item.columnId ? columnLabels.get(item.columnId) : '整行' }}</span>
            <button class="ml-auto" @click="emit('copy', item.body)">複製批註</button>
          </header>
          <pre>{{ item.body }}</pre>
        </article>
      </section>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { CellDraft } from '~/types/faanjyut-workspace'
import type { useFaanjyutWorkspace } from '~/composables/useFaanjyutWorkspace'
import type { CommentDraft } from '~/composables/useFaanjyutDrafts'

const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{
  workspace: ReturnType<typeof useFaanjyutWorkspace>
  swatch: (id: string) => Record<string, string>
  unsent: (CommentDraft & { key: string })[]
}>()
const emit = defineEmits<{ copy: [text: string]; copyAll: []; reconnect: []; restore: [draft: CellDraft] }>()
const { workspace } = props
const { columns, connected, canWrite, draftList, editing, pending, pendingCount, batchProgress,
  addressKey, unsaved, acquiring, locks, sessionId, retryDraft, retryAllDrafts, forgetDraft } = workspace
const columnLabels = computed(() => new Map(columns.value.map(c => [c.id, c.label])))
const retrying = ref(false)
const toast = useToast()

function draftStatus(draft: CellDraft) {
  const key = addressKey(draft)
  if (unsaved.has(key)) return '只留在本頁，請先複製'
  if (draft.conflict) return '需合併'
  if (pending.value[key]) return acquiring.value === key ? '已保存在本地，正在申請編輯權限' : '保存中'
  if (workspace.sameCell(editing.value, draft)) return '編輯中'
  if (locks.value[key] && locks.value[key]?.sessionId !== sessionId.value) return '被占用'
  return draft.error ? '待重試' : '本地草稿'
}

function draftTime(time: number) {
  const minutes = Math.floor((Date.now() - time) / 60_000)
  const relative = minutes < 1 ? '剛剛' : minutes < 60 ? minutes + ' 分鐘前' : minutes < 1440 ? Math.floor(minutes / 60) + ' 小時前' : Math.floor(minutes / 1440) + ' 日前'
  return relative + '（' + new Date(time).toLocaleString('zh-HK') + '）'
}

function discardDraft(draft: CellDraft) {
  forgetDraft(draft)
  toast.add({ title: '已放棄草稿', actions: [{ label: '撤回', onClick: () => workspace.recoverDraft(draft) }] })
}

async function retryAll() {
  retrying.value = true
  try { await retryAllDrafts() } finally { retrying.value = false }
}

async function retrySingleDraft(draft: CellDraft) {
  const ok = await retryDraft(draft)
  toast.add({ title: ok ? '已保存草稿' : '仍有草稿待處理', color: ok ? 'success' : 'warning' })
}
</script>

<style scoped>
article { padding: 12px 0; font-size: 13px; border-bottom: 1px solid var(--fj-hairline); }
header,footer { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
footer { font-size:12px; }
button { color:var(--ui-primary); cursor:pointer; }
button:disabled { opacity:.5; cursor:default; }
pre { white-space:pre-wrap; overflow-wrap:anywhere; max-height:28vh; overflow:auto; padding:6px 0; font:inherit; }
</style>
