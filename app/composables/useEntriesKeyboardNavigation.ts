import type { ComputedRef, Ref } from 'vue'
import type { Entry } from '~/types'
import type { EditableColumnDef } from '~/composables/useEntriesTableColumns'
import { isImeComposing } from '~/utils/entriesHelpers'
import { getEntryIdString, getEntryKey } from '~/utils/entryKey'
import { isFaanJyutEntry } from '~shared/faanjyut'

type TableRow = { type: 'group' } | { type: 'entry'; entry: Entry }

interface KeyboardNavigationOptions {
  tableRows: ComputedRef<TableRow[]>
  editableColumns: ComputedRef<EditableColumnDef[]>
  focusedCell: Ref<{ rowIndex: number; colIndex: number } | null>
  editingCell: Ref<{ entryId: string; field: string } | null>
  editValue: Ref<any>
  tableWrapperRef: ComputedRef<HTMLElement | null>
  aiSuggestion: Ref<string | null>
  jyutdictSuggested: Ref<Map<string, string>>
  themeAISuggestions: Ref<Map<string, any>>
  registerAISuggestions: Ref<Map<string, any>>
  themeColIndex: ComputedRef<number>
  registerColIndex: ComputedRef<number>
  saveCellEdit: (options?: { focusWrapper?: boolean }) => void
  cancelCellEdit: () => void
  acceptAISuggestion: () => void
  getJyutdictVisible: (id: string) => boolean
  acceptJyutdict: (entry: Entry, suggestion: string) => void
  acceptThemeAI: (entry: Entry) => void
  acceptRegisterAI: (entry: Entry) => void
  dismissTopHintForEntry: (entry: Entry, colIndex?: number) => boolean
  handleCellClick: (entry: Entry, field: string, event: MouseEvent | KeyboardEvent, rowIndex?: number, colIndex?: number, forceEdit?: boolean) => void
}

export function useEntriesKeyboardNavigation(options: KeyboardNavigationOptions) {
  const { tableRows, editableColumns, focusedCell, editingCell, editValue, tableWrapperRef,
    aiSuggestion, jyutdictSuggested, themeAISuggestions, registerAISuggestions, themeColIndex,
    registerColIndex, saveCellEdit, cancelCellEdit, acceptAISuggestion, getJyutdictVisible,
    acceptJyutdict, acceptThemeAI, acceptRegisterAI, dismissTopHintForEntry, handleCellClick } = options

  function getEntryAtTableRow(rowIndex: number): Entry | null {
    const row = tableRows.value[rowIndex]
    return row?.type === 'entry' ? row.entry : null
  }

  function findNextEntryTableRow(startIndex: number, direction: -1 | 1): number {
    let nextIndex = startIndex
    while (nextIndex + direction >= 0 && nextIndex + direction < tableRows.value.length) {
      nextIndex += direction
      // 泛粵詞條整行只讀（§9）：方向鍵導航跳過
      const row = tableRows.value[nextIndex]
      if (row?.type === 'entry' && !isFaanJyutEntry(row.entry)) return nextIndex
    }
    return startIndex
  }

  function findFirstEntryTableRow(): number {
    return tableRows.value.findIndex(row => row.type === 'entry' && !isFaanJyutEntry(row.entry))
  }
  function handleKeydown(event: KeyboardEvent, entry: Entry, field: string) {
    // 輸入法組字期間不攔截任何導航／確認按鍵（Enter/Tab/Escape）
    if (isImeComposing(event)) return

    const col = editableColumns.value.find(c => c.key === field)
    if (!col) return

    switch (event.key) {
      case 'Enter':
        // Shift+Enter = 單元格內換行（文本/粵拼/釋義/分類 textarea）；Enter = 保存並退出編輯
        if (event.shiftKey) {
          if (col.type === 'text' || col.type === 'phonetic') return
          event.preventDefault()
          break
        }
        event.preventDefault()
        saveCellEdit({ focusWrapper: true })
        break
      case 'Tab': {
        event.preventDefault()
        if (aiSuggestion.value) {
          acceptAISuggestion()
        }
        const entryId = getEntryIdString(entry)
        const jyutSuggestion = jyutdictSuggested.value.get(entryId)
        if (jyutSuggestion && getJyutdictVisible(entryId)) {
          acceptJyutdict(entry, jyutSuggestion)
        }
        if (field === 'theme' && themeAISuggestions.value.get(entryId)) {
          acceptThemeAI(entry)
        }
        if (field === 'register' && registerAISuggestions.value.get(entryId)) {
          acceptRegisterAI(entry)
        }
        saveCellEdit({ focusWrapper: false })
        const opened = moveToNextCell(entry, field, event.shiftKey ? -1 : 1)
        if (!opened) {
          nextTick(() => tableWrapperRef.value?.focus())
        }
        break
      }
      case 'Escape':
        event.preventDefault()
        if (dismissTopHintForEntry(entry, editableColumns.value.findIndex(c => c.key === field))) {
          return
        }
        cancelCellEdit()
        break
    }
  }

  /** 保存當前格並跳到下一格（Tab 方向）。返回是否成功打開下一格。 */
  function moveToNextCell(entry: Entry, currentField: string, direction: number): boolean {
    const currentRowIndex = tableRows.value.findIndex(r => r.type === 'entry' && getEntryKey(r.entry) === getEntryKey(entry))
    const currentColIndex = editableColumns.value.findIndex(c => c.key === currentField)
    let nextRow = currentRowIndex
    let nextCol = currentColIndex + direction

    if (nextCol < 0) {
      nextCol = editableColumns.value.length - 1
      nextRow--
    } else if (nextCol >= editableColumns.value.length) {
      nextCol = 0
      nextRow++
    }
    const rows = tableRows.value
    if (nextRow < 0 || nextRow >= rows.length) return false
    // 跳過聚合視圖下的組標題行與泛粵只讀行（§9），只停在可編輯的 entry 行
    let row = rows[nextRow]
    while (nextRow >= 0 && nextRow < rows.length) {
      const candidate = rows[nextRow]
      if (candidate?.type === 'entry' && !isFaanJyutEntry(candidate.entry)) break
      nextRow += direction
    }
    if (nextRow < 0 || nextRow >= rows.length) return false
    row = rows[nextRow]
    const nextEntry = row?.type === 'entry' ? row.entry : null
    const nextColDef = editableColumns.value[nextCol]
    if (!nextEntry || !nextColDef) return false
    handleCellClick(nextEntry, nextColDef.key, new MouseEvent('click'), nextRow, nextCol, true)
    return true
  }

  function handleTableKeydown(event: KeyboardEvent) {
    if (isImeComposing(event)) return
    // 若焦點在可編輯元素內（如展開區的 input/textarea），不攔截按鍵，讓用戶正常輸入
    // Phase 04: also guard when focus is inside toolbar, panels, popovers, alerts, color picker, or fallback URL controls
    const target = event.target as Node
    if (
      target &&
      (target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLButtonElement ||
        (target instanceof HTMLElement && target.isContentEditable) ||
        (target instanceof HTMLElement && (
          target.closest('#entries-advanced-filter-panel') ||
          target.closest('#entries-rule-overlay-panel') ||
          target.closest('[role="alert"]') ||
          target.closest('.popover-content') ||
          target.closest('[data-testid="color-picker"]')
        )))
    ) {
      return
    }
    if (editingCell.value) return
    const rows = tableRows.value.length
    const cols = editableColumns.value.length
    if (rows === 0 || cols === 0) return

    // 尚無焦點格時，用方向鍵/Enter/Tab 從第一個 entry 行開始
    if (!focusedCell.value) {
      if (event.key === 'Enter' || event.key.startsWith('Arrow') || event.key === 'Tab') {
        const firstEntryRow = findFirstEntryTableRow()
        if (firstEntryRow < 0) return
        focusedCell.value = { rowIndex: firstEntryRow, colIndex: 0 }
      } else {
        return
      }
    }

    const { rowIndex, colIndex } = focusedCell.value
    const currentEntry = getEntryAtTableRow(rowIndex)
    const currentEntryKey = currentEntry ? getEntryIdString(currentEntry) : ''
    let nextRow = rowIndex
    let nextCol = colIndex

    switch (event.key) {
      case 'ArrowUp':
        event.preventDefault()
        nextRow = findNextEntryTableRow(rowIndex, -1)
        break
      case 'ArrowDown':
        event.preventDefault()
        nextRow = findNextEntryTableRow(rowIndex, 1)
        break
      case 'ArrowLeft':
        event.preventDefault()
        nextCol = Math.max(0, colIndex - 1)
        break
      case 'ArrowRight':
        event.preventDefault()
        nextCol = Math.min(cols - 1, colIndex + 1)
        break
      case 'Tab':
        event.preventDefault()
        // 若當前在分類或語域列且有待採納的 AI 建議，Tab 先採納再移動（與釋義列一致）
        if (colIndex === themeColIndex.value && currentEntry && themeAISuggestions.value.get(currentEntryKey)) {
          acceptThemeAI(currentEntry)
        }
        if (colIndex === registerColIndex.value && currentEntry && registerAISuggestions.value.get(currentEntryKey)) {
          acceptRegisterAI(currentEntry)
        }
        if (event.shiftKey) {
          nextCol = colIndex - 1
          if (nextCol < 0) {
            nextCol = cols - 1
            nextRow = findNextEntryTableRow(rowIndex, -1)
          }
        } else {
          nextCol = colIndex + 1
          if (nextCol >= cols) {
            nextCol = 0
            nextRow = findNextEntryTableRow(rowIndex, 1)
          }
        }
        const tabEntry = getEntryAtTableRow(nextRow)
        const tabColDef = editableColumns.value[nextCol]
        if (tabEntry && tabColDef) {
          handleCellClick(tabEntry, tabColDef.key, event, nextRow, nextCol, true)
        }
        return
      case 'Escape':
        // 有多個提示時：Esc 逐個由上到下忽略（不要一次全關）
        if (currentEntry && dismissTopHintForEntry(currentEntry, colIndex)) {
          event.preventDefault()
          return
        }
        return
      case 'Enter':
        event.preventDefault()
        const entry = getEntryAtTableRow(rowIndex)
        const colDef = editableColumns.value[colIndex]
        if (entry && colDef) {
          handleCellClick(entry, colDef.key, event, rowIndex, colIndex, true)
        }
        return
      default:
        // Notion: 直接輸入字符激活當前選中格進入編輯，並把該字符填入
        if (focusedCell.value && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          const typableEntry = getEntryAtTableRow(focusedCell.value.rowIndex)
          const typableCol = editableColumns.value[focusedCell.value.colIndex]
          if (typableEntry && typableCol) {
            event.preventDefault()
            handleCellClick(typableEntry, typableCol.key, event, focusedCell.value.rowIndex, focusedCell.value.colIndex, true)
            editValue.value = String(editValue.value || '') + event.key
          }
        }
        return
    }

    focusedCell.value = { rowIndex: nextRow, colIndex: nextCol }
  }

  return { handleKeydown, handleTableKeydown }
}
