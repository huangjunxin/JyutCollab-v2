<template>
  <Teleport to="body">
    <section v-if="note" ref="panel" role="dialog" aria-label="單元格備註" class="quick-note"
      :style="note.style" @pointerenter="cancelLeave" @pointerleave="leave" @focusin="pinned = true"
      @keydown.esc.stop.prevent="close(); emit('focus')">
      <header class="flex items-center gap-3 text-xs sticky top-0 bg-default py-2">
        <strong class="grow truncate">{{ columns.find(c => c.id === note?.address.columnId)?.label }} {{ note.label }}</strong>
        <button class="text-primary" @click="emit('open', note.address); close()">全部批註</button>
        <button class="px-1" aria-label="關閉備註" @click="close(); emit('focus')">✕</button>
      </header>
      <FaanjyutDiscussionPanel ref="discussion" :key="note.address.lexemeId + ':' + note.address.columnId"
        compact active :standalone="false" :target="note.address" :columns="columns" :write-enabled="writeEnabled"
        :session-id="sessionId" :comment-event="commentEvent" @changed="(id, col) => emit('changed', id, col)" />
    </section>
  </Teleport>
</template>
<script setup lang="ts">
import type { CellAddress, WorkspaceColumn } from '~/types/faanjyut-workspace'
defineProps<{ columns: WorkspaceColumn[]; writeEnabled: boolean; sessionId: string
  commentEvent?: { seq: number; lexemeId: string; columnId?: string; commentId?: string } | null }>()
const emit = defineEmits<{ open: [address: CellAddress]; focus: []; changed: [id: string, col?: string] }>()
const panel = ref<HTMLElement>()
const discussion = ref<{ focus: () => void }>()
const note = shallowRef<{ address: CellAddress; label?: string; style: { top: string; left: string } }>()
let timer: ReturnType<typeof setTimeout>
let pinned = false
function cancelLeave() { clearTimeout(timer) }
function close() {
  clearTimeout(timer)
  pinned = false
  note.value = undefined
}
function leave() {
  if (pinned) return
  clearTimeout(timer)
  timer = setTimeout(close, 180)
}
function open(address: CellAddress, label?: string, preview = false) {
  if (pinned && preview) return
  clearTimeout(timer)
  const show = () => {
    const rect = document.getElementById('fj-' + address.lexemeId + '-' + address.columnId)?.getBoundingClientRect()
    if (!rect) return
    const left = rect.right + 344 < window.innerWidth ? rect.right + 4 : Math.max(4, rect.left - 340)
    const top = Math.max(4, Math.min(rect.top, window.innerHeight - 405))
    pinned = !preview
    note.value = { address, label, style: { top: top + 'px', left: left + 'px' } }
    if (pinned) void nextTick(() => discussion.value?.focus())
  }
  if (preview) timer = setTimeout(show, 240)
  else show()
}
function outside(event: Event) {
  if (note.value && !panel.value?.contains(event.target as Node)) close()
}
onMounted(() => document.addEventListener('pointerdown', outside, true))
onBeforeUnmount(() => {
  clearTimeout(timer)
  document.removeEventListener('pointerdown', outside, true)
})
defineExpose({ open, leave, close })
</script>
<style scoped>
.quick-note {
  position: fixed;
  z-index: 49;
  width: min(336px, 95vw);
  max-height: min(400px, 95dvh);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 0 14px 14px;
  background: var(--ui-bg);
  color: var(--ui-text);
  border: 1px solid var(--ui-border);
  box-shadow: 0 6px 22px #0003;
  font-size: 13px;
}
</style>
