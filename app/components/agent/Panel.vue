<template>
  <div class="flex h-full flex-col border-l border-[var(--jc-border)] bg-white dark:bg-slate-900">
    <!-- Panel header -->
    <div class="flex shrink-0 items-center gap-2 border-b border-[var(--jc-border)] px-3 py-2 sm:px-4 sm:h-16">
      <!-- Tab switcher -->
      <div class="flex rounded-md border border-[var(--jc-border)] text-xs">
        <button
          type="button"
          class="px-2.5 py-1 font-medium transition-colors"
          :class="activeTab === 'chat' ? 'bg-gray-900 text-white dark:bg-white dark:text-gray-900' : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'"
          @click="activeTab = 'chat'"
        >
          對話
        </button>
        <button
          type="button"
          class="border-l border-[var(--jc-border)] px-2.5 py-1 font-medium transition-colors"
          :class="activeTab === 'audit' ? 'bg-gray-900 text-white dark:bg-white dark:text-gray-900' : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'"
          @click="switchToAudit"
        >
          審計
        </button>
      </div>

      <template v-if="activeTab === 'chat'">
        <USelectMenu
          v-model="selectedConversationId"
          class="min-w-0 flex-1"
          value-key="id"
          label-key="title"
          :items="conversations"
          placeholder="歷史對話"
          :loading="loadingConversations"
          @update:model-value="handleConversationChange"
        />
        <UButton
          color="neutral"
          variant="ghost"
          size="sm"
          icon="i-lucide-plus"
          aria-label="新對話"
          @click="handleNewConversation"
        />
        <template v-if="currentConversationId">
          <div v-if="confirmingArchive" class="flex items-center gap-1">
            <UButton
              color="error"
              variant="soft"
              size="xs"
              @click="confirmArchive"
            >
              確認刪除
            </UButton>
            <UButton
              color="neutral"
              variant="ghost"
              size="xs"
              @click="() => { confirmingArchive = false }"
            >
              取消
            </UButton>
          </div>
          <UButton
            v-else
            color="error"
            variant="ghost"
            size="sm"
            icon="i-lucide-trash-2"
            aria-label="刪除目前對話"
            @click="() => { confirmingArchive = true }"
          />
        </template>
      </template>

      <template v-else>
        <div class="flex flex-1 items-center gap-1.5">
          <div class="flex rounded-md border border-[var(--jc-border)] text-[11px]">
            <button
              type="button"
              class="px-2 py-0.5 transition-colors"
              :class="auditScope === 'current' ? 'bg-gray-200 font-medium text-gray-900 dark:bg-slate-700 dark:text-white' : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'"
              @click="changeAuditScope('current')"
            >
              當前對話
            </button>
            <button
              type="button"
              class="border-l border-[var(--jc-border)] px-2 py-0.5 transition-colors"
              :class="auditScope === 'all' ? 'bg-gray-200 font-medium text-gray-900 dark:bg-slate-700 dark:text-white' : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'"
              @click="changeAuditScope('all')"
            >
              全部記錄
            </button>
          </div>
          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            icon="i-lucide-refresh-cw"
            aria-label="重新整理審計記錄"
            :loading="auditLoading"
            @click="refreshAudit"
          />
        </div>
      </template>

      <UButton
        color="neutral"
        variant="ghost"
        size="sm"
        icon="i-lucide-x"
        aria-label="關閉 AI 助手"
        @click="() => { open = false }"
      />
    </div>

    <!-- Chat view -->
    <template v-if="activeTab === 'chat'">
      <!-- Messages -->
      <div ref="messagesContainer" class="flex-1 min-h-0 overflow-y-auto space-y-3 bg-gray-50/70 dark:bg-slate-900/50 p-4">
        <AgentMessage
          v-for="message in messages"
          :key="message.id"
          :message="message"
          :pending="pending"
          @confirm="handleConfirm"
          @cancel="handleCancel"
          @content-resize="scheduleScrollToBottom(false)"
        />
      </div>

      <!-- Error with optional retry -->
      <div v-if="error" class="px-4 pb-1">
        <UAlert color="error" variant="soft" :title="error">
          <template v-if="lastFailedMessage" #actions>
            <UButton size="xs" color="error" variant="solid" @click="handleRetry">
              重試
            </UButton>
          </template>
        </UAlert>
      </div>

      <!-- Input -->
      <form class="border-t border-[var(--jc-border)] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" @submit.prevent="handleSubmit">
        <div class="flex items-end gap-2">
          <UTextarea
            v-model="draft"
            class="flex-1"
            :rows="1"
            autoresize
            :maxrows="4"
            placeholder="例如：查 食飯；找粵拼 ang1；建立草稿（Shift+Enter 換行）"
            :disabled="pending || loadingMessages"
            @keydown.enter.exact.prevent="handleSubmit"
          />
          <UButton
            v-if="pending"
            type="button"
            color="error"
            variant="soft"
            size="sm"
            icon="i-lucide-square"
            @click="stopGeneration"
          >
            停止
          </UButton>
          <UButton
            v-else
            type="submit"
            color="primary"
            size="sm"
            :disabled="!draft.trim() || loadingMessages"
          >
            發送
          </UButton>
        </div>
      </form>
    </template>

    <!-- Audit view -->
    <template v-else>
      <div class="flex-1 min-h-0 overflow-y-auto bg-gray-50/70 dark:bg-slate-900/50 p-4">
        <AgentAuditTimeline :events="auditEvents" :loading="auditLoading" />
      </div>
      <div v-if="auditError" class="px-4 pb-1">
        <UAlert color="error" variant="soft" :title="auditError" />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
const {
  open,
  conversations,
  currentConversationId,
  messages,
  pending,
  loadingConversations,
  loadingMessages,
  error,
  lastFailedMessage,
  refreshConversations,
  createConversation,
  loadConversation,
  archiveConversation,
  sendMessage,
  retryLastMessage,
  stopGeneration,
  resolveConfirmation
} = useAgentChat()

const {
  events: auditEvents,
  loading: auditLoading,
  error: auditError,
  scope: auditScope,
  fetchEvents,
  setConversationFilter,
  setScope
} = useAgentAudit()

const activeTab = ref<'chat' | 'audit'>('chat')
const draft = ref('')
const confirmingArchive = ref(false)
const selectedConversationId = ref<string | undefined>(undefined)
const messagesContainer = ref<HTMLElement | null>(null)
let scrollFrame: number | null = null

const AUTO_SCROLL_THRESHOLD_PX = 80

function isNearBottom(): boolean {
  const container = messagesContainer.value
  if (!container) return true
  return container.scrollHeight - container.scrollTop - container.clientHeight <= AUTO_SCROLL_THRESHOLD_PX
}

function scrollToBottom(force = false) {
  const container = messagesContainer.value
  if (!container) return
  if (force || isNearBottom()) {
    container.scrollTop = container.scrollHeight
  }
}

function scheduleScrollToBottom(force = false) {
  if (!import.meta.client) return
  const shouldScroll = force || isNearBottom()
  if (!shouldScroll) return
  if (scrollFrame !== null) cancelAnimationFrame(scrollFrame)
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = null
    scrollToBottom(true)
  })
}

watch(
  [
    () => messages.value.length,
    () => messages.value.at(-1)?.content.length ?? 0,
    () => messages.value.at(-1)?.toolCall?.summary,
    () => messages.value.at(-1)?.confirmation?.id
  ],
  () => {
    scheduleScrollToBottom(false)
  },
  { flush: 'post' }
)

watch(open, async (isOpen) => {
  if (!isOpen) {
    confirmingArchive.value = false
    return
  }
  await refreshConversations()
  const isWelcomeOnly = messages.value.length === 1 && messages.value[0]?.id === 'agent-welcome'
  if (isWelcomeOnly && currentConversationId.value) {
    const exists = conversations.value.some(conv => conv.id === currentConversationId.value)
    if (exists) {
      await loadConversation(currentConversationId.value)
    } else {
      currentConversationId.value = null
    }
  }
  await nextTick()
  scheduleScrollToBottom(true)
}, { immediate: true })

watch(currentConversationId, (id) => {
  selectedConversationId.value = id ?? undefined
  confirmingArchive.value = false
  if (activeTab.value === 'audit' && auditScope.value === 'current') {
    refreshAudit()
  }
}, { immediate: true })

onBeforeUnmount(() => {
  if (scrollFrame !== null) {
    cancelAnimationFrame(scrollFrame)
    scrollFrame = null
  }
})

async function handleConversationChange(id?: string | null) {
  if (id) {
    await loadConversation(id)
    await nextTick()
    scheduleScrollToBottom(true)
  }
}

async function handleNewConversation() {
  confirmingArchive.value = false
  await createConversation()
  await nextTick()
  scheduleScrollToBottom(true)
}

async function confirmArchive() {
  const id = currentConversationId.value
  confirmingArchive.value = false
  if (id) await archiveConversation(id)
}

async function handleSubmit() {
  const content = draft.value.trim()
  if (!content || pending.value || loadingMessages.value) return
  draft.value = ''
  scheduleScrollToBottom(true)
  await sendMessage(content)
}

async function handleRetry() {
  scheduleScrollToBottom(true)
  await retryLastMessage()
}

async function handleConfirm(payload: { id: string, echo?: string, reason?: string }) {
  await resolveConfirmation(payload.id, true, payload.echo, payload.reason)
  scheduleScrollToBottom(true)
}

async function handleCancel(id: string) {
  await resolveConfirmation(id, false)
  scheduleScrollToBottom(true)
}

function refreshAudit() {
  const cid = auditScope.value === 'current' ? currentConversationId.value : null
  setConversationFilter(cid)
  void fetchEvents(cid)
}

function changeAuditScope(nextScope: 'current' | 'all') {
  setScope(nextScope)
  refreshAudit()
}

function switchToAudit() {
  activeTab.value = 'audit'
  refreshAudit()
}
</script>
