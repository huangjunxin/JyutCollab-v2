<template>
  <div
    ref="scrollContainer"
    class="overflow-auto bg-white dark:bg-slate-800"
    :class="{ 'grid-density-compact': density === 'compact' }"
    :style="{ contain: 'content' }"
  >
    <table
      class="w-full border-collapse"
      :style="{ tableLayout: 'fixed', minWidth: tableMinWidth + 'px' }"
    >
      <colgroup>
        <col :style="{ width: firstColumnWidth + 'px' }">
        <col
          v-for="col in columns.slice(1)"
          :key="col.key"
          :style="{ width: columnWidth(col) + 'px' }"
        >
      </colgroup>
      <thead ref="tableHeaderRef" class="sticky top-0 z-20">
        <tr class="bg-[var(--jc-canvas-soft)] dark:bg-slate-950 border-b border-[var(--jc-border)] dark:border-[var(--jc-dark-border)]">
          <!-- First column header -->
          <th
            class="bg-[var(--jc-canvas-soft)] dark:bg-slate-950 px-2 text-left text-xs font-semibold text-gray-600 dark:text-gray-400 border-r-2 border-r-gray-300 dark:border-r-gray-600"
            :class="[
              density === 'compact' ? 'py-1.5' : 'py-2.5',
              stickyFirstColumn ? 'sticky left-0 z-30' : ''
            ]"
            :style="{ width: firstColumnWidth + 'px', minWidth: firstColumnWidth + 'px' }"
          >
            <span class="block truncate">{{ columns[0]?.label || '詞頭' }}</span>
          </th>
          <!-- Scrollable column headers -->
          <th
            v-for="col in columns.slice(1)"
            :key="col.key"
            class="px-2 text-left text-xs font-semibold text-gray-600 dark:text-gray-400 border-r border-gray-200 dark:border-gray-700"
            :class="density === 'compact' ? 'py-1.5' : 'py-2.5'"
            :style="{ width: columnWidth(col) + 'px', minWidth: columnWidth(col) + 'px' }"
          >
            <span class="block truncate">{{ col.label }}</span>
          </th>
        </tr>
      </thead>
      <tbody class="divide-y divide-gray-200 dark:divide-gray-700">
        <template v-for="{ row, rowIndex, key, gap } in rendered.rows" :key="key">
          <tr v-if="gap > 0" aria-hidden="true">
            <td :colspan="columns.length" :style="{ height: gap + 'px' }" />
          </tr>
          <!-- Group row (aggregated/lexeme view) -->
          <tr
            v-if="row.type === 'group'"
            :ref="measureRow"
            :data-index="rowIndex"
            class="bg-gray-50 dark:bg-gray-800/60 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer border-l-2 border-primary/40"
            @click="$emit('toggle-group', row.group.headwordNormalized)"
          >
            <td
              :colspan="columns.length"
              class="px-2 border-r border-gray-200 dark:border-gray-700"
              :class="density === 'compact' ? 'py-1.5' : 'py-2.5'"
            >
              <div class="flex items-center justify-between gap-2">
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1 min-w-0">
                    <span class="font-medium text-gray-900 dark:text-white text-sm block truncate">
                      {{ row.group.headwordDisplay || '—' }}
                    </span>
                    <FaanjyutSourceBadge
                      v-if="isGroupAllFaanjyut(row.group)"
                      :lexeme-id="getGroupFaanjyutLexemeId(row.group)"
                    />
                  </div>
                  <div class="flex flex-wrap gap-1 mt-1">
                    <UBadge
                      v-for="(e, idx) in row.group.entries.slice(0, 3)"
                      :key="e.id ?? (e as any)._tempId ?? idx"
                      size="xs"
                      variant="soft"
                      color="neutral"
                    >
                      {{ getDialectLabel(e.dialect?.name || '') || e.dialect?.name || '—' }}
                    </UBadge>
                    <UBadge
                      v-if="row.group.entries.length > 3"
                      size="xs"
                      variant="soft"
                      color="neutral"
                    >
                      +{{ row.group.entries.length - 3 }}
                    </UBadge>
                  </div>
                </div>
                <div class="flex items-center gap-1 shrink-0">
                  <UButton
                    v-if="viewMode === 'lexeme' && canEditExternalEtymons"
                    icon="i-heroicons-globe-asia-australia"
                    variant="ghost"
                    color="neutral"
                    size="xs"
                    @click.stop="$emit('open-group-external-etymons', row.group.headwordNormalized || '', row.group.headwordDisplay || '', row.group.entries)"
                  />
                  <UIcon
                    :name="expandedGroups.has(row.group.headwordNormalized) ? 'i-heroicons-chevron-up' : 'i-heroicons-chevron-down'"
                    class="w-5 h-5 text-gray-400"
                  />
                </div>
              </div>
            </td>
          </tr>

          <!-- Entry row -->
          <tr
            v-else
            :ref="measureRow"
            :data-index="rowIndex"
            class="hover:bg-[var(--jc-accent-soft)] dark:hover:bg-red-950/10 active:bg-gray-100 dark:active:bg-gray-800 transition-colors cursor-pointer"
            :class="{
              'bg-amber-50/50 dark:bg-amber-900/5 border-l-2 border-l-amber-400 dark:border-l-amber-600': row.entry._isDirty && !(row.entry as any)._isNew,
              'border-l-2 border-l-blue-400 dark:border-l-blue-600': (row.entry as any)._isNew,
              'bg-primary-50/50 dark:bg-primary-900/20': selectMode && isSelected(row.entry),
            }"
            :style="{ minHeight: density === 'compact' ? '36px' : '48px' }"
            @click="handleEntryClick($event, row.entry)"
            @touchstart.passive="handleRowTouchStart($event, row.entry)"
          >
            <!-- First column (headword + optional checkbox) -->
            <td
              class="bg-white dark:bg-slate-800 font-medium text-gray-900 dark:text-white border-r-2 border-r-gray-200 dark:border-r-gray-700 px-2"
              :class="[
                density === 'compact' ? 'py-1.5' : 'py-2.5',
                stickyFirstColumn ? 'sticky left-0 z-10' : '',
                ...(cellOverlayMeta(row.entry, columns[0]?.key || 'headword')?.classNames || [])
              ]"
              :style="firstCellStyle(row.entry)"
              :title="cellOverlayMeta(row.entry, columns[0]?.key || 'headword')?.tooltipText || undefined"
            >
              <div class="flex items-center gap-1.5 min-w-0">
                <input
                  v-if="selectMode"
                  type="checkbox"
                  class="rounded border-gray-300 shrink-0"
                  :checked="isSelected(row.entry)"
                  @click.stop="emit('toggle-select', row.entry)"
                />
                <span class="truncate text-sm">
                  {{ columns[0] ? getCellDisplay(row.entry, columns[0]) : '—' }}
                </span>
                <FaanjyutSourceBadge
                  v-if="isFaanJyutEntry(row.entry)"
                  :lexeme-id="row.entry.lexemeId"
                />
                <span v-if="row.entry._isDirty" class="shrink-0 w-1.5 h-1.5 rounded-full bg-amber-500" title="未儲存" />
                <span v-else-if="(row.entry as any)._isNew" class="shrink-0 w-1.5 h-1.5 rounded-full bg-blue-500" title="新建" />
              </div>
            </td>
            <!-- Scrollable columns -->
            <td
              v-for="col in columns.slice(1)"
              :key="col.key"
              class="px-2 text-sm border-r border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400"
              :class="[density === 'compact' ? 'py-1.5' : 'py-2.5', ...(cellOverlayMeta(row.entry, col.key)?.classNames || [])]"
              :style="cellStyle(row.entry, col)"
              :title="cellOverlayMeta(row.entry, col.key)?.tooltipText || undefined"
            >
              <!-- Status column with badge -->
              <template v-if="col.key === 'status'">
                <span
                  class="inline-block max-w-full overflow-hidden text-ellipsis px-1.5 py-0.5 text-xs rounded whitespace-nowrap align-middle"
                  :class="getStatusClass(row.entry.status)"
                >
                  {{ getStatusLabel(row.entry.status) }}
                </span>
              </template>
              <!-- Dialect column with badge -->
              <template v-else-if="col.key === 'dialect'">
                <span class="inline-block max-w-full overflow-hidden text-ellipsis px-1 py-0.5 text-xs rounded bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 whitespace-nowrap align-middle">
                  {{ getCellDisplay(row.entry, col) || '—' }}
                </span>
              </template>
              <!-- Definition (line-clamp-2) -->
              <template v-else-if="col.key === 'definition'">
                <span class="line-clamp-2 text-xs leading-relaxed">
                  {{ getCellDisplay(row.entry, col) || '—' }}
                </span>
              </template>
              <!-- Default text display (line-clamp-1) -->
              <template v-else>
                <span class="block truncate" :class="getCellClass(row.entry, col.key).join(' ')">
                  {{ getCellDisplay(row.entry, col) || '—' }}
                </span>
              </template>
            </td>
          </tr>
        </template>
        <tr v-if="rendered.bottomGap > 0" aria-hidden="true">
          <td :colspan="columns.length" :style="{ height: rendered.bottomGap + 'px' }" />
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script setup lang="ts">
import type { Entry } from '~/types'
import type { EditableColumnDef } from '~/composables/useEntriesTableColumns'
import { useEntriesVirtualRows } from '~/composables/useEntriesVirtualRows'
import { getDialectLabel } from '~/utils/dialects'
import { isFaanJyutEntry } from '~shared/faanjyut'
import { STATUS_LABELS } from '~/utils/entriesTableConstants'
import FaanjyutSourceBadge from '~/components/entries/FaanjyutSourceBadge.vue'

type MobileGroup = { headwordDisplay: string; headwordNormalized: string; entries: Entry[] }
type MobileRow =
  | { type: 'group'; group: MobileGroup; groupIndex: number }
  | { type: 'entry'; entry: Entry; groupIndex: number; entryIndexInGroup?: number }

type MobileColumnDef = EditableColumnDef

const props = defineProps<{
  rows: MobileRow[]
  columns: MobileColumnDef[]
  expandedGroups: Set<string>
  density: 'standard' | 'compact'
  stickyFirstColumn: boolean
  getCellDisplay: (entry: Entry, col: MobileColumnDef) => string
  getCellClass: (entry: Entry, field: string) => string[]

  // Rule overlays
  getCellOverlayMeta?: (entry: Entry, field: string) => { classNames: string[]; style: Record<string, string>; tooltipText: string } | null

  // Multi-select mode
  selectMode?: boolean
  selectedEntryIds?: Set<string>

  // External etymons
  viewMode?: 'flat' | 'aggregated' | 'lexeme'
  canEditExternalEtymons?: boolean
}>()

const emit = defineEmits<{
  'row-click': [entry: Entry]
  'toggle-group': [headwordNormalized: string]
  'long-press': [entry: Entry]
  'toggle-select': [entry: Entry]
  'open-group-external-etymons': [groupKey: string, groupLabel: string, entries: Entry[]]
}>()

const scrollContainer = ref<HTMLElement | null>(null)
const tableHeaderRef = ref<HTMLTableSectionElement | null>(null)
const { rendered, measureRow } = useEntriesVirtualRows({
  rows: () => props.rows,
  scroller: scrollContainer,
  header: tableHeaderRef,
  rowKey,
  estimateSize: () => props.density === 'compact' ? 40 : 54
})

// 組內全部詞條均為泛粵來源時，組行頭詞後才顯示「泛」小標
function isGroupAllFaanjyut(group: MobileGroup): boolean {
  return group.entries.length > 0 && group.entries.every(isFaanJyutEntry)
}

// 組行小標的跳轉目標：取組內第一條帶 lexemeId 的泛粵詞條
function getGroupFaanjyutLexemeId(group: MobileGroup): string | undefined {
  return group.entries.find((e) => e.lexemeId)?.lexemeId
}

const firstColumnWidth = computed(() => parseColumnWidth(props.columns[0]?.width, 94))

// Touch handling: distinguish tap, horizontal scroll, and long press
let touchStartX = 0
let touchStartY = 0
let touchMoved = false
let longPressTimer: ReturnType<typeof setTimeout> | null = null
let longPressEntry: Entry | null = null
let longPressJustFired = false
const LONG_PRESS_MS = 500

onMounted(() => {
  scrollContainer.value?.addEventListener('touchstart', onTouchStart, { passive: true })
  scrollContainer.value?.addEventListener('touchmove', onTouchMove, { passive: true })
  scrollContainer.value?.addEventListener('touchend', onTouchEnd, { passive: true })
  scrollContainer.value?.addEventListener('touchcancel', onTouchEnd, { passive: true })
})

onUnmounted(() => {
  scrollContainer.value?.removeEventListener('touchstart', onTouchStart)
  scrollContainer.value?.removeEventListener('touchmove', onTouchMove)
  scrollContainer.value?.removeEventListener('touchend', onTouchEnd)
  scrollContainer.value?.removeEventListener('touchcancel', onTouchEnd)
  clearLongPressTimer()
})

function clearLongPressTimer() {
  if (longPressTimer) {
    clearTimeout(longPressTimer)
    longPressTimer = null
  }
  longPressEntry = null
}

function onTouchStart(e: TouchEvent) {
  const touch = e.touches[0]
  if (!touch) return
  touchStartX = touch.clientX
  touchStartY = touch.clientY
  touchMoved = false
}

function onTouchMove(e: TouchEvent) {
  const touch = e.touches[0]
  if (!touch) return
  const dx = Math.abs(touch.clientX - touchStartX)
  const dy = Math.abs(touch.clientY - touchStartY)
  if (dx > 10 || dy > 10) {
    touchMoved = true
    clearLongPressTimer()
  }
}

function onTouchEnd() {
  clearLongPressTimer()
}

function handleRowTouchStart(event: TouchEvent, entry: Entry) {
  longPressEntry = entry
  longPressTimer = setTimeout(() => {
    // Long press detected — enter select mode
    if (longPressEntry && !touchMoved) {
      longPressJustFired = true
      emit('long-press', longPressEntry)
      // Haptic feedback (if available)
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(30)
      }
    }
    longPressTimer = null
  }, LONG_PRESS_MS)
}

function handleEntryClick(event: MouseEvent, entry: Entry) {
  if (longPressJustFired) {
    longPressJustFired = false
    return
  }
  if (touchMoved) {
    touchMoved = false
    return
  }
  if (props.selectMode) {
    emit('toggle-select', entry)
    return
  }
  emit('row-click', entry)
}

function isSelected(entry: Entry): boolean {
  if (!props.selectedEntryIds) return false
  return props.selectedEntryIds.has(entry.id || (entry as any)._tempId || '')
}

const tableMinWidth = computed(() => {
  const scrollable = props.columns.slice(1).reduce((sum, c) => sum + columnWidth(c), 0)
  return firstColumnWidth.value + scrollable
})

function parseColumnWidth(width: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(width || '', 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function columnWidth(column: MobileColumnDef): number {
  return parseColumnWidth(column.width, 72)
}

function rowKey(row: MobileRow, index: number): string {
  if (row.type === 'group') return `group-${row.group.headwordNormalized}-${row.groupIndex}`
  return (row.entry.id || (row.entry as any)._tempId || `entry-${index}`) as string
}

const STATUS_CLASSES: Record<string, string> = {
  draft: 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300',
  pending_review: 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300',
  approved: 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300',
  rejected: 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300'
}

function getStatusClass(status?: string): string {
  return STATUS_CLASSES[status || 'draft'] ?? STATUS_CLASSES.draft!
}

function getStatusLabel(status?: string): string {
  return (STATUS_LABELS as Record<string, string>)[status || 'draft'] || status || '草稿'
}

function cellOverlayMeta(entry: Entry, field: string) {
  return props.getCellOverlayMeta?.(entry, field) ?? null
}

function cellStyle(entry: Entry, column: MobileColumnDef) {
  return {
    width: columnWidth(column) + 'px',
    minWidth: columnWidth(column) + 'px',
    ...(cellOverlayMeta(entry, column.key)?.style || {})
  }
}

function firstCellStyle(entry: Entry) {
  const field = props.columns[0]?.key || 'headword'
  return {
    width: firstColumnWidth.value + 'px',
    minWidth: firstColumnWidth.value + 'px',
    ...(cellOverlayMeta(entry, field)?.style || {})
  }
}
</script>

<style scoped>
.grid-density-compact td,
.grid-density-compact th {
  font-size: 0.75rem;
}
</style>
