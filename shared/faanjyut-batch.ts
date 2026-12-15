export interface BatchCounts {
  filled: number
  edited: number
  absent: number
  cleared: number
  restored: number
}

export function summarizeBatch(changes: {
  columnId: string
  state: string
  previousState: string
  count?: number
}[]) {
  const columns = new Map<string, BatchCounts>()
  for (const { columnId, state, previousState, count = 1 } of changes) {
    const counts = columns.get(columnId) ?? { filled: 0, edited: 0, absent: 0, cleared: 0, restored: 0 }
    const key = state === 'null' ? 'restored' : state === 'absent' || state === 'cleared' ? state
      : previousState === 'null' ? 'filled' : 'edited'
    counts[key] += count
    columns.set(columnId, counts)
  }
  return Array.from(columns, ([columnId, counts]) => ({ columnId, ...counts }))
}
