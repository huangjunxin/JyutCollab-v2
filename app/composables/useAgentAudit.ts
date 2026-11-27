import type { AgentAuditEventItem } from '../types/agent'

export function useAgentAudit() {
  const events = useState<AgentAuditEventItem[]>('agent-audit-events', () => [])
  const loading = useState('agent-audit-loading', () => false)
  const error = useState<string | null>('agent-audit-error', () => null)
  const filterConversationId = useState<string | null>('agent-audit-filter-conversation', () => null)
  const scope = useState<'current' | 'all'>('agent-audit-scope', () => 'current')

  async function fetchEvents(conversationId?: string | null) {
    loading.value = true
    error.value = null
    try {
      const params: Record<string, string> = { limit: '50' }
      const cid = conversationId === undefined ? filterConversationId.value : conversationId
      if (cid) params.conversationId = cid
      const query = new URLSearchParams(params).toString()
      const response = await $fetch<{ events: AgentAuditEventItem[] }>(`/api/agent/audit-events?${query}`)
      events.value = response.events
    } catch (err: any) {
      error.value = err?.data?.message || err?.message || '無法載入審計記錄。'
    } finally {
      loading.value = false
    }
  }

  function setConversationFilter(id: string | null) {
    filterConversationId.value = id
  }

  function setScope(nextScope: 'current' | 'all') {
    scope.value = nextScope
  }

  function reset() {
    events.value = []
    loading.value = false
    error.value = null
    filterConversationId.value = null
    scope.value = 'current'
  }

  return { events, loading, error, filterConversationId, scope, fetchEvents, setConversationFilter, setScope, reset }
}
