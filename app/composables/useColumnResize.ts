import { ref, onMounted, onUnmounted } from 'vue'

const STORAGE_KEY = 'jyutcollab-column-widths'
const MIN_COL_WIDTH = 50

function loadFromStorage(defaults: Record<string, number>): Record<string, number> {
  if (typeof localStorage === 'undefined') return { ...defaults }
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (!stored) return { ...defaults }
    const parsed = JSON.parse(stored) as Record<string, number>
    return { ...defaults, ...parsed }
  } catch {
    return { ...defaults }
  }
}

function saveToStorage(widths: Record<string, number>) {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(widths))
  } catch {}
}

export function useColumnResize(defaultWidths: Record<string, number>) {
  // 初始化僅使用默認值以保持 SSR 與客戶端首幀一致，避免水合不匹配（ENT-18）
  const columnWidths = ref<Record<string, number>>({ ...defaultWidths })

  const resizingCol = ref<{
    key: string
    startX: number
    startWidth: number
  } | null>(null)

  function onMouseMove(event: MouseEvent) {
    if (!resizingCol.value) return
    const delta = event.clientX - resizingCol.value.startX
    const newWidth = Math.max(MIN_COL_WIDTH, resizingCol.value.startWidth + delta)
    columnWidths.value = { ...columnWidths.value, [resizingCol.value.key]: newWidth }
  }

  function cleanupResizeListeners() {
    document.body.classList.remove('select-none', 'cursor-col-resize')
    document.removeEventListener('mousemove', onMouseMove)
    document.removeEventListener('mouseup', onMouseUp)
  }

  function onMouseUp() {
    if (!resizingCol.value) return
    saveToStorage(columnWidths.value)
    resizingCol.value = null
    cleanupResizeListeners()
  }

  function startResize(event: MouseEvent, key: string, currentWidth: number) {
    event.preventDefault()
    cleanupResizeListeners()
    resizingCol.value = {
      key,
      startX: event.clientX,
      startWidth: currentWidth
    }
    document.body.classList.add('select-none', 'cursor-col-resize')
    document.addEventListener('mousemove', onMouseMove)
    document.addEventListener('mouseup', onMouseUp)
  }

  function autoFit(tableEl: HTMLTableElement | null, colKeys: string[]) {
    if (!tableEl) return

    const prevLayout = tableEl.style.tableLayout
    tableEl.style.tableLayout = 'auto'

    const cols = tableEl.querySelectorAll<HTMLElement>('colgroup col')
    const prevColWidths: string[] = []
    cols.forEach((col, i) => {
      prevColWidths[i] = col.style.width
      col.style.width = ''
    })

    void tableEl.offsetWidth

    const newWidths = { ...columnWidths.value }
    colKeys.forEach((key, colIdx) => {
      const cellIndex = colIdx + 2
      const cells = tableEl.querySelectorAll<HTMLElement>(
        `thead th:nth-child(${cellIndex}), tbody td:nth-child(${cellIndex})`
      )
      let maxWidth = MIN_COL_WIDTH
      cells.forEach(cell => {
        if (cell.scrollWidth > maxWidth) maxWidth = cell.scrollWidth
      })
      newWidths[key] = Math.max(MIN_COL_WIDTH, maxWidth)
    })

    cols.forEach((col, i) => {
      col.style.width = prevColWidths[i] ?? ''
    })
    tableEl.style.tableLayout = prevLayout

    columnWidths.value = newWidths
    saveToStorage(newWidths)
  }

  function resetWidths() {
    columnWidths.value = { ...defaultWidths }
    saveToStorage(defaultWidths)
  }

  onMounted(() => {
    columnWidths.value = loadFromStorage(columnWidths.value)
  })

  onUnmounted(() => {
    resizingCol.value = null
    cleanupResizeListeners()
  })

  return {
    columnWidths,
    resizingCol,
    startResize,
    autoFit,
    resetWidths
  }
}
