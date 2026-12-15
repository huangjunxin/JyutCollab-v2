import type { Ref } from 'vue'
import type { CellAddress, CellDraft, CellWrite, SavedCell, WorkspaceColumn, WorkspaceRow } from '~/types/faanjyut-workspace'
import { addressKey, cellValue } from './useFaanjyutDrafts'
import { isLanguageColumn, isThemeColumn, readGridRows } from '~/utils/faanjyutGrid'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'

type Input = CellAddress & { value: string; baseVersion?: number; restoreNull?: boolean }
type Skipped = Input & { reason: string }
type BatchResult = { updated: SavedCell[]; skipped: Skipped[] }
type Prompt = { title: string; lines: string[]; action?: string; resolve: (ok: boolean) => void }

function groupWrites(items: CellWrite[]) {
  const rows = new Map<string, CellWrite[]>()
  for (const item of items) {
    if (!rows.has(item.lexemeId)) rows.set(item.lexemeId, [])
    rows.get(item.lexemeId)!.push(item)
  }
  const chunks: CellWrite[][] = []
  for (const row of rows.values()) {
    if (!chunks.length || chunks.at(-1)!.length + row.length > 200) chunks.push([])
    chunks.at(-1)!.push(...row)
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
  let stopping = false

  function record(changes: SavedCell[]) {
    undoStack.value.push(changes)
    if (undoStack.value.length > 50) undoStack.value.shift()
    redoStack.value = []
  }

  function prompt(title: string, lines: string[], action?: string) {
    return new Promise<boolean>(resolve => {
      batchPrompt.value = { title, lines, action, resolve }
    })
  }

  function answerBatch(accepted: boolean) {
    batchPrompt.value?.resolve(accepted)
    batchPrompt.value = null
  }

  async function send(items: CellWrite[], ackWarnings?: string[]): Promise<BatchResult> {
    const body = { sessionId: options.sessionId.value, items, ackWarnings }
    try {
      const res = await $fetch<{ data: BatchResult }>('/api/faanjyut/batch-edit', { method: 'POST', body })
      return res.data
    } catch (e: any) {
      const warnings = e.data?.data?.warnings
      if (!warnings?.length) throw e
      if (await prompt('請檢查義項引用', warnings, '保留現有引用並儲存')) return send(items, warnings)
      stopping = true
      return { updated: [], skipped: items.map(i => ({ ...i, reason: '未確認引用' })) }
    }
  }

  async function execute(inputs: Input[], outside: string[], history = false) {
    const saved: SavedCell[] = []
    if (batchBusy.value || !inputs.length && !outside.length) return saved
    if (!options.writeEnabled.value || !navigator.onLine || options.error.value) {
      toast.add({ title: options.error.value || '請先連線並確認字表可寫', color: 'warning' })
      return saved
    }
    batchBusy.value = true
    stopping = false
    try {
      if (!await options.finish()) return saved
      await options.awaitPendingSaves()
      const ids = [...new Set(inputs.map(i => i.lexemeId))]
      const cols = [...new Set(inputs.map(i => i.columnId))]
      const rows = await readGridRows(ids, cols, options.rows.value)
      const positions = new Map(options.orderedIds.value.map((id, i) => [id, i + 1]))
      const column = (item: Input) => options.columnIndex.value.get(item.columnId)
      const cell = (item: Input) => rows.get(item.lexemeId)?.cells[item.columnId]
      const label = (item: Input) => [
        positions.has(item.lexemeId) ? '#' + positions.get(item.lexemeId) : '',
        rows.get(item.lexemeId)?.sourceKey || item.lexemeId, column(item)?.label || item.columnId,
      ].join(' ')
      const skipped = [...outside]
      const writes: CellWrite[] = []
      let unchanged = 0
      for (const input of inputs) {
        const { lexemeId, columnId, value, restoreNull } = input
        const col = column(input)
        const original = cell(input)
        const reason = !col?.canEdit ? '只讀' : isThemeColumn(col) ? '請使用詞場編輯器'
          : !isLanguageColumn(col) && value.trim() === '_' ? '不適用「無此詞」'
          : options.drafts.value[addressKey(input)] ? '有本機草稿' : ''
        if (reason) skipped.push(label(input) + ' · ' + reason + ' · ' + value)
        else if (!history && value === cellValue(original)) unchanged++
        else writes.push({ lexemeId, columnId, value, restoreNull, baseVersion: input.baseVersion ?? original?.version ?? 0 })
      }
      const chunks = groupWrites(writes)
      const preview = writes.map(w => label(w) + '　' + (cellValue(cell(w)) || '空白') + ' → ' +
        (w.restoreNull ? '未填' : w.value || '清空'))
      if (writes.length && ((!history && inputs.length > 1) || skipped.length || chunks.length > 1)) {
        const title = '寫入 ' + writes.length + ' 格（' + chunks.length + ' 批） · 相同 ' + unchanged + ' · 略過 ' + skipped.length
        if (!await prompt(title, [...skipped, ...preview], '確認寫入')) return saved
      }
      for (const chunk of chunks) {
        if (stopping) {
          skipped.push(...chunk.map(item => label(item) + ' · 已停止 · ' + item.value))
          continue
        }
        batchProgress.value = '正在儲存第 ' + (chunks.indexOf(chunk) + 1) + '／' + chunks.length + ' 批'
        for (const item of chunk) options.pending.value[addressKey(item)] = true
        try {
          const result = await send(chunk)
          options.patchCells(result.updated)
          saved.push(...result.updated)
          unchanged += chunk.length - result.updated.length - result.skipped.length
          skipped.push(...result.skipped.map(i => label(i) + ' · ' + i.reason + ' · ' + i.value))
        } catch (e) {
          stopping = true
          skipped.push(...chunk.map(i => label(i) + ' · ' + extractFaanJyutError(e) + ' · ' + i.value))
        } finally {
          for (const item of chunk) {
            delete options.pending.value[addressKey(item)]
            options.applyRemote(item)
          }
        }
      }
      batchProgress.value = ''
      const title = '已更新 ' + saved.length + ' 格 · 相同 ' + unchanged + ' · 略過 ' + skipped.length
      if (skipped.length) await prompt(title, skipped)
      else toast.add({ title, color: 'success' })
    } catch (e) {
      toast.add({ title: extractFaanJyutError(e, '未能載入完整選區'), color: 'error' })
    } finally {
      batchProgress.value = ''
      batchBusy.value = false
    }
    return saved
  }

  async function batchEdit(inputs: Input[], outside: string[] = []) {
    const saved = await execute(inputs, outside)
    if (saved.length) record(saved)
    return saved.length > 0
  }

  async function replay(from: SavedCell[][], to: SavedCell[][]) {
    const entry = from.at(-1)
    if (!entry || batchBusy.value || !await options.finish()) return
    if (entry !== from.at(-1)) return
    const saved = await execute(entry.map(c => ({
      lexemeId: c.lexemeId, columnId: c.columnId, value: c.previousValue,
      restoreNull: c.previousState === 'null', baseVersion: c.version,
    })), [], true)
    if (!saved.length) return
    const completed = new Set(saved.map(addressKey))
    const index = from.indexOf(entry)
    const remaining = entry.filter(c => !completed.has(addressKey(c)))
    if (index >= 0) from.splice(index, 1, ...(remaining.length ? [remaining] : []))
    const byKey = new Map(saved.map(c => [addressKey(c), c]))
    for (let i = index - 1; i >= 0 && byKey.size; i--) {
      for (const c of from[i]!) {
        const next = byKey.get(addressKey(c))
        if (!next) continue
        if (c.value === next.value && c.state === next.state) c.version = next.version
        byKey.delete(addressKey(c))
      }
    }
    to.push(saved)
  }

  return {
    record, batchEdit, batchBusy, batchPrompt, batchProgress, answerBatch,
    stopBatch: () => { stopping = true },
    canUndo: computed(() => !batchBusy.value && undoStack.value.length > 0),
    canRedo: computed(() => !batchBusy.value && redoStack.value.length > 0),
    undo: () => replay(undoStack.value, redoStack.value),
    redo: () => replay(redoStack.value, undoStack.value),
    reset: () => {
      undoStack.value = []
      redoStack.value = []
      stopping = true
      answerBatch(false)
    },
  }
}
