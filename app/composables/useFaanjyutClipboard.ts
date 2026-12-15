import type { CellAddress } from '~/types/faanjyut-workspace'
import type { useFaanjyutWorkspace } from './useFaanjyutWorkspace'
import { copyGridText, readGridRows } from '~/utils/faanjyutGrid'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'

export function useFaanjyutClipboard(
  workspace: ReturnType<typeof useFaanjyutWorkspace>,
  beginCell: (address: CellAddress, replacement: string) => Promise<void>,
) {
  const { rows, visibleColumns, orderedIds, selectionRange, loadingWindow, loading,
    batchEdit, getSelectedRangeCells, setSelectionRange } = workspace
  const toast = useToast()
  const copying = ref(false)

  const pasteChoice = shallowRef<{ start: CellAddress; matrix: string[][]; text: string } | null>(null)

  function choosePaste(single: boolean) {
    const choice = pasteChoice.value
    if (!choice) return
    pasteChoice.value = null
    if (single) void beginCell(choice.start, choice.text)
    else void applyMatrix(choice.start, choice.matrix, choice.text)
  }

  function pasteMatrix(start: CellAddress, matrix: string[][], text: string) {
    if (!selectionRange.value && matrix.length > 1 && !text.includes('\t') && !text.startsWith('"')) {
      pasteChoice.value = { start, matrix, text }
    } else void applyMatrix(start, matrix, text)
  }

  async function applyMatrix(start: CellAddress, matrix: string[][], text: string) {
    const cols = visibleColumns.value
    const ids = orderedIds.value
    const cells = getSelectedRangeCells()
    if (matrix.length === 1 && matrix[0]?.length === 1) {
      await batchEdit(cells.map(addr => ({ ...addr, value: matrix[0]![0]! })), [], text)
      return
    }
    const first = cells[0] ?? start
    const top = ids.indexOf(first.lexemeId)
    const left = cols.findIndex(c => c.id === first.columnId)
    if (top < 0 || left < 0) return
    const items: Array<CellAddress & { value: string }> = []
    const skipped: string[] = []
    matrix.forEach((line, r) => line.forEach((value, c) => {
      const lexemeId = ids[top + r]
      const columnId = cols[left + c]?.id
      if (!lexemeId || !columnId) skipped.push('來源 ' + (r + 1) + ' 行 ' + (c + 1) + ' 列 · 超出範圍 · ' + value)
      else items.push({ lexemeId, columnId, value })
    }))
    const last = items.at(-1)
    const width = Math.max(...matrix.map(line => line.length))
    const right = cols[Math.min(cols.length - 1, left + width - 1)]
    const previous = selectionRange.value
    if (last && right) setSelectionRange({ anchor: first, focus: { lexemeId: last.lexemeId, columnId: right.id } })
    const preview = selectionRange.value
    const saved = await batchEdit(items, skipped, text)
    if (!saved && selectionRange.value === preview) setSelectionRange(previous)
  }

  async function copyText(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      toast.add({ title: '已複製', color: 'success' })
    } catch {
      toast.add({ title: '瀏覽器拒絕剪貼簿寫入', color: 'warning' })
    }
  }

  async function readSelection(address?: CellAddress) {
    if (copying.value || loading.value) return
    const cells = address && !selectionRange.value ? [address] : getSelectedRangeCells()
    if (!cells.length) return
    const ids = [...new Set(cells.map(c => c.lexemeId))]
    const cols = [...new Set(cells.map(c => c.columnId))]
    copying.value = true
    try {
      const snapshot = await readGridRows(ids, cols, loadingWindow.value ? [] : rows.value)
      const counts = { normal: 0, null: 0, absent: 0, cleared: 0 }
      for (const cell of cells) {
        const state = snapshot.get(cell.lexemeId)?.cells[cell.columnId]?.state
        counts[state === 'normal' || state === 'absent' || state === 'cleared' ? state : 'null']++
      }
      if (address) {
        await copyText(copyGridText(snapshot, cells))
        if (counts.cleared) toast.add({ title: '純文字會將「已清空」與「未填」一併複製為空白' })
      } else {
        toast.add({ title: '選區共 ' + cells.length + ' 格', description: '有值 ' + counts.normal + ' · 未填 ' + counts.null + ' · 無此詞 ' + counts.absent + ' · 已清空 ' + counts.cleared })
      }
    } catch (e) {
      toast.add({ title: extractFaanJyutError(e, '未能讀取完整選區'), color: 'error' })
    } finally {
      copying.value = false
    }
  }

  return { copying, copyText, copyCell: readSelection, inspectRange: () => readSelection(), pasteChoice, choosePaste, pasteMatrix }
}
