import type { Ref } from 'vue'
import type { CellAddress, CellDraft, CellLease, CellWrite, SavedCell, WorkspaceCell, WorkspaceColumn, WorkspaceRow } from '~/types/faanjyut-workspace'
import { faanJyutCellState } from '~shared/faanjyut'
import { summarizeBatch } from '~shared/faanjyut-batch'
import { addressKey, cellValue } from './useFaanjyutDrafts'
import { isLanguageColumn, isThemeColumn, readGridRows } from '~/utils/faanjyutGrid'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'

type Input = CellAddress & {
  keepDraft?: boolean
  value: string
  baseVersion?: number
  written?: string
}
type Skipped = Input & { reason: string }
type BatchResult = { updated: SavedCell[]; skipped: Skipped[] }
type BatchLine = {
  label: string
  target?: CellAddress
  reason?: string
  written?: string
  before?: string
  after?: string
  sourceLine?: string
}
type Report = {
  title: string
  lines: BatchLine[]
  action?: string
  source?: string
  retry?: Skipped[]
  counts?: ReturnType<typeof summarizeBatch>
  rows?: number
  unchanged?: number
  skipped?: number
  batches?: number
  clearCount?: number
  nonEmptyCount?: number
}
type Decision = boolean | 'skipEmpty'
type Prompt = Report & { resolve: (ok: Decision) => void }
type ReviewedPaste = { rows: Map<string, WorkspaceRow>; omitted: BatchLine[]; same: number }

function display(value: string, state?: string) {
  if (state === 'absent' || value === '_') return '無此詞'
  if (state === 'null') return '未填'
  return value || '無記音'
}

function groupWrites(items: CellWrite[]) {
  const rows = new Map<string, CellWrite[]>()
  for (const item of items) {
    if (!rows.has(item.lexemeId)) rows.set(item.lexemeId, [])
    rows.get(item.lexemeId)!.push(item)
  }
  const chunks: CellWrite[][] = []
  for (const row of rows.values()) {
    if (!chunks.length || chunks.at(-1)!.length + row.length > 200) chunks.push([])
    for (const item of row) {
      if (chunks.at(-1)!.length === 200) chunks.push([])
      chunks.at(-1)!.push(item)
    }
  }
  return chunks
}

export function useFaanjyutBatch(options: {
  rows: Ref<WorkspaceRow[]>
  orderedIds: Ref<string[]>
  columnIndex: Ref<Map<string, WorkspaceColumn>>
  drafts: Ref<Record<string, CellDraft>>
  pending: Ref<Record<string, boolean>>
  sessionId: Ref<string>
  writeEnabled: Ref<boolean>
  locks: Ref<Record<string, CellLease>>
  error: Ref<string>
  finish: () => Promise<boolean>
  awaitPendingSaves: () => Promise<void>
  applyRemote: (address: CellAddress) => void
  patchCells: (updates: SavedCell[]) => void
}) {
  const toast = useToast()
  const undoStack = ref<SavedCell[][]>([])
  const redoStack = ref<SavedCell[][]>([])
  const batchPrompt = shallowRef<Prompt | null>(null)
  const batchBusy = ref(false)
  const batchProgress = ref('')
  const lastBatch = shallowRef<Report | null>(null)
  let stopping = false

  function record(changes: SavedCell[]) {
    undoStack.value.push(changes)
    if (undoStack.value.length > 50) undoStack.value.shift()
    redoStack.value = []
  }

  function prompt(report: Report) {
    return new Promise<Decision>(resolve => {
      batchPrompt.value = { ...report, resolve }
    })
  }

  function showLastBatch() {
    if (lastBatch.value && !batchPrompt.value && !batchBusy.value) void prompt(lastBatch.value)
  }

  function answerBatch(accepted: Decision) {
    batchPrompt.value?.resolve(accepted)
    batchPrompt.value = null
  }

  async function send(items: CellWrite[], operationId: string, ackWarnings?: string[]): Promise<BatchResult> {
    const body = { sessionId: options.sessionId.value, items, ackWarnings, operationId }
    try {
      const res = await $fetch<{ data: BatchResult }>('/api/faanjyut/batch-edit', { method: 'POST', body })
      return res.data
    } catch (e: any) {
      const { warnings, issues } = e.data?.data ?? {}
      if (!warnings?.length) throw e
      if (await prompt({
        title: '請檢查義項引用',
        lines: warnings.map((label: string, i: number) => ({ label, target: issues?.[i] })),
        action: '保留現有引用並保存',
      })) return send(items, operationId, warnings)
      stopping = true
      return { updated: [], skipped: items.map(i => ({ ...i, reason: '未確認引用' })) }
    }
  }

  function batchBlocker(input: Input, original?: WorkspaceCell) {
    const col = options.columnIndex.value.get(input.columnId)
    const lock = options.locks.value[addressKey(input)]
    if (!col?.canEdit) return '只讀'
    if (isThemeColumn(col)) return '請使用詞場編輯器'
    if (!isLanguageColumn(col) && input.value.trim() === '_') return '不適用「無此詞」'
    if (input.value.length > (isLanguageColumn(col) ? 500 : 5000)) return '文字過長'
    if (!input.keepDraft && options.drafts.value[addressKey(input)]) return '有本地草稿'
    if (lock && lock.sessionId !== options.sessionId.value) return '被占用'
    if (input.baseVersion !== undefined && input.baseVersion !== (original?.version ?? 0)) return '此格已有後續修改'
    return ''
  }

  async function execute(inputs: Input[], outside: string[], history: '撤銷' | '重做' | null, source?: string, reviewed?: ReviewedPaste) {
    const saved: SavedCell[] = []
    const operationId = crypto.randomUUID()
    if (batchBusy.value || !inputs.length && !outside.length) return saved
    if (!options.writeEnabled.value || !navigator.onLine || options.error.value) {
      toast.add({ title: options.error.value || '請先連接並確認字表可寫', color: 'warning' })
      return saved
    }
    batchBusy.value = true
    stopping = false
    try {
      if (!await options.finish()) return saved
      await options.awaitPendingSaves()
      const ids = [...new Set(inputs.map(i => i.lexemeId))]
      const cols = [...new Set(inputs.map(i => i.columnId))]
      const rows = reviewed?.rows ?? await readGridRows(ids, cols, history ? [] : options.rows.value)
      const positions = new Map(options.orderedIds.value.map((id, i) => [id, i + 1]))
      const cell = (item: CellAddress) => rows.get(item.lexemeId)?.cells[item.columnId]
      const label = (item: CellAddress) => [
        positions.has(item.lexemeId) ? '#' + positions.get(item.lexemeId) : '',
        rows.get(item.lexemeId)?.sourceKey || item.lexemeId, options.columnIndex.value.get(item.columnId)?.label || item.columnId,
      ].filter(Boolean).join(' ')
      const skipped: Skipped[] = []
      const writes: CellWrite[] = []
      const originals = new Map(inputs.map(item => [addressKey(item), item]))
      let unchanged = reviewed?.same ?? 0
      for (const input of inputs) {
        const { lexemeId, columnId } = input
        const value = input.value.trim() ? input.value : ''
        const original = cell(input)
        const reason = batchBlocker(input, original)
        const baseVersion = input.baseVersion ?? original?.version ?? 0
        if (reason) skipped.push({ ...input, baseVersion, reason })
        else if (!history && value === cellValue(original)) unchanged++
        else writes.push({ lexemeId, columnId, value, baseVersion })
      }
      const rejected = (): BatchLine[] => [
        ...skipped.map(i => ({
          label: label(i), target: i, reason: i.reason,
          written: originals.get(addressKey(i))?.written,
          before: display(cellValue(cell(i)), cell(i)?.state ?? 'null'),
          after: display(i.value, faanJyutCellState(i.value)),
        })),
        ...outside.map(label => ({ label, reason: '超出範圍' })),
        ...(reviewed?.omitted ?? []),
      ]
      let chunks = groupWrites(writes)
      let skippedBlanks: BatchLine[] = []
      const clearCount = writes.filter(item => !item.value).length
      const issues = skipped.length + outside.length
      if (!reviewed && writes.length && ((!history && (inputs.length > 1 || clearCount || inputs.some(i => i.keepDraft))) || issues || chunks.length > 1)) {
        const lineItems = writes.map(item => ({
          label: label(item), target: item,
          before: display(cellValue(cell(item)), cell(item)?.state ?? 'null'),
          after: display(item.value, faanJyutCellState(item.value)),
        }))
        const title = history ? '可' + history + ' ' + writes.length + ' 格' + (issues ? '，需比較 ' + issues + ' 格' : '') : '即將寫入 ' + writes.length + ' 格'
        const decision = await prompt({
          clearCount, nonEmptyCount: source !== undefined && clearCount ? writes.length - clearCount : 0,
          title, lines: [...rejected(), ...lineItems], action: history ? '確認' + history : '確認寫入',
          source, batches: chunks.length, unchanged, skipped: issues,
          rows: new Set(writes.map(item => item.lexemeId)).size,
          counts: summarizeBatch(writes.map(item => ({
            columnId: item.columnId, previousState: cell(item)?.state ?? 'null',
            state: faanJyutCellState(item.value),
          }))),
        })
        if (!decision) return saved
        if (decision === 'skipEmpty') {
          skippedBlanks = writes.filter(item => !item.value).map(item => ({
            label: label(item), target: item, reason: '空白跳過',
          }))
          chunks = groupWrites(writes.filter(item => item.value))
        }
      }
      for (const chunk of chunks) {
        if (stopping) {
          skipped.push(...chunk.map(item => ({ ...item, reason: '已停止' })))
          continue
        }
        batchProgress.value = '正在保存第 ' + (chunks.indexOf(chunk) + 1) + '／' + chunks.length + ' 批'
        for (const item of chunk) options.pending.value[addressKey(item)] = true
        try {
          const result = await send(chunk, operationId)
          options.patchCells(result.updated)
          saved.push(...result.updated)
          unchanged += chunk.length - result.updated.length - result.skipped.length
          skipped.push(...result.skipped)
        } catch (e) {
          stopping = true
          skipped.push(...chunk.map(i => ({ ...i, reason: extractFaanJyutError(e) })))
        } finally {
          for (const item of chunk) {
            delete options.pending.value[addressKey(item)]
            options.applyRemote(item)
          }
        }
      }
      batchProgress.value = ''
      const failed = skipped.length + outside.length
      const title = saved.length ? (history ? '已' + history : '已寫入') + ' ' + saved.length + ' 格'
        : failed ? '沒有寫入任何格' : '內容未變'
      const report: Report = {
        title, source, unchanged, skipped: failed + skippedBlanks.length + (reviewed?.omitted.length ?? 0),
        retry: history ? undefined : skipped,
        rows: new Set(saved.map(item => item.lexemeId)).size,
        counts: summarizeBatch(saved),
        lines: [...rejected(), ...skippedBlanks, ...saved.map(item => ({
          label: label(item), target: item, before: display(item.previousValue, item.previousState),
          after: display(item.value, item.state),
        }))],
      }
      lastBatch.value = report
      if (failed) await prompt(report)
      else toast.add({ title, color: 'success' })
    } catch (e) {
      toast.add({ title: extractFaanJyutError(e, '未能加載待修改的資料'), color: 'error' })
    } finally {
      batchProgress.value = ''
      batchBusy.value = false
    }
    return saved
  }

  async function batchEdit(inputs: Input[], outside: string[] = [], source?: string, reviewed?: ReviewedPaste) {
    const saved = await execute(inputs, outside, null, source, reviewed)
    if (saved.length) record(saved)
    return saved.length > 0
  }

  const retryReasons = computed(() => [...new Set(batchPrompt.value?.retry?.map(i => i.reason))]
    .filter(reason => !['只讀', '請使用詞場編輯器', '不適用「無此詞」', '文字過長', '此格已有後續修改'].includes(reason)))

  async function retrySkipped(reason: string) {
    const retry = batchPrompt.value?.retry?.filter(i => i.reason === reason)
    if (!retry) return
    answerBatch(false)
    await nextTick()
    await batchEdit(retry.map(item => ({ ...item, keepDraft: reason === '有本地草稿' })))
  }

  async function replay(from: SavedCell[][], to: SavedCell[][]) {
    if (batchBusy.value || !await options.finish()) return
    await options.awaitPendingSaves()
    const entry = from.at(-1)
    if (!entry || batchBusy.value) return
    const saved = await execute(entry.map(c => ({
      lexemeId: c.lexemeId, columnId: c.columnId, value: c.previousValue,
      written: display(c.value, c.state), baseVersion: c.version,
    })), [], from === undoStack.value ? '撤銷' : '重做')
    if (!saved.length) return
    const completed = new Set(saved.map(addressKey))
    const index = from.indexOf(entry)
    const remaining = entry.filter(c => !completed.has(addressKey(c)))
    if (index >= 0) from.splice(index, 1, ...(remaining.length ? [remaining] : []))
    const prior = new Map(entry.map(c => [addressKey(c), c.previousVersion ?? c.version - 1]))
    const byKey = new Map(saved.map(c => [addressKey(c), c]))
    for (let i = index - 1; i >= 0 && byKey.size; i--) {
      for (const c of from[i]!) {
        const next = byKey.get(addressKey(c))
        if (!next) continue
        if (c.version === prior.get(addressKey(c)) && c.value === next.value && c.state === next.state) {
          c.previousVersion ??= c.version - 1
          c.version = next.version
        }
        byKey.delete(addressKey(c))
      }
    }
    to.push(saved)
  }

  return {
    record, batchEdit, batchBlocker, lastBatch, showLastBatch, retryReasons, retrySkipped, batchBusy, batchPrompt, batchProgress, answerBatch,
    stopBatch: () => { stopping = true },
    canUndo: computed(() => !batchBusy.value && undoStack.value.length > 0),
    canRedo: computed(() => !batchBusy.value && redoStack.value.length > 0),
    undo: () => replay(undoStack.value, redoStack.value),
    redo: () => replay(redoStack.value, undoStack.value),
    reset: () => {
      lastBatch.value = null
      undoStack.value = []
      redoStack.value = []
      stopping = true
      answerBatch(false)
    },
  }
}
