export interface BatchCounts {
  filled: number
  edited: number
  absent: number
  cleared: number
}

export function summarizeBatch(changes: {
  columnId: string
  state: string
  previousState: string
  count?: number
}[]) {
  const columns = new Map<string, BatchCounts>()
  for (const { columnId, state, previousState, count = 1 } of changes) {
    const counts = columns.get(columnId) ?? { filled: 0, edited: 0, absent: 0, cleared: 0 }
    const key = state === 'null' || state === 'cleared' ? 'cleared' : state === 'absent' ? 'absent'
      : previousState === 'null' || previousState === 'cleared' ? 'filled' : 'edited'
    counts[key] += count
    columns.set(columnId, counts)
  }
  return Array.from(columns, ([columnId, counts]) => ({ columnId, ...counts }))
}
