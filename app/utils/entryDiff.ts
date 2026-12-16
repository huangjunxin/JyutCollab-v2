export interface EntryDiffChange {
  path: string
  type: 'added' | 'removed' | 'modified'
  oldValue?: any
  newValue?: any
}

export function computeEntryDiff(before: any, after: any, path = ''): EntryDiffChange[] {
  const changes: EntryDiffChange[] = []

  if (before === null || before === undefined) {
    if (after !== null && after !== undefined) {
      changes.push({ path: path || 'root', type: 'added', newValue: after })
    }
    return changes
  }
  if (after === null || after === undefined) {
    changes.push({ path: path || 'root', type: 'removed', oldValue: before })
    return changes
  }

  if (typeof before !== 'object' || typeof after !== 'object') {
    if (before !== after) {
      changes.push({ path: path || 'root', type: 'modified', oldValue: before, newValue: after })
    }
    return changes
  }

  if (Array.isArray(before) && Array.isArray(after)) {
    const maxLen = Math.max(before.length, after.length)
    for (let i = 0; i < maxLen; i++) {
      const itemPath = `${path}[${i}]`
      if (i >= before.length) {
        changes.push({ path: itemPath, type: 'added', newValue: after[i] })
      } else if (i >= after.length) {
        changes.push({ path: itemPath, type: 'removed', oldValue: before[i] })
      } else {
        changes.push(...computeEntryDiff(before[i], after[i], itemPath))
      }
    }
    return changes
  }

  const allKeys = new Set([...Object.keys(before), ...Object.keys(after)])
  for (const key of allKeys) {
    const keyPath = path ? `${path}.${key}` : key
    if (!(key in before)) {
      changes.push({ path: keyPath, type: 'added', newValue: after[key] })
    } else if (!(key in after)) {
      changes.push({ path: keyPath, type: 'removed', oldValue: before[key] })
    } else {
      changes.push(...computeEntryDiff(before[key], after[key], keyPath))
    }
  }

  return changes
}

export function extractDiffFields(changes: EntryDiffChange[]): string[] {
  const fields = new Set<string>()
  for (const change of changes) {
    fields.add(change.path.split(/[.\[]/)[0] || change.path)
  }
  return Array.from(fields)
}

export function formatDiffValue(value: any): string {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'object') return JSON.stringify(value, null, 2)
  return String(value)
}
