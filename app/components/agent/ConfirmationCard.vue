<template>
  <div
    class="rounded-md border p-3 text-sm"
    :class="isTerminal
      ? 'border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-900/60'
      : 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30'"
  >
    <div class="mb-2 flex items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <span class="font-semibold" :class="isTerminal ? 'text-gray-700 dark:text-gray-200' : 'text-amber-900 dark:text-amber-100'">
          需要確認
        </span>
        <UBadge v-if="isTerminal" :color="statusBadgeColor" variant="soft" size="xs">
          {{ statusLabel }}
        </UBadge>
        <span v-else-if="remainingSeconds !== null" class="text-[11px] text-amber-700 dark:text-amber-300">
          剩餘 {{ formatRemaining(remainingSeconds) }}
        </span>
      </div>
      <UBadge :color="riskBadgeColor" variant="soft">{{ riskLabel }}</UBadge>
    </div>

    <p class="mb-2" :class="isTerminal ? 'text-gray-700 dark:text-gray-300' : 'text-amber-900 dark:text-amber-100'">
      {{ confirmation.summary }}
    </p>
    <div class="mb-2 text-xs" :class="isTerminal ? 'text-gray-500 dark:text-gray-400' : 'text-amber-800 dark:text-amber-200'">
      目標：{{ confirmation.target.label }}
    </div>
    <ul class="mb-3 list-disc pl-4 text-xs" :class="isTerminal ? 'text-gray-500 dark:text-gray-400' : 'text-amber-800 dark:text-amber-200'">
      <li v-for="item in confirmation.consequences" :key="item">{{ item }}</li>
    </ul>

    <template v-if="!isTerminal">
      <div v-if="confirmation.requiredEcho" class="mb-2">
        <UInput
          v-model="echo"
          :disabled="isLocked"
          :placeholder="`輸入「${confirmation.requiredEcho}」以確認`"
        />
      </div>
      <div v-if="confirmation.action === 'reject_review_entry'" class="mb-2">
        <UTextarea
          v-model="reason"
          :disabled="isLocked"
          placeholder="請填寫拒絕原因"
          :rows="2"
        />
      </div>

      <div class="flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          size="sm"
          :disabled="isLocked"
          @click="handleCancel"
        >
          取消
        </UButton>
        <UButton
          color="warning"
          size="sm"
          :loading="submitting"
          :disabled="isLocked || !canConfirm"
          @click="handleConfirm"
        >
          確認執行
        </UButton>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import type { AgentConfirmationSummary } from '../../types/agent'

const props = defineProps<{
  confirmation: AgentConfirmationSummary
  disabled?: boolean
}>()

const emit = defineEmits<{
  confirm: [{ id: string, echo?: string, reason?: string }]
  cancel: [string]
}>()

const echo = ref('')
const reason = ref('')
const submitting = ref(false)
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null

const expiresAtMs = computed(() => {
  if (!props.confirmation.expiresAt) return null
  const ts = new Date(props.confirmation.expiresAt).getTime()
  return Number.isFinite(ts) ? ts : null
})

const isExpiredLocally = computed(() => {
  if (expiresAtMs.value === null) return false
  return now.value >= expiresAtMs.value
})

const effectiveStatus = computed(() => {
  const status = props.confirmation.status
  if (status && status !== 'pending') return status
  if (isExpiredLocally.value) return 'expired'
  return 'pending'
})

const isTerminal = computed(() => effectiveStatus.value !== 'pending')
const isLocked = computed(() => Boolean(props.disabled) || submitting.value || isTerminal.value)

const remainingSeconds = computed(() => {
  if (isTerminal.value || expiresAtMs.value === null) return null
  return Math.max(0, Math.ceil((expiresAtMs.value - now.value) / 1000))
})

const riskLabel = computed(() => {
  const labels: Record<string, string> = {
    draft_write: '草稿寫入',
    editorial: '審核操作',
    destructive: '高風險操作',
    admin: '管理操作'
  }
  return labels[props.confirmation.risk] || props.confirmation.risk
})

const riskBadgeColor = computed<'warning' | 'error' | 'info'>(() => {
  if (props.confirmation.risk === 'draft_write') return 'warning'
  if (props.confirmation.risk === 'editorial' || props.confirmation.risk === 'destructive' || props.confirmation.risk === 'admin') {
    return 'error'
  }
  return 'info'
})

const statusLabel = computed(() => {
  const labels: Record<string, string> = {
    accepted: '已確認執行',
    rejected: '已取消',
    expired: '已過期',
    failed: '執行失敗'
  }
  return labels[effectiveStatus.value] || effectiveStatus.value
})

const statusBadgeColor = computed<'success' | 'neutral' | 'error'>(() => {
  if (effectiveStatus.value === 'accepted') return 'success'
  if (effectiveStatus.value === 'failed') return 'error'
  return 'neutral'
})

const canConfirm = computed(() => {
  if (isTerminal.value) return false
  if (props.confirmation.requiredEcho && echo.value !== props.confirmation.requiredEcho) return false
  if (props.confirmation.action === 'reject_review_entry' && !reason.value.trim()) return false
  return true
})

function formatRemaining(seconds: number) {
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return mins > 0 ? `${mins}:${String(secs).padStart(2, '0')}` : `${secs}s`
}

function handleConfirm() {
  if (isLocked.value || !canConfirm.value) return
  submitting.value = true
  emit('confirm', { id: props.confirmation.id, echo: echo.value, reason: reason.value })
}

function handleCancel() {
  if (isLocked.value) return
  submitting.value = true
  emit('cancel', props.confirmation.id)
}

watch(() => props.disabled, (next) => {
  if (!next) submitting.value = false
})

watch(() => props.confirmation.status, () => {
  submitting.value = false
})

onMounted(() => {
  if (!isTerminal.value && expiresAtMs.value !== null) {
    timer = setInterval(() => {
      now.value = Date.now()
      if (isExpiredLocally.value && timer) {
        clearInterval(timer)
        timer = null
      }
    }, 1000)
  }
})

onBeforeUnmount(() => {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
})
</script>
