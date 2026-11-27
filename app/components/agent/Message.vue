<template>
  <div
    class="rounded-lg border p-3"
    :class="message.role === 'user'
      ? 'ml-8 border-primary-200 bg-primary-50 dark:border-primary-800 dark:bg-primary-950/40'
      : 'mr-8 border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900'"
  >
    <div class="mb-1 flex items-center gap-2 text-xs text-gray-500">
      <UIcon :name="message.role === 'user' ? 'i-lucide-user' : 'i-lucide-sparkles'" class="size-4" />
      <span>{{ message.role === 'user' ? '你' : 'AI 助手' }}</span>
    </div>

    <div v-if="message.progress?.length" class="mb-3 space-y-1 text-xs text-gray-500">
      <div v-for="step in message.progress" :key="step.label" class="flex items-center gap-2">
        <UIcon
          :name="step.status === 'completed' ? 'i-lucide-check-circle-2' : step.status === 'failed' ? 'i-lucide-alert-circle' : 'i-lucide-loader-2'"
          class="size-3.5"
          :class="step.status === 'running' ? 'animate-spin' : ''"
        />
        <span>
          {{ step.label }}
          <span v-if="step.detail" class="text-gray-400"> — {{ step.detail }}</span>
        </span>
      </div>
    </div>

    <div v-if="primaryMarkdown" class="agent-markdown text-sm text-gray-900 dark:text-gray-100" v-html="renderMarkdown(primaryMarkdown)" />

    <details
      v-if="hasToolDetails"
      class="mt-3 rounded-md border border-blue-100 bg-blue-50/60 p-2 text-xs dark:border-blue-900 dark:bg-blue-950/20"
      @toggle="emit('content-resize')"
    >
      <summary class="cursor-pointer select-none font-medium text-gray-700 dark:text-gray-200">
        {{ detailsSummary }}
      </summary>
      <div v-if="message.streamingToolCall" class="mt-2 rounded-md border border-blue-200 bg-white p-2 dark:border-blue-800 dark:bg-gray-900">
        <div class="mb-1 flex items-center justify-between gap-2">
          <span class="font-medium">{{ message.streamingToolCall.name }}</span>
          <UBadge :color="message.streamingToolCall.status === 'completed' ? 'success' : message.streamingToolCall.status === 'failed' ? 'error' : 'info'" variant="soft">
            {{ toolStatusLabel(message.streamingToolCall.status) }}
          </UBadge>
        </div>
        <pre v-if="message.streamingToolCall.argumentsText" class="max-h-28 overflow-auto rounded bg-gray-50 p-2 text-[11px] dark:bg-gray-950">{{ message.streamingToolCall.argumentsText }}</pre>
      </div>
      <div
        v-for="(tc, idx) in allToolCalls"
        :key="`${tc.name}-${idx}`"
        class="mt-2 rounded-md border border-gray-200 bg-white p-2 dark:border-gray-800 dark:bg-gray-900"
      >
        <div class="mb-1 flex items-center justify-between gap-2">
          <span class="font-medium">{{ tc.name }}</span>
          <UBadge :color="riskBadgeColor(tc.risk)" variant="soft">{{ formatRisk(tc.risk) }}</UBadge>
        </div>
        <p>{{ tc.summary }}</p>
        <pre v-if="showRawData && tc.data" class="mt-2 max-h-40 overflow-auto rounded bg-gray-50 p-2 text-[11px] dark:bg-gray-950">{{ formatData(tc.data) }}</pre>
      </div>
    </details>

    <div v-if="secondaryMarkdown" class="agent-markdown mt-3 text-sm text-gray-900 dark:text-gray-100" v-html="renderMarkdown(secondaryMarkdown)" />

    <div v-if="message.toolCall && (entryResults.length || dialectResults.length || docResults.length || historyResults.length || auditResults.length)" class="mt-3 rounded-md border border-gray-200 bg-gray-50 p-2 text-xs dark:border-gray-800 dark:bg-gray-950">
      <div class="mb-1 flex items-center justify-between gap-2">
        <span class="font-medium">查詢結果</span>
        <UBadge :color="riskBadgeColor(message.toolCall.risk)" variant="soft">{{ formatRisk(message.toolCall.risk) }}</UBadge>
      </div>
      <p>{{ message.toolCall.summary }}</p>
      <ul v-if="message.toolCall.warnings?.length" class="mt-2 list-disc pl-4 text-amber-700 dark:text-amber-300">
        <li v-for="warning in message.toolCall.warnings" :key="warning">{{ warning }}</li>
      </ul>
      <div v-if="entryResults.length" class="mt-2 space-y-2">
        <div
          v-for="entry in entryResults"
          :key="entry.id"
          class="rounded border border-gray-200 bg-white p-2 dark:border-gray-800 dark:bg-gray-900"
        >
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="font-medium text-gray-900 dark:text-gray-100">{{ entry.headword || entry.id }}</div>
              <div class="mt-0.5 text-gray-500">
                {{ formatDialect(entry.dialect) }}
                <span v-if="entry.jyutping?.length"> · {{ entry.jyutping.join('; ') }}</span>
                <span v-if="entry.status"> · {{ formatStatus(entry.status) }}</span>
              </div>
            </div>
            <UBadge v-if="entry.entryType" color="neutral" variant="soft">{{ formatEntryType(entry.entryType) }}</UBadge>
          </div>
          <p v-if="entry.definitionPreview" class="mt-1 text-gray-700 dark:text-gray-300">{{ entry.definitionPreview }}</p>
        </div>
      </div>
      <div v-else-if="dialectResults.length" class="mt-2 grid grid-cols-1 gap-2">
        <div
          v-for="dialect in dialectResults"
          :key="dialect.id"
          class="flex items-center justify-between rounded border border-gray-200 bg-white p-2 dark:border-gray-800 dark:bg-gray-900"
        >
          <span>{{ dialect.label }}</span>
          <code class="text-[11px] text-gray-500">{{ dialect.id }}</code>
        </div>
      </div>
      <div v-else-if="docResults.length" class="mt-2 space-y-2">
        <div
          v-for="doc in docResults"
          :key="doc.slug"
          class="rounded border border-gray-200 bg-white p-2 dark:border-gray-800 dark:bg-gray-900"
        >
          <div class="font-medium text-gray-900 dark:text-gray-100">{{ doc.title }}</div>
          <div class="mt-0.5 text-gray-500">{{ doc.category }} · {{ doc.description }}</div>
          <div v-if="doc.headings?.length" class="mt-1 text-gray-400">章節：{{ doc.headings.join('、') }}</div>
        </div>
      </div>
      <div v-else-if="historyResults.length" class="mt-2 space-y-2">
        <div
          v-for="history in historyResults"
          :key="history.id"
          class="rounded border border-gray-200 bg-white p-2 dark:border-gray-800 dark:bg-gray-900"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="font-medium text-gray-900 dark:text-gray-100">
              {{ history.headword || history.entryId }}
            </div>
            <div class="flex items-center gap-1">
              <UBadge :color="historyActionColor(history.action)" variant="soft">{{ historyActionLabel(history.action) }}</UBadge>
              <UBadge v-if="history.isReverted" color="warning" variant="soft">已還原</UBadge>
            </div>
          </div>
          <div class="mt-0.5 text-gray-500">
            <span v-if="history.user">{{ history.user.displayName || history.user.username }}</span>
            <span v-if="history.dialect"> · {{ formatDialect(history.dialect) }}</span>
            <span> · {{ formatHistoryDate(history.createdAt) }}</span>
          </div>
          <div v-if="history.changedFields?.length" class="mt-1 text-gray-400">
            修改欄位：{{ history.changedFields.join('、') }}
          </div>
        </div>
      </div>
      <div v-else-if="auditResults.length" class="mt-2 space-y-2">
        <div
          v-for="event in auditResults"
          :key="event.id"
          class="rounded border border-gray-200 bg-white p-2 dark:border-gray-800 dark:bg-gray-900"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
              <UBadge :color="auditEventColor(event.eventType)" variant="soft">{{ event.eventTypeLabel }}</UBadge>
              <span v-if="event.toolName" class="font-medium text-gray-700 dark:text-gray-300">{{ event.toolName }}</span>
            </div>
            <span class="text-gray-400">{{ formatHistoryDate(event.createdAt) }}</span>
          </div>
          <p v-if="event.outputSummary" class="mt-1 text-gray-600 dark:text-gray-400">{{ event.outputSummary }}</p>
          <p v-if="event.blockedReason" class="mt-1 text-red-600 dark:text-red-400">原因：{{ event.blockedReason }}</p>
        </div>
      </div>
    </div>

    <div v-if="message.localAction" class="mt-3 rounded-md border border-blue-200 bg-blue-50 p-2 text-xs dark:border-blue-800 dark:bg-blue-950/30">
      <div class="mb-2 font-medium">{{ message.localAction.label }}</div>
      <div v-if="message.localAction.kind === 'navigate' && message.localAction.to" class="flex items-center gap-2">
        <UButton size="xs" color="primary" variant="soft" @click="applyLocalAction(message.localAction!)">
          前往 {{ message.localAction.to }}
        </UButton>
      </div>
      <template v-else>
        <div v-if="message.localAction.kind === 'apply_filters' && message.localAction.filters" class="mb-2 space-y-1">
          <div v-if="message.localAction.filters.clearAll" class="text-gray-600 dark:text-gray-400">清除所有篩選條件</div>
          <div v-if="message.localAction.filters.query" class="text-gray-600 dark:text-gray-400">搜尋：{{ message.localAction.filters.query }}</div>
          <div v-if="message.localAction.filters.dialect" class="text-gray-600 dark:text-gray-400">方言：{{ formatDialect(message.localAction.filters.dialect) }}</div>
          <div v-if="message.localAction.filters.status" class="text-gray-600 dark:text-gray-400">狀態：{{ formatStatus(message.localAction.filters.status) }}</div>
          <div v-if="message.localAction.filters.theme" class="text-gray-600 dark:text-gray-400">主題：{{ message.localAction.filters.theme }}</div>
          <div v-if="message.localAction.filters.createdBy" class="text-gray-600 dark:text-gray-400">用戶：{{ message.localAction.filters.createdBy }}</div>
          <div v-if="message.localAction.filters.view" class="text-gray-600 dark:text-gray-400">視圖：{{ viewLabel(message.localAction.filters.view) }}</div>
          <div v-if="message.localAction.filters.formula" class="text-gray-600 dark:text-gray-400">公式：{{ message.localAction.filters.formula }}</div>
          <div v-if="message.localAction.filters.regexRows?.length" class="text-gray-600 dark:text-gray-400">
            正則條件 {{ message.localAction.filters.regexRows.length }} 條
          </div>
        </div>
        <div v-else-if="message.localAction.kind === 'open_entry'" class="mb-2 text-gray-600 dark:text-gray-400">
          詞條 ID：{{ message.localAction.entryId }}
        </div>
        <div v-else-if="message.localAction.kind === 'switch_view'" class="mb-2 text-gray-600 dark:text-gray-400">
          視圖模式：{{ viewLabel(message.localAction.view) }}
        </div>
        <div v-else-if="message.localAction.kind === 'toggle_advanced_filter'" class="mb-2 text-gray-600 dark:text-gray-400">
          {{ message.localAction.open ? '打開進階篩選面板' : '關閉進階篩選面板' }}
        </div>
        <UButton size="xs" color="primary" variant="soft" @click="applyLocalAction(message.localAction!)">
          {{ actionButtonLabel(message.localAction!.kind) }}
        </UButton>
      </template>
    </div>

    <AgentConfirmationCard
      v-if="message.confirmation"
      class="mt-3"
      :confirmation="message.confirmation"
      :disabled="pending"
      @confirm="$emit('confirm', $event)"
      @cancel="$emit('cancel', $event)"
    />
  </div>
</template>

<script setup lang="ts">
import type { AgentChatMessage, AgentEntrySummary, AgentLocalActionSummary, AgentToolCallSummary } from '../../types/agent'
import { DIALECT_LABELS } from '~shared/dialects'

const props = defineProps<{
  message: AgentChatMessage
  pending?: boolean
}>()

const emit = defineEmits<{
  confirm: [{ id: string, echo?: string, reason?: string }]
  cancel: [string]
  'content-resize': []
}>()

const { dispatchLocalAction } = useAgentChat()

const allToolCalls = computed<AgentToolCallSummary[]>(() => {
  if (props.message.toolCalls?.length) return props.message.toolCalls
  return props.message.toolCall ? [props.message.toolCall] : []
})

const hasToolDetails = computed(() => Boolean(props.message.streamingToolCall || allToolCalls.value.length))
const toolData = computed(() => props.message.toolCall?.data as any)

function normalizeEntryResult(raw: any): AgentEntrySummary {
  const headword = typeof raw.headword === 'string'
    ? raw.headword
    : String(raw.headword?.display ?? raw.text ?? '')
  const dialect = typeof raw.dialect === 'string'
    ? raw.dialect
    : String(raw.dialect?.name ?? raw.region ?? '')
  const definitionPreview = raw.definitionPreview ?? raw.senses?.[0]?.definition ?? raw.definition
  const jyutping = Array.isArray(raw.jyutping)
    ? raw.jyutping
    : Array.isArray(raw.phonetic?.jyutping)
      ? raw.phonetic.jyutping
      : undefined
  return {
    id: String(raw.id ?? raw._id ?? ''),
    headword,
    dialect,
    status: String(raw.status ?? ''),
    entryType: raw.entryType,
    definitionPreview,
    jyutping
  }
}

const entryResults = computed<AgentEntrySummary[]>(() => {
  const data = toolData.value
  if (!data) return []
  if (Array.isArray(data.entries)) return data.entries.map(normalizeEntryResult)
  if (Array.isArray(data.sameDialect) || Array.isArray(data.otherDialects)) {
    return [...(data.sameDialect || []), ...(data.otherDialects || [])].map(normalizeEntryResult)
  }
  if (data.entry) {
    return [normalizeEntryResult(data.entry)]
  }
  return []
})

const dialectResults = computed<Array<{ id: string, label: string }>>(() => toolData.value?.dialects || [])
const docResults = computed(() => toolData.value?.docs || [])
const historyResults = computed(() => toolData.value?.histories || [])
const auditResults = computed(() => toolData.value?.events || [])
const showRawData = computed(() => import.meta.dev)

const markdownParts = computed(() => {
  if (!hasToolDetails.value) {
    return { primary: props.message.content.trim(), secondary: '' }
  }
  return splitMarkdownForDetails(props.message.content)
})
const primaryMarkdown = computed(() => markdownParts.value.primary)
const secondaryMarkdown = computed(() => markdownParts.value.secondary)

const detailsSummary = computed(() => {
  if (props.message.streamingToolCall?.status === 'streaming') return `正在生成工具參數：${props.message.streamingToolCall.name}`
  if (props.message.streamingToolCall?.status === 'running') return `正在執行工具：${props.message.streamingToolCall.name}`
  if (allToolCalls.value.length > 1) return `查詢細節（${allToolCalls.value.length} 項工具調用）`
  if (props.message.toolCall) return `查詢細節：${props.message.toolCall.name}`
  return '查詢細節'
})

function toolStatusLabel(status: string) {
  if (status === 'streaming') return '生成參數'
  if (status === 'running') return '執行中'
  if (status === 'completed') return '完成'
  if (status === 'failed') return '失敗'
  return status
}

function formatRisk(risk: string) {
  const labels: Record<string, string> = {
    safe: '安全',
    local_ui: '本地操作',
    draft_write: '草稿寫入',
    editorial: '審核操作',
    destructive: '高風險',
    admin: '管理操作'
  }
  return labels[risk] || risk
}

function riskBadgeColor(risk: string): 'success' | 'info' | 'warning' | 'error' | 'neutral' {
  if (risk === 'safe') return 'success'
  if (risk === 'local_ui') return 'info'
  if (risk === 'draft_write') return 'warning'
  if (risk === 'editorial' || risk === 'destructive' || risk === 'admin') return 'error'
  return 'neutral'
}

function formatEntryType(type: string) {
  const labels: Record<string, string> = {
    word: '詞',
    character: '字',
    phrase: '短語',
    idiom: '熟語',
    proverb: '諺語'
  }
  return labels[type] || type
}

function formatStatus(status: string) {
  const labels: Record<string, string> = {
    draft: '草稿',
    pending_review: '待審核',
    approved: '已發佈',
    rejected: '已拒絕'
  }
  return labels[status] || status
}

function formatDialect(dialect: string) {
  return (DIALECT_LABELS as Record<string, string>)[dialect] || dialect || '未知方言'
}

/**
 * Splits markdown at the first paragraph/heading break outside fenced code blocks,
 * only used when tool details are rendered between intro and body.
 */
function splitMarkdownForDetails(content: string) {
  const trimmed = content.trim()
  if (!trimmed) return { primary: '', secondary: '' }

  const lines = trimmed.split('\n')
  let inCodeFence = false

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (line.trim().startsWith('```')) {
      inCodeFence = !inCodeFence
      continue
    }
    if (inCodeFence) continue

    if (i > 0 && line.trim() === '') {
      const primary = lines.slice(0, i).join('\n').trim()
      const secondary = lines.slice(i + 1).join('\n').trim()
      if (primary && secondary) return { primary, secondary }
    }
    if (i > 0 && /^#{1,3}\s+/.test(line.trim())) {
      const primary = lines.slice(0, i).join('\n').trim()
      const secondary = lines.slice(i).join('\n').trim()
      if (primary && secondary) return { primary, secondary }
    }
  }

  return { primary: trimmed, secondary: '' }
}

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

function isSafeLinkHref(href: string): boolean {
  const trimmed = href.trim()
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

function renderInlineMarkdown(value: string) {
  // Isolate inline code spans first so ** and [] inside code are never parsed as formatting
  const codeSpans: string[] = []
  const withPlaceholders = value.replace(/`([^`]+)`/g, (_match, code: string) => {
    const token = `\u0000CODE_${codeSpans.length}\u0000`
    codeSpans.push(`<code>${escapeHtml(code)}</code>`)
    return token
  })

  let html = escapeHtml(withPlaceholders)

  // Safe markdown links [label](url)
  html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_match, label: string, rawHref: string) => {
    const decodedHref = rawHref.replaceAll('&amp;', '&')
    if (!isSafeLinkHref(decodedHref)) return label
    const safeHref = escapeHtml(decodedHref)
    const externalAttrs = decodedHref.startsWith('/') ? '' : ' target="_blank" rel="noopener noreferrer"'
    return `<a href="${safeHref}"${externalAttrs}>${label}</a>`
  })

  // Bold **text**
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')

  // Restore isolated inline code spans
  return html.replace(/\u0000CODE_(\d+)\u0000/g, (_match, idx: string) => codeSpans[Number(idx)] ?? '')
}

function isMarkdownTableSeparator(line: string) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line)
}

function parseTableRow(line: string) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
}

function renderTable(lines: string[]) {
  const [headerLine = '', , ...bodyLines] = lines
  const headers = parseTableRow(headerLine)
  const rows = bodyLines.map(parseTableRow)
  return `<div class="table-wrap"><table><thead><tr>${headers.map(header => `<th>${renderInlineMarkdown(header)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${renderInlineMarkdown(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
}

function renderMarkdown(markdown: string) {
  const lines = markdown.split('\n')
  const html: string[] = []
  let listType: 'ul' | 'ol' | null = null
  let inCode = false
  const codeLines: string[] = []

  function closeList() {
    if (listType) {
      html.push(`</${listType}>`)
      listType = null
    }
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const nextLine = lines[index + 1]
    if (!inCode && line.includes('|') && nextLine && isMarkdownTableSeparator(nextLine)) {
      closeList()
      const tableLines = [line, nextLine]
      index += 2
      while (index < lines.length && (lines[index] ?? '').includes('|') && (lines[index] ?? '').trim()) {
        tableLines.push(lines[index]!)
        index += 1
      }
      index -= 1
      html.push(renderTable(tableLines))
      continue
    }
    if (line.trim().startsWith('```')) {
      if (inCode) {
        html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`)
        codeLines.length = 0
        inCode = false
      } else {
        closeList()
        inCode = true
      }
      continue
    }
    if (inCode) {
      codeLines.push(line)
      continue
    }

    const trimmed = line.trim()
    if (!trimmed) {
      closeList()
      continue
    }
    if (trimmed.startsWith('### ')) {
      closeList()
      html.push(`<h3>${renderInlineMarkdown(trimmed.slice(4))}</h3>`)
      continue
    }
    if (trimmed.startsWith('## ')) {
      closeList()
      html.push(`<h2>${renderInlineMarkdown(trimmed.slice(3))}</h2>`)
      continue
    }
    if (trimmed.startsWith('# ')) {
      closeList()
      html.push(`<h1>${renderInlineMarkdown(trimmed.slice(2))}</h1>`)
      continue
    }
    if (/^[-*]\s+/.test(trimmed)) {
      if (listType !== 'ul') {
        closeList()
        html.push('<ul>')
        listType = 'ul'
      }
      html.push(`<li>${renderInlineMarkdown(trimmed.replace(/^[-*]\s+/, ''))}</li>`)
      continue
    }
    if (/^\d+\.\s+/.test(trimmed)) {
      if (listType !== 'ol') {
        closeList()
        html.push('<ol>')
        listType = 'ol'
      }
      html.push(`<li>${renderInlineMarkdown(trimmed.replace(/^\d+\.\s+/, ''))}</li>`)
      continue
    }
    closeList()
    html.push(`<p>${renderInlineMarkdown(line)}</p>`)
  }
  closeList()
  if (inCode) html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`)
  return html.join('')
}

function formatData(data: unknown) {
  return JSON.stringify(data, null, 2)
}

function applyLocalAction(action: AgentLocalActionSummary) {
  void dispatchLocalAction(action)
}

function actionButtonLabel(kind: string) {
  const labels: Record<string, string> = {
    apply_filters: '套用篩選',
    switch_view: '切換視圖',
    toggle_advanced_filter: '套用',
    open_entry: '查看詞條'
  }
  return labels[kind] || '套用'
}

function viewLabel(view?: string) {
  const labels: Record<string, string> = {
    flat: '平鋪視圖',
    aggregated: '詞頭聚合視圖',
    lexeme: '詞語組視圖'
  }
  return labels[view || ''] || view || ''
}

function historyActionLabel(action: string) {
  const labels: Record<string, string> = {
    create: '新增',
    update: '修改',
    delete: '刪除',
    status_change: '狀態變更'
  }
  return labels[action] || action
}

function historyActionColor(action: string) {
  const colors: Record<string, string> = {
    create: 'success',
    update: 'info',
    delete: 'error',
    status_change: 'warning'
  }
  return (colors[action] || 'neutral') as any
}

function formatHistoryDate(dateStr: string) {
  if (!dateStr) return ''
  try {
    const d = new Date(dateStr)
    return d.toLocaleString('zh-Hant', { dateStyle: 'short', timeStyle: 'short' })
  } catch {
    return dateStr
  }
}

function auditEventColor(eventType: string) {
  const colors: Record<string, string> = {
    tool_call_started: 'info',
    tool_call_result: 'success',
    confirmation_requested: 'warning',
    confirmation_accepted: 'success',
    confirmation_rejected: 'error',
    confirmation_failed: 'error',
    confirmation_expired: 'neutral',
    blocked_action: 'error',
    model_error: 'error'
  }
  return (colors[eventType] || 'neutral') as any
}
</script>

<style scoped>
.agent-markdown {
  min-width: 0;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.agent-markdown :deep(*) {
  max-width: 100%;
}

.agent-markdown :deep(h1),
.agent-markdown :deep(h2),
.agent-markdown :deep(h3) {
  margin: 0.75rem 0 0.35rem;
  font-weight: 700;
  line-height: 1.3;
}

.agent-markdown :deep(p) {
  margin: 0.35rem 0;
}

.agent-markdown :deep(ul) {
  margin: 0.35rem 0;
  padding-left: 1.1rem;
  list-style: disc;
}

.agent-markdown :deep(ol) {
  margin: 0.35rem 0;
  padding-left: 1.25rem;
  list-style: decimal;
}

.agent-markdown :deep(a) {
  color: rgb(var(--ui-primary));
  text-decoration: underline;
}

.agent-markdown :deep(.table-wrap) {
  margin: 0.5rem 0;
  overflow-x: auto;
}

.agent-markdown :deep(table) {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.9em;
}

.agent-markdown :deep(th),
.agent-markdown :deep(td) {
  border: 1px solid rgb(var(--ui-border));
  padding: 0.35rem 0.45rem;
  text-align: left;
  vertical-align: top;
}

.agent-markdown :deep(th) {
  background: rgb(var(--ui-bg-muted));
  font-weight: 700;
}

.agent-markdown :deep(code) {
  border-radius: 0.25rem;
  background: rgb(var(--ui-bg-muted));
  padding: 0.08rem 0.25rem;
  font-size: 0.85em;
}

.agent-markdown :deep(pre) {
  margin: 0.5rem 0;
  overflow: auto;
  border-radius: 0.5rem;
  background: rgb(var(--ui-bg-muted));
  padding: 0.75rem;
}
</style>
