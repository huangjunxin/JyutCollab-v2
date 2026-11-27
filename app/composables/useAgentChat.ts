import type {
  AgentChatMessage,
  AgentConfirmationResponse,
  AgentConfirmationSummary,
  AgentConversationSummary,
  AgentLocalActionSummary,
  AgentPageContext
} from '../types/agent'

const WELCOME_MESSAGE: AgentChatMessage = {
  id: 'agent-welcome',
  role: 'assistant',
  content: '我可以幫你查詞條、查歷史、解答使用指南問題，還能幫你套用篩選條件。試試問我：「查 食飯」、「找粵拼 ang1」、「怎麼回退歷史」、「幫我找動物相關的詞」。',
  createdAt: new Date().toISOString()
}

const STORAGE_KEY_PREFIX = 'jyutcollab-agent-current-conversation-id'
const STREAM_IDLE_TIMEOUT_MS = 30_000

let activeAbortController: AbortController | null = null
let activeAbortReason: 'user' | 'timeout' | 'switch' | null = null
let activeRunId = 0
let conversationListRequest = 0
let authWatcherRegistered = false
let storageWatcherRegistered = false

function storageKeyForUser(userId?: string | null): string | null {
  if (!userId) return null
  return `${STORAGE_KEY_PREFIX}:${userId}`
}

export function useAgentChat() {
  const route = useRoute()
  const router = useRouter()
  const { user } = useUserSession()
  const { isMobile } = useMobileBreakpoint()
  const { enqueue: enqueueAgentAction, clear: clearAgentActions } = useAgentActions()
  const { reset: resetAgentAudit } = useAgentAudit()
  const { pageContext: sharedPageContext } = useAgentPageContext()
  const legacyInjectedContext = inject<AgentPageContext | Ref<AgentPageContext> | ComputedRef<AgentPageContext> | null>('agentPageContext', null)

  const open = useState('agent-sidebar-open', () => false)
  const conversations = useState<AgentConversationSummary[]>('agent-chat-conversations', () => [])
  const currentConversationId = useState<string | null>('agent-chat-current-conversation-id', () => {
    if (!import.meta.client) return null
    const key = storageKeyForUser((user.value as any)?.id)
    return key ? localStorage.getItem(key) : null
  })
  const messages = useState<AgentChatMessage[]>('agent-chat-messages', () => [{ ...WELCOME_MESSAGE, createdAt: new Date().toISOString() }])
  const pending = useState('agent-chat-pending', () => false)
  const loadingConversations = useState('agent-chat-loading-conversations', () => false)
  const loadingMessages = useState('agent-chat-loading-messages', () => false)
  const error = useState<string | null>('agent-chat-error', () => null)
  const lastFailedMessage = useState<string | null>('agent-chat-last-failed-message', () => null)

  function welcomeMessages(): AgentChatMessage[] {
    return [{ ...WELCOME_MESSAGE, createdAt: new Date().toISOString() }]
  }

  function buildPageContext(): AgentPageContext {
    const activeCtx = sharedPageContext.value ?? unref(legacyInjectedContext)
    if (activeCtx) return activeCtx

    const ctx: AgentPageContext = { route: route.fullPath }
    if (route.path === '/entries') {
      ctx.filters = {}
      const q = route.query
      if (q.query) ctx.filters.query = String(q.query)
      if (q.dialect) ctx.filters.dialect = String(q.dialect)
      if (q.status) ctx.filters.status = String(q.status)
      if (q.theme) ctx.filters.theme = String(q.theme)
      if (q.createdBy) ctx.filters.createdBy = String(q.createdBy)
      if (q.view) ctx.view = String(q.view)
    }
    return ctx
  }

  function abortActiveStream(reason: 'user' | 'switch') {
    activeRunId += 1
    loadingMessages.value = false
    if (activeAbortController) {
      activeAbortReason = reason
      activeAbortController.abort()
      activeAbortController = null
    }
    if (pending.value) {
      pending.value = false
      messages.value = messages.value.map(message => {
        const hasRunning = message.progress?.some(step => step.status === 'running')
          || message.streamingToolCall?.status === 'running'
          || message.streamingToolCall?.status === 'streaming'
        if (!hasRunning) return message
        return {
          ...message,
          content: message.content || (reason === 'user' ? '已停止生成。' : '請求已切換並中斷。'),
          progress: message.progress?.map(step => ({
            ...step,
            status: step.status === 'completed' ? 'completed' : 'failed'
          })),
          streamingToolCall: message.streamingToolCall
            ? { ...message.streamingToolCall, status: message.streamingToolCall.status === 'completed' ? 'completed' : 'failed' }
            : undefined
        }
      })
    }
  }

  function stopGeneration() {
    abortActiveStream('user')
  }

  function resetState(nextUserId?: string | null) {
    abortActiveStream('switch')
    conversationListRequest += 1
    conversations.value = []
    loadingConversations.value = false
    messages.value = welcomeMessages()
    error.value = null
    lastFailedMessage.value = null
    open.value = false
    clearAgentActions()
    resetAgentAudit()

    if (import.meta.client) {
      const key = storageKeyForUser(nextUserId)
      currentConversationId.value = key ? localStorage.getItem(key) : null
    } else {
      currentConversationId.value = null
    }
  }

  if (import.meta.client && !storageWatcherRegistered) {
    storageWatcherRegistered = true
    watch(currentConversationId, (id) => {
      const key = storageKeyForUser((user.value as any)?.id)
      if (!key) return
      if (id) localStorage.setItem(key, id)
      else localStorage.removeItem(key)
    })
  }

  if (import.meta.client && !authWatcherRegistered) {
    authWatcherRegistered = true
    watch(
      () => (user.value as any)?.id as string | undefined,
      (nextId, prevId) => {
        if (nextId === prevId) return
        // Clean legacy unscoped key if present
        localStorage.removeItem(STORAGE_KEY_PREFIX)
        resetState(nextId)
      }
    )
  }

  function updateMessage(id: string, updater: (message: AgentChatMessage) => AgentChatMessage) {
    messages.value = messages.value.map(message => message.id === id ? updater(message) : message)
  }

  async function dispatchLocalAction(action: AgentLocalActionSummary) {
    if (action.kind === 'navigate' && action.to) {
      await router.push(action.to)
      if (isMobile.value) open.value = false
      return
    }

    const targetRoute = action.targetRoute
    if (targetRoute && !route.path.startsWith(targetRoute)) {
      enqueueAgentAction(action)
      await router.push(targetRoute)
    } else {
      enqueueAgentAction(action)
    }

    if (isMobile.value && (action.kind === 'apply_filters' || action.kind === 'open_entry' || action.kind === 'switch_view')) {
      open.value = false
    }
  }

  async function refreshConversations() {
    if (!import.meta.client) return
    const userId = user.value?.id
    if (!userId) return
    const request = ++conversationListRequest
    const isCurrent = () => request === conversationListRequest && user.value?.id === userId
    loadingConversations.value = true
    try {
      const response = await $fetch<{ conversations: AgentConversationSummary[] }>('/api/agent/conversations')
      if (isCurrent()) conversations.value = response.conversations
    } catch (err: any) {
      if (isCurrent()) error.value = err?.data?.message || err?.message || '無法載入對話列表。'
    } finally {
      if (isCurrent()) loadingConversations.value = false
    }
  }

  async function createConversation() {
    abortActiveStream('switch')
    const runId = activeRunId
    error.value = null
    lastFailedMessage.value = null
    try {
      const response = await $fetch<{ conversation: AgentConversationSummary }>('/api/agent/conversations', {
        method: 'POST',
        body: { route: route.fullPath }
      })
      if (runId !== activeRunId) return
      currentConversationId.value = response.conversation.id
      messages.value = welcomeMessages()
      conversations.value = [response.conversation, ...conversations.value.filter(conversation => conversation.id !== response.conversation.id)]
    } catch (err: any) {
      if (runId !== activeRunId) return
      error.value = err?.data?.message || err?.message || '無法建立新對話。'
    }
  }

  async function loadConversation(id: string) {
    abortActiveStream('switch')
    const runId = activeRunId
    loadingMessages.value = true
    error.value = null
    lastFailedMessage.value = null
    try {
      const response = await $fetch<{ messages: AgentChatMessage[] }>(`/api/agent/conversations/${id}/messages`)
      if (runId !== activeRunId) return
      currentConversationId.value = id
      messages.value = response.messages.length ? response.messages : welcomeMessages()
    } catch (err: any) {
      if (runId !== activeRunId) return
      if (err?.statusCode === 404) {
        currentConversationId.value = null
      }
      error.value = err?.data?.message || err?.message || '無法讀取對話記錄。'
    } finally {
      if (runId === activeRunId) {
        loadingMessages.value = false
      }
    }
  }

  async function archiveConversation(id: string) {
    abortActiveStream('switch')
    const runId = activeRunId
    error.value = null
    lastFailedMessage.value = null
    try {
      await $fetch(`/api/agent/conversations/${id}/archive`, { method: 'POST' })
      if (runId !== activeRunId) return
      conversations.value = conversations.value.filter(conversation => conversation.id !== id)
      if (currentConversationId.value === id) {
        currentConversationId.value = null
        messages.value = welcomeMessages()
      }
    } catch (err: any) {
      if (runId !== activeRunId) return
      error.value = err?.data?.message || err?.message || '無法封存對話。'
    }
  }

  async function parseHttpError(response: Response): Promise<string> {
    let bodyMessage = ''
    try {
      const data = await response.json()
      bodyMessage = data?.message || data?.statusMessage || data?.data?.message || ''
    } catch {
      // Ignore non-JSON error responses
    }
    if (response.status === 401) return bodyMessage || '登錄已過期，請重新登錄後再試。'
    if (response.status === 429) return bodyMessage || '請求過於頻繁，請稍後再試。'
    if (response.status === 403) return bodyMessage || '你沒有權限執行此操作。'
    return bodyMessage || 'AI 助手暫時無法回應，請稍後再試。'
  }

  async function sendMessage(content: string) {
    const trimmed = content.trim()
    if (!trimmed) return
    abortActiveStream('switch')

    const runId = ++activeRunId
    messages.value = messages.value.filter(message => message.id !== 'agent-welcome')
    messages.value.push({
      id: crypto.randomUUID(),
      role: 'user',
      content: trimmed,
      createdAt: new Date().toISOString()
    })

    const progressMessageId = crypto.randomUUID()
    const assistantMessage: AgentChatMessage = {
      id: progressMessageId,
      role: 'assistant',
      content: '',
      createdAt: new Date().toISOString(),
      progress: [{ label: '已送出請求，正在連接 AI 助手', status: 'running' }]
    }
    messages.value.push(assistantMessage)

    pending.value = true
    error.value = null
    lastFailedMessage.value = null

    try {
      await streamMessage(trimmed, progressMessageId, runId)
      if (runId === activeRunId) {
        await refreshConversations()
      }
    } catch (err: any) {
      if (runId !== activeRunId) return
      const errMsg = err?.data?.message || err?.message || 'AI 助手暫時無法回應。'
      error.value = errMsg
      lastFailedMessage.value = trimmed
      updateMessage(progressMessageId, message => ({
        ...message,
        content: message.content || errMsg,
        progress: [{ label: '處理請求', status: 'failed' }],
        streamingToolCall: message.streamingToolCall ? { ...message.streamingToolCall, status: 'failed' } : undefined
      }))
    } finally {
      if (runId === activeRunId) {
        pending.value = false
      }
    }
  }

  async function retryLastMessage() {
    const retryText = lastFailedMessage.value
    if (!retryText) return
    lastFailedMessage.value = null
    await sendMessage(retryText)
  }

  async function streamMessage(content: string, assistantMessageId: string, runId: number) {
    const controller = new AbortController()
    activeAbortController = controller
    activeAbortReason = null

    let lastEventAt = Date.now()
    const timeout = window.setInterval(() => {
      if (Date.now() - lastEventAt > STREAM_IDLE_TIMEOUT_MS) {
        activeAbortReason = 'timeout'
        controller.abort()
      }
    }, 1000)

    try {
      const response = await fetch('/api/agent/chat.stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: content,
          route: route.fullPath,
          pageContext: buildPageContext(),
          ...(currentConversationId.value ? { conversationId: currentConversationId.value } : {})
        }),
        signal: controller.signal
      })

      if (!response.ok || !response.body) {
        throw new Error(await parseHttpError(response))
      }

      if (runId !== activeRunId) return

      updateMessage(assistantMessageId, message => ({
        ...message,
        progress: [{ label: '已連接 AI 助手，等待模型回應', status: 'running' }]
      }))

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        if (runId !== activeRunId) {
          await reader.cancel().catch(() => undefined)
          return
        }
        lastEventAt = Date.now()
        buffer += decoder.decode(value, { stream: true })
        buffer = buffer.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
        const chunks = buffer.split('\n\n')
        buffer = chunks.pop() || ''
        for (const chunk of chunks) {
          if (chunk.trim()) applyStreamEvent(chunk, assistantMessageId, runId)
        }
      }

      // Flush trailing UTF-8 bytes
      buffer += decoder.decode()
      buffer = buffer.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
      for (const chunk of buffer.split('\n\n')) {
        if (chunk.trim()) applyStreamEvent(chunk, assistantMessageId, runId)
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        if (activeAbortReason === 'user' || activeAbortReason === 'switch' || runId !== activeRunId) {
          return
        }
        throw new Error('AI 助手連線逾時，未收到服務端事件。請重新發送。')
      }
      throw err
    } finally {
      window.clearInterval(timeout)
      if (activeAbortController === controller) {
        activeAbortController = null
        activeAbortReason = null
      }
    }
  }

  function applyStreamEvent(chunk: string, assistantMessageId: string, runId: number) {
    if (runId !== activeRunId) return

    const lines = chunk.split('\n')
    let event = ''
    const dataLines: string[] = []
    for (const line of lines) {
      if (line.startsWith('event:')) {
        event = line.slice(6).replace(/^ /, '').trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).replace(/^ /, ''))
      }
    }
    const dataText = dataLines.join('\n')
    let data: any = {}
    try {
      data = dataText ? JSON.parse(dataText) : {}
    } catch {
      data = {}
    }
    if (data.conversationId) currentConversationId.value = String(data.conversationId)

    if (event === 'STATUS_UPDATE') {
      const label = String(data.label || '')
      if (!label) return
      updateMessage(assistantMessageId, message => ({
        ...message,
        progress: [{ label, status: 'running' }]
      }))
      return
    }
    if (event === 'TEXT_MESSAGE_START') {
      updateMessage(assistantMessageId, message => ({
        ...message,
        progress: (message.progress || []).map(step => ({ ...step, status: 'completed' as const }))
      }))
      return
    }
    if (event === 'TEXT_MESSAGE_CONTENT') {
      updateMessage(assistantMessageId, message => ({
        ...message,
        content: message.content + String(data.content || '')
      }))
      return
    }
    if (event === 'TOOL_CALL_DELTA') {
      updateMessage(assistantMessageId, message => ({
        ...message,
        streamingToolCall: {
          id: data.id || message.streamingToolCall?.id,
          name: String(data.name || message.streamingToolCall?.name || '工具調用'),
          argumentsText: String(data.accumulatedArguments || message.streamingToolCall?.argumentsText || ''),
          status: 'streaming'
        }
      }))
      return
    }
    if (event === 'TOOL_CALL_START') {
      updateMessage(assistantMessageId, message => ({
        ...message,
        streamingToolCall: {
          id: data.id,
          name: String(data.name || message.streamingToolCall?.name || '工具調用'),
          argumentsText: JSON.stringify(data.input || {}, null, 2),
          status: 'running'
        }
      }))
      return
    }
    if (event === 'TOOL_CALL_RESULT') {
      const localAction = data.localAction as AgentLocalActionSummary | undefined
      updateMessage(assistantMessageId, message => {
        const nextToolCalls = data.toolCall ? [...(message.toolCalls || []), data.toolCall] : message.toolCalls
        const nextLocalActions = localAction ? [...(message.localActions || []), localAction] : message.localActions
        return {
          ...message,
          toolCall: data.toolCall || message.toolCall,
          toolCalls: nextToolCalls,
          localAction: localAction || message.localAction,
          localActions: nextLocalActions,
          streamingToolCall: message.streamingToolCall ? { ...message.streamingToolCall, status: 'completed' } : undefined
        }
      })
      if (localAction) {
        void dispatchLocalAction(localAction)
      }
      return
    }
    if (event === 'CONFIRMATION_REQUIRED') {
      const confirmation = data.confirmation as AgentConfirmationSummary | undefined
      if (!confirmation) return
      updateMessage(assistantMessageId, message => ({
        ...message,
        confirmation: { ...confirmation, status: confirmation.status || 'pending' }
      }))
      return
    }
    if (event === 'ERROR') {
      const errMsg = String(data.message || 'AI 助手暫時無法回應。')
      error.value = errMsg
      updateMessage(assistantMessageId, message => ({
        ...message,
        content: message.content || errMsg,
        progress: [{ label: '處理請求', status: 'failed' }],
        streamingToolCall: message.streamingToolCall ? { ...message.streamingToolCall, status: 'failed' } : undefined
      }))
      return
    }
    if (event === 'DONE') {
      updateMessage(assistantMessageId, message => ({
        ...message,
        content: !message.content.trim() && !message.toolCall && !message.confirmation
          ? 'AI 助手已結束回應，但沒有返回可顯示內容。請稍後再試一次。'
          : message.content,
        progress: (message.progress || []).map(step => ({ ...step, status: step.status === 'failed' ? 'failed' : 'completed' })),
        streamingToolCall: message.streamingToolCall?.status === 'running' || message.streamingToolCall?.status === 'streaming'
          ? { ...message.streamingToolCall, status: 'completed' }
          : message.streamingToolCall
      }))
    }
  }

  async function resolveConfirmation(id: string, confirmed: boolean, echo?: string, reason?: string) {
    const userId = user.value?.id
    if (pending.value || !userId) return
    const conversationId = currentConversationId.value
    const runId = ++activeRunId
    const isCurrent = () => runId === activeRunId && user.value?.id === userId
    const controller = new AbortController()
    activeAbortController = controller
    pending.value = true
    error.value = null
    try {
      const response = await $fetch<AgentConfirmationResponse>(`/api/agent/confirmations/${encodeURIComponent(id)}`, {
        method: 'POST',
        signal: controller.signal,
        body: {
          confirmed,
          echo,
          reason,
          route: route.fullPath,
          ...(conversationId ? { conversationId } : {})
        }
      })

      if (!isCurrent() || currentConversationId.value !== conversationId) return
      if (response.conversationId) {
        currentConversationId.value = response.conversationId
      }

      // Update confirmation card terminal status in-place
      messages.value = messages.value.map(msg => {
        if (msg.confirmation?.id !== id) return msg
        return {
          ...msg,
          confirmation: {
            ...msg.confirmation,
            status: response.confirmationStatus
          }
        }
      })

      if (response.messages?.length) {
        messages.value = [...messages.value, ...response.messages]
      }
      await refreshConversations()
    } catch (err: any) {
      if (!isCurrent() || currentConversationId.value !== conversationId) return
      const errorMessage: string = err?.data?.message || err?.message || '確認操作失敗。'
      error.value = errorMessage
      messages.value = [
        ...messages.value,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: errorMessage,
          createdAt: new Date().toISOString()
        }
      ]
    } finally {
      if (isCurrent()) {
        activeAbortController = null
        pending.value = false
      }
    }
  }

  return {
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
    resolveConfirmation,
    dispatchLocalAction,
    resetState
  }
}
