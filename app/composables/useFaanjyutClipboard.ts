import type { CellAddress } from '~/types/faanjyut-workspace'
import type { useFaanjyutWorkspace } from './useFaanjyutWorkspace'
import { copyGridText, readGridRows, isLanguageColumn, type CopyFormat } from '~/utils/faanjyutGrid'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'

export function useFaanjyutClipboard(
  workspace: ReturnType<typeof useFaanjyutWorkspace>,
  beginCell: (address: CellAddress, replacement: string) => Promise<void>,
) {
  const { rows, visibleColumns, orderedIds, loadingWindow, loading, batchEdit } = workspace
  const toast = useToast()
  const copying = ref(false)
  const keyColumnId = ref('')
  const keyColumn = computed({
    get: () => workspace.columns.value.find(c => c.id === keyColumnId.value) ?? null,
    set: value => { keyColumnId.value = value?.id ?? '' },
  })

  async function openKeyPaste(columnId: string) {
    const col = workspace.columns.value.find(c => c.id === columnId)
    if (!col?.canEdit || !isLanguageColumn(col) || !workspace.canWrite.value || workspace.batchBusy.value) {
      toast.add({ title: '請選擇可寫入的方音列', color: 'warning' })
      return
    }
    if (!await workspace.finish()) return
    await workspace.awaitPendingSaves()
    keyColumnId.value = columnId
  }

  const pasteChoice = shallowRef<{ start: CellAddress; matrix: string[][]; text: string } | null>(null)

  function choosePaste(single: boolean) {
    const choice = pasteChoice.value
    if (!choice) return
    pasteChoice.value = null
    if (single) void beginCell(choice.start, choice.text)
    else void applyMatrix(choice.start, choice.matrix, choice.text)
  }

  function pasteMatrix(start: CellAddress, matrix: string[][], text: string) {
    if (matrix.length > 1 && !text.includes('\t') && !text.startsWith('"')) {
      pasteChoice.value = { start, matrix, text }
    } else void applyMatrix(start, matrix, text)
  }

  async function applyMatrix(start: CellAddress, matrix: string[][], text: string) {
    const cols = visibleColumns.value
    const ids = orderedIds.value
    const top = ids.indexOf(start.lexemeId)
    const left = cols.findIndex(c => c.id === start.columnId)
    if (top < 0 || left < 0) return
    const items: Array<CellAddress & { value: string }> = []
    const skipped: string[] = []
    matrix.forEach((line, r) => line.forEach((value, c) => {
      const lexemeId = ids[top + r]
      const columnId = cols[left + c]?.id
      if (!lexemeId || !columnId) skipped.push('來源 ' + (r + 1) + ' 行 ' + (c + 1) + ' 列超出範圍，原文「' + value + '」')
      else items.push({ lexemeId, columnId, value })
    }))
    await batchEdit(items, skipped, text)
  }

  async function copyText(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      toast.add({ title: '已複製', color: 'success' })
    } catch {
      toast.add({ title: '瀏覽器拒絕剪貼簿寫入', color: 'warning' })
    }
  }

  async function copyCells(cells: CellAddress[], format: CopyFormat) {
    if (copying.value || loading.value || !cells.length) return
    copying.value = true
    try {
      const columnId = cells[0]!.columnId
      const snapshot = await readGridRows(cells.map(c => c.lexemeId), [columnId], loadingWindow.value || format === 'keyed' ? [] : rows.value)
      const definition = workspace.columns.value.find(c => c.sourceColumnLetter === 'CZ')
      await copyText(copyGridText(snapshot, cells, format, definition?.id, workspace.preferences.value.display.brief))
      if (format === 'raw' && snapshot.get(cells[0]!.lexemeId)?.cells[columnId]?.state === 'cleared') {
        toast.add({ title: '已清空的儲存格會複製為空白' })
      }
    } catch (e) {
      toast.add({ title: extractFaanJyutError(e, '未能讀取資料'), color: 'error' })
    } finally {
      copying.value = false
    }
  }

  return {
    copying, copyText, copyCell: (address: CellAddress, format: CopyFormat = 'raw') => copyCells([address], format),
    pasteChoice, choosePaste, pasteMatrix, keyColumn, openKeyPaste,
    copyColumn: (columnId: string) => copyCells(orderedIds.value.map(lexemeId => ({ lexemeId, columnId })), 'keyed'),
  }
}
