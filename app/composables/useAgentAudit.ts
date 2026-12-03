import type { AgentAuditEventItem } from '../types/agent'

let auditRequest = 0

export function useAgentAudit() {
  const events = useState<AgentAuditEventItem[]>('agent-audit-events', () => [])
  const loading = useState('agent-audit-loading', () => false)
  const error = useState<string | null>('agent-audit-error', () => null)
  const filterConversationId = useState<string | null>('agent-audit-filter-conversation', () => null)
  const scope = useState<'current' | 'all'>('agent-audit-scope', () => 'current')

  async function fetchEvents(conversationId?: string | null) {
    const request = ++auditRequest
    loading.value = true
    error.value = null
    const cid = conversationId === undefined ? filterConversationId.value : conversationId
    if (scope.value === 'current' && !cid) {
      events.value = []
      loading.value = false
      return
    }
    try {
      const params: Record<string, string> = { limit: '50' }
      if (cid) params.conversationId = cid
      const query = new URLSearchParams(params).toString()
      const response = await $fetch<{ events: AgentAuditEventItem[] }>(`/api/agent/audit-events?${query}`)
      if (request === auditRequest) events.value = response.events
    } catch (err: any) {
      if (request === auditRequest) error.value = err?.data?.message || err?.message || '無法載入審計記錄。'
    } finally {
      if (request === auditRequest) loading.value = false
    }
  }

  function setConversationFilter(id: string | null) {
    filterConversationId.value = id
  }

  function setScope(nextScope: 'current' | 'all') {
    scope.value = nextScope
  }

  function reset() {
    auditRequest += 1
    events.value = []
    loading.value = false
    error.value = null
    filterConversationId.value = null
    scope.value = 'current'
  }

  return { events, loading, error, filterConversationId, scope, fetchEvents, setConversationFilter, setScope, reset }
}
