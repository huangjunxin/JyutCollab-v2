import type { AgentLocalActionSummary } from '../types/agent'

const DEFAULT_ACTION_TTL_MS = 30_000

export function useAgentActions() {
  const pending = useState<AgentLocalActionSummary[]>('agent-pending-actions', () => [])

  function pruneExpired() {
    const now = Date.now()
    const valid = pending.value.filter(action => !action.expiresAt || action.expiresAt > now)
    if (valid.length !== pending.value.length) {
      pending.value = valid
    }
  }

  function enqueue(action: AgentLocalActionSummary) {
    pruneExpired()
    const stamped: AgentLocalActionSummary = {
      ...action,
      expiresAt: action.expiresAt ?? (Date.now() + DEFAULT_ACTION_TTL_MS)
    }
    pending.value = [...pending.value, stamped]
  }

  function dequeue(routePath?: string): AgentLocalActionSummary | undefined {
    pruneExpired()
    if (!pending.value.length) return undefined

    if (!routePath) {
      const first = pending.value[0]
      pending.value = pending.value.slice(1)
      return first
    }

    const index = pending.value.findIndex(action => !action.targetRoute || routePath.startsWith(action.targetRoute))
    if (index === -1) return undefined
    const matched = pending.value[index]
    pending.value = [...pending.value.slice(0, index), ...pending.value.slice(index + 1)]
    return matched
  }

  function clear() {
    pending.value = []
  }

  return { pending, enqueue, dequeue, clear }
}
