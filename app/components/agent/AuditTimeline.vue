<template>
  <div class="space-y-1">
    <div v-if="loading" class="flex items-center justify-center py-8 text-sm text-gray-400">
      <UIcon name="i-lucide-loader-2" class="mr-2 h-4 w-4 animate-spin" />
      載入中…
    </div>
    <div v-else-if="!events.length" class="py-8 text-center text-sm text-gray-400">
      暫無審計記錄
    </div>
    <template v-else>
      <div
        v-for="event in events"
        :key="event.id"
        class="rounded-md px-2 py-2 transition-colors hover:bg-gray-100 dark:hover:bg-slate-800"
      >
        <button
          type="button"
          class="flex w-full gap-3 text-left"
          @click="toggleExpand(event.id)"
        >
          <!-- Icon -->
          <div class="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full" :class="eventIconBg(event)">
            <UIcon :name="eventIcon(event)" class="h-3.5 w-3.5" :class="eventIconColor(event)" />
          </div>

          <!-- Content -->
          <div class="min-w-0 flex-1">
            <div class="flex items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="text-xs font-medium text-gray-700 dark:text-gray-300">
                  {{ eventLabel(event) }}
                </span>
                <UBadge
                  v-if="event.toolName"
                  size="xs"
                  variant="soft"
                  color="primary"
                  :label="event.toolName.replace('jyutcollab.', '')"
                />
                <UBadge
                  v-if="event.risk && event.risk !== 'safe'"
                  size="xs"
                  variant="soft"
                  :color="riskColor(event.risk)"
                  :label="riskLabel(event.risk)"
                />
              </div>
              <UIcon
                v-if="hasDetails(event)"
                :name="expandedIds.has(event.id) ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
                class="h-3.5 w-3.5 shrink-0 text-gray-400"
              />
            </div>

            <p
              v-if="event.outputSummary"
              class="mt-0.5 text-xs text-gray-500 dark:text-gray-400"
              :class="expandedIds.has(event.id) ? 'whitespace-pre-wrap break-words' : 'truncate'"
              :title="event.outputSummary"
            >
              {{ event.outputSummary }}
            </p>
            <p v-if="event.blockedReason" class="mt-0.5 text-xs text-red-500 break-words">
              {{ event.blockedReason }}
            </p>
            <span class="text-[10px] text-gray-400 dark:text-gray-500">
              {{ formatTime(event.createdAt) }}
            </span>
          </div>
        </button>

        <!-- Expanded payload details -->
        <div
          v-if="expandedIds.has(event.id) && hasDetails(event)"
          class="mt-2 ml-9 space-y-2 border-t border-gray-200 pt-2 text-[11px] dark:border-slate-700"
        >
          <div v-if="event.inputRedacted !== undefined">
            <div class="mb-0.5 font-medium text-gray-500 dark:text-gray-400">輸入（已脫敏）</div>
            <pre class="max-h-36 overflow-auto rounded bg-white p-2 text-gray-700 dark:bg-slate-900 dark:text-gray-300">{{ formatPayload(event.inputRedacted) }}</pre>
          </div>
          <div v-if="event.outputRedacted !== undefined">
            <div class="mb-0.5 font-medium text-gray-500 dark:text-gray-400">輸出（已脫敏）</div>
            <pre class="max-h-36 overflow-auto rounded bg-white p-2 text-gray-700 dark:bg-slate-900 dark:text-gray-300">{{ formatPayload(event.outputRedacted) }}</pre>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import type { AgentAuditEventItem } from '~/types/agent'

defineProps<{
  events: AgentAuditEventItem[]
  loading?: boolean
}>()

const expandedIds = ref<Set<string>>(new Set())

const EVENT_LABELS: Record<string, string> = {
  conversation_created: '建立對話',
  conversation_archived: '封存對話',
  user_message: '用戶訊息',
  assistant_message: '助手回覆',
  tool_call_started: '工具調用開始',
  tool_call_result: '工具調用結果',
  confirmation_requested: '請求確認',
  confirmation_accepted: '確認已接受',
  confirmation_rejected: '確認已拒絕',
  confirmation_failed: '確認失敗',
  confirmation_expired: '確認已過期',
  blocked_action: '操作被阻止',
  model_error: '模型錯誤'
}

const RISK_LABELS: Record<string, string> = {
  safe: '安全',
  local_ui: '本地操作',
  draft_write: '草稿寫入',
  editorial: '審核操作',
  destructive: '高風險',
  admin: '管理操作'
}

function toggleExpand(id: string) {
  const next = new Set(expandedIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expandedIds.value = next
}

function hasDetails(event: AgentAuditEventItem): boolean {
  return event.inputRedacted !== undefined || event.outputRedacted !== undefined || Boolean(event.outputSummary && event.outputSummary.length > 60)
}

function formatPayload(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function eventLabel(event: AgentAuditEventItem): string {
  return EVENT_LABELS[event.eventType] || event.eventType
}

function riskLabel(risk: string): string {
  return RISK_LABELS[risk] || risk
}

function eventIcon(event: AgentAuditEventItem): string {
  const map: Record<string, string> = {
    conversation_created: 'i-lucide-message-square-plus',
    conversation_archived: 'i-lucide-archive',
    user_message: 'i-lucide-user',
    assistant_message: 'i-lucide-bot',
    tool_call_started: 'i-lucide-play',
    tool_call_result: 'i-lucide-check-circle',
    confirmation_requested: 'i-lucide-alert-circle',
    confirmation_accepted: 'i-lucide-check',
    confirmation_rejected: 'i-lucide-x-circle',
    confirmation_failed: 'i-lucide-alert-triangle',
    confirmation_expired: 'i-lucide-clock',
    blocked_action: 'i-lucide-shield-x',
    model_error: 'i-lucide-alert-triangle'
  }
  return map[event.eventType] || 'i-lucide-circle'
}

function eventIconBg(event: AgentAuditEventItem): string {
  if (event.eventType === 'blocked_action' || event.eventType === 'model_error' || event.eventType === 'confirmation_failed') {
    return 'bg-red-100 dark:bg-red-900/30'
  }
  if (event.eventType.startsWith('confirmation_')) return 'bg-amber-100 dark:bg-amber-900/30'
  if (event.eventType === 'tool_call_result') return 'bg-green-100 dark:bg-green-900/30'
  return 'bg-gray-100 dark:bg-gray-800'
}

function eventIconColor(event: AgentAuditEventItem): string {
  if (event.eventType === 'blocked_action' || event.eventType === 'model_error' || event.eventType === 'confirmation_failed') {
    return 'text-red-500'
  }
  if (event.eventType.startsWith('confirmation_')) return 'text-amber-500'
  if (event.eventType === 'tool_call_result') return 'text-green-600'
  return 'text-gray-500'
}

function riskColor(risk: string): 'error' | 'warning' | 'info' {
  if (risk.includes('admin') || risk.includes('destructive') || risk.includes('delete') || risk.includes('editorial')) return 'error'
  if (risk.includes('draft') || risk.includes('write')) return 'warning'
  return 'info'
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  if (diffMs < 60_000) return '剛才'
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)} 分鐘前`
  if (diffMs < 86_400_000) return `${Math.floor(diffMs / 3_600_000)} 小時前`
  return date.toLocaleDateString('zh-HK', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}
</script>
