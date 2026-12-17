import type { ColumnFilterRule, WorkspaceSortBy } from '~/types/faanjyut-workspace'

export function workspaceQuery(params: Record<string, unknown> = {}) {
  const value = (k: string) => typeof params[k] === 'string' ? params[k] : ''
  function choice<T extends string>(key: string, choices: T[]): T {
    const v = value(key) as T
    return choices.includes(v) ? v : choices[0]!
  }
  let columnFilters: ColumnFilterRule[] = []
  if (value('columnFilters')) {
    try {
      const parsed = JSON.parse(value('columnFilters'))
      if (Array.isArray(parsed)) columnFilters = parsed.filter(rule =>
        typeof rule?.columnId === 'string' && ['null', 'normal', 'absent', 'cleared'].includes(rule.state)).map(rule => rule.state === 'cleared' ? { ...rule, state: 'null' } : rule)
    } catch {}
  }
  return {
    q: value('q').trim(),
    scope: choice('scope', ['all', 'headword', 'definition', 'phonetic', 'literal', 'key']),
    left: value('left'), right: value('right'),
    compare: choice('compare', ['all', 'both', 'missing', 'absent', 'left', 'right']),
    regex: value('scope') !== 'literal' && value('regex') === 'true',
    columns: value('cellFilter') ? value('columns') : '',
    cellFilter: value('cellFilter') === 'cleared' ? 'null' as const : choice('cellFilter', ['', 'null', 'normal', 'absent']),
    match: choice('match', ['any', 'all']),
    columnFilters,
    columnFilterLogic: choice('columnFilterLogic', ['and', 'or']),
    theme: value('theme'), rowMark: value('rowMark'),
    hasComments: value('hasComments') === 'true',
    source: choice('source', ['', 'platform', 'import']),
    sortBy: choice<WorkspaceSortBy>('sortBy', ['matrixOrder', 'composite', 'headword', 'updatedAt', 'completeness']),
    sortDir: choice('sortDir', ['asc', 'desc']),
  }
}

export function queryParams(query: ReturnType<typeof workspaceQuery>) {
  const params: Record<string, string> = {}
  const defaults = workspaceQuery()
  for (const [key, value] of Object.entries(query)) {
    if (key === 'columnFilters') {
      if (query.columnFilters.length) params[key] = JSON.stringify(value)
    } else if (value !== defaults[key as keyof typeof defaults]) params[key] = String(value)
  }
  return params
}
