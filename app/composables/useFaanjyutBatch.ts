import type { Ref } from 'vue'
import type { CellAddress, CellDraft, CellLease, CellWrite, SavedCell, WorkspaceColumn, WorkspaceRow } from '~/types/faanjyut-workspace'
import { addressKey, cellValue } from './useFaanjyutDrafts'
import { isLanguageColumn, isThemeColumn, readGridRows } from '~/utils/faanjyutGrid'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'

type Input = CellAddress & { keepDraft?: boolean; value: string; baseVersion?: number; restoreNull?: boolean }
type Skipped = Input & { reason: string }
type BatchResult = { updated: SavedCell[]; skipped: Skipped[] }
type PromptDetails = { source?: string; targets?: CellAddress[]; retry?: Skipped[] }
type Prompt = PromptDetails & { title: string; lines: string[]; action?: string; resolve: (ok: boolean) => void }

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
  let stopping = false

  function record(changes: SavedCell[]) {
    undoStack.value.push(changes)
    if (undoStack.value.length > 50) undoStack.value.shift()
    redoStack.value = []
  }

  function prompt(title: string, lines: string[], action?: string, details: PromptDetails = {}) {
    return new Promise<boolean>(resolve => {
      batchPrompt.value = { title, lines, action, resolve, ...details }
    })
  }

  function answerBatch(accepted: boolean) {
    batchPrompt.value?.resolve(accepted)
    batchPrompt.value = null
  }

  async function send(items: CellWrite[], operationId: string, ackWarnings?: string[]): Promise<BatchResult> {
    const body = { sessionId: options.sessionId.value, items, ackWarnings, operationId }
    try {
      const res = await $fetch<{ data: BatchResult }>('/api/faanjyut/batch-edit', { method: 'POST', body })
      return res.data
    } catch (e: any) {
      const warnings = e.data?.data?.warnings
      if (!warnings?.length) throw e
      if (await prompt('請檢查義項引用', warnings, '保留現有引用並儲存', { targets: e.data.data.issues })) return send(items, operationId, warnings)
      stopping = true
      return { updated: [], skipped: items.map(i => ({ ...i, reason: '未確認引用' })) }
    }
  }

  async function execute(inputs: Input[], outside: string[], history = false, source?: string) {
    const saved: SavedCell[] = []
    const operationId = crypto.randomUUID()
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
      const skipped: Skipped[] = []
      const lines = () => [...skipped.map(i => label(i) + ' · ' + i.reason + ' · ' + i.value), ...outside]
      const summary = () => {
        const counts = new Map<string, number>()
        if (outside.length) counts.set('越界', outside.length)
        for (const { reason } of skipped) counts.set(reason, (counts.get(reason) ?? 0) + 1)
        return [...counts].map(([reason, count]) => reason + ' ' + count).join(' · ')
      }
      const writes: CellWrite[] = []
      let unchanged = 0
      for (const input of inputs) {
        const { lexemeId, columnId, value, restoreNull } = input
        const col = column(input)
        const original = cell(input)
        const lock = options.locks.value[addressKey(input)]
        const reason = !col?.canEdit ? '只讀' : isThemeColumn(col) ? '請使用詞場編輯器'
          : !isLanguageColumn(col) && value.trim() === '_' ? '不適用「無此詞」'
          : !input.keepDraft && options.drafts.value[addressKey(input)] ? '有本機草稿'
          : lock && lock.sessionId !== options.sessionId.value ? '被佔用'
          : input.baseVersion !== undefined && input.baseVersion !== (original?.version ?? 0) ? '此格已有後續修改' : ''
        if (reason) skipped.push({ ...input, baseVersion: input.baseVersion ?? original?.version ?? 0, reason })
        else if (!history && value === cellValue(original)) unchanged++
        else writes.push({ lexemeId, columnId, value, restoreNull, baseVersion: input.baseVersion ?? original?.version ?? 0 })
      }
      const chunks = groupWrites(writes)
      const preview = writes.map(w => label(w) + '　' + (cellValue(cell(w)) || '空白') + ' → ' +
        (w.restoreNull ? '未填' : w.value || '清空'))
      if (writes.length && ((!history && (inputs.length > 1 || inputs.some(i => i.keepDraft))) || skipped.length || outside.length || chunks.length > 1)) {
        const existing = writes.filter(w => cellValue(cell(w))).length
        const title = '共 ' + (inputs.length + outside.length) + ' 格 · 寫入 ' + writes.length + ' 格（' + chunks.length + ' 批） · 已有值 ' + existing + ' · 相同 ' + unchanged + (summary() ? ' · ' + summary() : '')
        if (!await prompt(title, [...lines(), ...preview], '確認寫入', { targets: skipped, source })) return saved
      }
      for (const chunk of chunks) {
        if (stopping) {
          skipped.push(...chunk.map(item => ({ ...item, reason: '已停止' })))
          continue
        }
        batchProgress.value = '正在儲存第 ' + (chunks.indexOf(chunk) + 1) + '／' + chunks.length + ' 批'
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
      const title = '已更新 ' + saved.length + ' 格 · 相同 ' + unchanged + ' · 略過 ' + (skipped.length + outside.length)
      if (skipped.length || outside.length) {
        await prompt(title + ' · ' + summary(), lines(), undefined, { targets: skipped, source, retry: history ? undefined : skipped })
      } else toast.add({ title: inputs.length === 1 ? (unchanged ? '內容未變' : '已儲存此格') : title, color: 'success' })
    } catch (e) {
      toast.add({ title: extractFaanJyutError(e, '未能載入完整選區'), color: 'error' })
    } finally {
      batchProgress.value = ''
      batchBusy.value = false
    }
    return saved
  }

  async function batchEdit(inputs: Input[], outside: string[] = [], source?: string) {
    const saved = await execute(inputs, outside, false, source)
    if (saved.length) record(saved)
    return saved.length > 0
  }

  const retryReasons = computed(() => [...new Set(batchPrompt.value?.retry?.map(i => i.reason))]
    .filter(reason => !['只讀', '請使用詞場編輯器', '不適用「無此詞」', '此格已有後續修改'].includes(reason)))

  async function retrySkipped(reason: string) {
    const retry = batchPrompt.value?.retry?.filter(i => i.reason === reason)
    if (!retry) return
    answerBatch(false)
    await nextTick()
    await batchEdit(retry.map(item => ({ ...item, keepDraft: reason === '有本機草稿' })))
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
    record, batchEdit, retryReasons, retrySkipped, batchBusy, batchPrompt, batchProgress, answerBatch,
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
