import { defaultRangeExtractor, useVirtualizer } from '@tanstack/vue-virtual'
import { computed, ref, watch, type ComponentPublicInstance, type Ref } from 'vue'

const VIRTUAL_ROW_THRESHOLD = 100

export function useEntriesVirtualRows<T>(options: {
  rows: () => T[]
  scroller: Ref<HTMLElement | null>
  header: Ref<HTMLTableSectionElement | null>
  rowKey: (row: T, index: number) => string | number
  estimateSize: () => number
  retainedIndex?: () => number
}) {
  const headerHeight = ref(0)
  const enabled = computed(() => options.rows().length > VIRTUAL_ROW_THRESHOLD)

  watch(options.header, (header, _, cleanup) => {
    if (!header) return
    const measure = () => { headerHeight.value = header.offsetHeight }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(header)
    cleanup(() => observer.disconnect())
  }, { flush: 'post' })

  const virtualizer = useVirtualizer<HTMLElement, HTMLElement>(computed(() => {
    const rows = options.rows()
    const retainedIndex = options.retainedIndex?.() ?? -1
    const estimate = options.estimateSize()
    return {
      enabled: enabled.value,
      count: rows.length,
      getScrollElement: () => options.scroller.value,
      getItemKey: index => options.rowKey(rows[index]!, index),
      estimateSize: () => estimate,
      scrollMargin: headerHeight.value,
      scrollPaddingStart: headerHeight.value,
      initialRect: { width: 0, height: 480 },
      overscan: 8,
      rangeExtractor: range => {
        const indices = defaultRangeExtractor(range)
        if (retainedIndex >= 0 && !indices.includes(retainedIndex)) {
          indices.push(retainedIndex)
          indices.sort((a, b) => a - b)
        }
        return indices
      }
    }
  }))

  const rendered = computed(() => {
    const rows = options.rows()
    if (!enabled.value) {
      return {
        rows: rows.map((row, rowIndex) => ({ row, rowIndex, key: options.rowKey(row, rowIndex), gap: 0 })),
        bottomGap: 0
      }
    }
    let end = headerHeight.value
    const renderedRows = virtualizer.value.getVirtualItems().flatMap(item => {
      const row = rows[item.index]
      if (row === undefined) return []
      const gap = Math.max(0, item.start - end)
      end = item.end
      return [{ row, rowIndex: item.index, key: options.rowKey(row, item.index), gap }]
    })
    return {
      rows: renderedRows,
      bottomGap: Math.max(0, virtualizer.value.getTotalSize() - end + headerHeight.value)
    }
  })

  function measureRow(element: Element | ComponentPublicInstance | null) {
    if (enabled.value) virtualizer.value.measureElement(element as HTMLElement | null)
  }

  function revealRow(index: number) {
    if (enabled.value && index >= 0) virtualizer.value.scrollToIndex(index, { align: 'auto' })
  }

  return { rendered, measureRow, revealRow }
}
