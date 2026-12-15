export interface DiffSegment {
  type: 'equal' | 'remove' | 'add'
  text: string
}

export function diffStrings(beforeText: string, afterText: string): DiffSegment[] {
  if (beforeText === afterText) {
    return beforeText ? [{ type: 'equal', text: beforeText }] : []
  }
  const a = Array.from(beforeText)
  const b = Array.from(afterText)
  if (a.length * b.length > 40000) {
    let head = 0
    let tail = 0
    const length = Math.min(a.length, b.length)
    while (head < length && a[head] === b[head]) head++
    while (head + tail < length && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
    const result: DiffSegment[] = []
    if (head) result.push({ type: 'equal', text: a.slice(0, head).join('') })
    if (head || tail) {
      result.push(...diffStrings(a.slice(head, a.length - tail).join(''), b.slice(head, b.length - tail).join('')))
    } else {
      result.push({ type: 'remove', text: beforeText }, { type: 'add', text: afterText })
    }
    if (tail) result.push({ type: 'equal', text: a.slice(-tail).join('') })
    return result
  }

  const m = a.length
  const n = b.length
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === b[j]
        ? dp[i + 1]![j + 1]! + 1
        : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
    }
  }

  const raw: DiffSegment[] = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ type: 'equal', text: a[i]! })
      i++
      j++
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      raw.push({ type: 'remove', text: a[i]! })
      i++
    } else {
      raw.push({ type: 'add', text: b[j]! })
      j++
    }
  }
  while (i < m) raw.push({ type: 'remove', text: a[i++]! })
  while (j < n) raw.push({ type: 'add', text: b[j++]! })

  const merged: DiffSegment[] = []
  for (const seg of raw) {
    const prev = merged[merged.length - 1]
    if (prev && prev.type === seg.type) prev.text += seg.text
    else merged.push({ ...seg })
  }
  return merged
}
