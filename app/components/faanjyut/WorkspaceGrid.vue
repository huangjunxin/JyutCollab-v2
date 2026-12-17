<template>
  <div
    ref="viewport"
    class="fj-grid"
    id="fj-matrix-grid"
    role="grid"
    aria-label="泛粵字表"
    :aria-activedescendant="activeDescendantId"
    :aria-rowcount="ids.length + 1"
    :aria-colcount="columns.length + 1"
    @scroll.passive="onScroll(); emit('closeNote')"
  >
    <textarea
      ref="inputProxy"
      class="fj-input-proxy"
      :style="inputPosition"
      :tabindex="editing ? -1 : 0"
      :aria-activedescendant="activeDescendantId"
      aria-controls="fj-matrix-grid"
      aria-label="字表鍵盤輸入，Enter 編輯，方向鍵移動"
      @focus="selectInitialCell"
      @keydown="onGridKey"
      @input="proxyInput"
      @compositionstart="composing = true"
      @compositionend="endComposition"
      @blur="onProxyBlur"
      @paste="proxyPaste"
    />

    <span class="sr-only" aria-live="polite">{{ selectionSummary }}</span>
    <div
      class="fj-grid-surface"
      :style="{
        width: `${totalWidth}px`,
        height: `${virtualRows.getTotalSize()}px`,
      }"
    >
      <div class="fj-grid-header-wrap" :style="{ width: `${totalWidth}px`, height: `${headerHeight}px` }">
        <div role="row" class="fj-grid-header">
          <div role="columnheader" class="fj-grid-number fj-grid-header-number" title="行號">{{ display.sourceRows ? '原行' : '行' }}</div>
          <template v-for="item in renderedColumns" :key="item.column.id">
            <div v-if="item.gap" aria-hidden="true" :style="{ flex: '0 0 ' + item.gap + 'px' }" />
            <div
              :aria-selected="headerId === item.column.id"
              tabindex="0"
              @keydown.enter.self.prevent.stop="emit('settings', item.column)"
              @keydown.space.self.prevent.stop="selectHeader(item.column.id)"
              @keydown.shift.f10.prevent.stop="columnKeyMenu(item.column, $event)"
              role="columnheader"
              :aria-colindex="item.index + 2"
              class="fj-grid-heading"
              :class="{
                'fj-grid-pinned': item.frozen,
                'fj-grid-last-pinned': item.isLastFrozen,
                'fj-grid-active-heading': headerId === item.column.id,
                'fj-col-drag-over': dragOverColumnId === item.column.id,
              }"
              :style="headingStyle(item)"
              :title="columnTitle(item.column)"
              @dblclick.stop="emit('settings', item.column)"
              draggable="true"
              @click="selectHeader(item.column.id)"
              @focus.self="selectHeader(item.column.id)"
              @contextmenu.prevent.stop="columnMenu(item.column, $event)"
              @dragstart="onColDragStart(item.column.id, $event)"
              @dragover.prevent="dragOverColumnId = item.column.id"
              @dragleave="
                () => {
                  if (dragOverColumnId === item.column.id) dragOverColumnId = null
                }
              "
              @drop.prevent="onColDrop(item.column.id)"
              @dragend="dragColumnId = dragOverColumnId = null"
            >
              <span class="fj-heading-label" :class="{ 'current-label': selected?.columnId === item.column.id }">
                <small v-if="display.letters">{{ item.column.sourceColumnLetter }}</small>
                <span class="block truncate">{{ heading(item) }}</span>
                <small v-if="!display.hideProgress" title="全表已填格數，計入 _ 和 ?，略過示例行">
                  <template v-if="item.column.sourceRole === 'domestic' || item.column.sourceRole === 'external'">{{ item.column.filledCount ?? '–' }}</template>
                </small>
              </span>
              <button
                type="button"
                class="fj-pin"
                :class="{ active: rawFrozenSet.has(item.column.id) }"
                :aria-pressed="rawFrozenSet.has(item.column.id)"
                :aria-label="(rawFrozenSet.has(item.column.id) ? '取消凍結' : '凍結') + item.column.label"
                @keydown.shift.f10.prevent.stop="columnKeyMenu(item.column, $event)"
                :title="rawFrozenSet.has(item.column.id) ? '取消凍結' : '凍結此列'"
                @dblclick.stop
                @click.stop="emit('toggleFreeze', item.column.id)"
              >
                {{ item.frozen ? '◆' : '◇' }}
              </button>
              <span
                class="fj-column-resizer"
                role="separator"
                tabindex="0"
                aria-orientation="vertical"
                :aria-label="`調整${item.column.label}列寬`"
                :aria-valuenow="item.width"
                aria-valuemin="32"
                aria-valuemax="640"
                @keydown.left.prevent.stop="emit('resize', item.column.id, Math.max(32, item.width - 10))"
                @keydown.right.prevent.stop="emit('resize', item.column.id, Math.min(640, item.width + 10))"
                @pointerdown.prevent.stop="startResize($event, item)"
                @click.stop
                @dblclick.stop="emit('resize', item.column.id, null)"
              />
            </div>
          </template>
        </div>
      </div>

      <div
        v-for="item in renderedRows"
        :key="item.id"
        :data-index="item.index"
        :ref="measureRow"
        role="row"
        :aria-rowindex="item.index + 2"
        class="fj-grid-row"
        :class="{ 'fj-grid-selected-row': selected?.lexemeId === item.id || rowTarget === item.id }"
        :style="{
          top: `${item.start}px`,
          minHeight: `${item.row ? rowHeight : item.size}px`,
          width: `${totalWidth}px`,
        }"
      >
        <button
          type="button"
          role="rowheader"
          class="fj-grid-number"
          tabindex="-1"
          :aria-label="`第 ${item.index + 1} 行`"
          :class="{ 'fj-row-hit': (searching || !!matchColumns[item.id]) && !matchColumns[item.id]?.length }"
          :title="rowTitle(item)"
          @dblclick.stop="locateHidden(item.id)"
          @click="emit('rowMenu', item.id, $event)"
          @contextmenu.prevent.stop="emit('rowMenu', item.id, $event)"
          @keydown.shift.f10.prevent.stop="openRowMenu(item.id, $event)"
          @keydown.context-menu.prevent.stop="openRowMenu(item.id, $event)"
        >
          <span>
            {{ display.sourceRows ? (item.row?.sourceRow ?? (item.row ? '新增' : '')) : item.index + 1 }}{{ hiddenMatch(item.id) ? '↗' : '' }}
            <sup v-if="item.row?.unresolvedCount" class="ml-1 text-warning">{{ item.row.unresolvedCount }}</sup>
          </span>
          <span
            v-if="item.row?.links?.length"
            class="fj-row-link-dot"
            :title="`含 ${item.row.links.length} 條關聯詞條`"
          />
        </button>

        <template v-for="column in renderedColumns" :key="column.column.id">
          <div v-if="column.gap" aria-hidden="true" :style="{ flex: '0 0 ' + column.gap + 'px' }" />
          <div
            :id="domId({ lexemeId: item.id, columnId: column.column.id })"
            role="gridcell"
            :aria-colindex="column.index + 2"
            :aria-selected="isSelected(item.id, column.column.id)"
            :aria-label="
              column.column.label +
              '，' +
              (item.row ? displayValue(item.row.cells[column.column.id]) || '未填' : '載入中')
            "
            :title="presenceTitle(item.id, column.column.id)"
            :aria-readonly="!column.column.canEdit || !writeEnabled || !!peerLock(item.id, column.column.id)"
            class="fj-grid-cell"
            :class="cellClasses(item.id, column.column, item.row, column.frozen, column.isLastFrozen)"
            :style="cellStyle(column, item.row)"
            @pointerdown="onCellPointerDown($event, item.id, column.column.id)"
            @dblclick="beginCell({ lexemeId: item.id, columnId: column.column.id })"
            @contextmenu.prevent.stop="onCellContextMenu(item.id, column.column.id, $event)"
          >
            <template v-if="isEditing(item.id, column.column.id)">
              <textarea
                ref="editor"
                @select="rememberSelection($event, editing)"
                @keyup="rememberSelection($event, editing)"
                @pointerup="rememberSelection($event, editing)"
                class="fj-grid-editor"
                :class="{ centered: column.column.sourceColumnLetter !== 'CZ' }"
                :data-edit-token="editing?.token"
                :value="editValue"
                :aria-label="column.column.label"
                :style="editorStyle(column)"
                spellcheck="false"
                @input="editorInput($event, item.id, column.column.id)"
                @keydown="onEditorKey($event, item.id, column.column.id)"
                @compositionstart="composing = true"
                @compositionend="editorCompositionEnd($event, item.id, column.column.id)"
                @blur="editorBlur($event, item.id, column.column.id)"
              />
            </template>
            <div v-if="!item.row" class="fj-cell-skeleton" />
            <FaanjyutCellText
              v-else
              :class="[valueAlignmentClass(column.column), { invisible: isEditing(item.id, column.column.id) }]"
              :text="displayValue(item.row.cells[column.column.id])"
              :definition="column.column.sourceColumnLetter === 'CZ'"
              :brief="display.brief" :column="column.column"
            />
            <template v-if="!isEditing(item.id, column.column.id)">
              <span
                v-if="sense?.row === item.id && sense.columns.includes(column.column.id)"
                class="absolute bottom-0 left-0 px-1 bg-default text-primary font-bold pointer-events-none"
              >
                {{ sense.symbol }}
              </span>
              <span
                v-if="pending[`${item.id}:${column.column.id}`]"
                class="fj-badge-bottom-right fj-badge-saving"
                title="正在儲存"
              >
                ↻
              </span>

              <button
                v-if="item.row?.cells[column.column.id]?.commentCount"
                type="button"
                class="fj-comment-mark"
                :class="{ resolved: !item.row.cells[column.column.id]?.unresolvedCount }"
                :aria-label="`${item.row.cells[column.column.id]?.unresolvedCount ?? 0} 則未歸檔，共 ${item.row.cells[column.column.id]?.commentCount} 則批註`"
                @pointerenter="emit('note', { lexemeId: item.id, columnId: column.column.id }, true)"
                @pointerleave="emit('leaveNote')"
                @pointerdown.stop
                @dblclick.stop
                @click.stop="emit('note', { lexemeId: item.id, columnId: column.column.id }, false)"
              >
              </button>

              <span
                v-if="drafts[`${item.id}:${column.column.id}`]?.error"
                class="fj-error-mark"
                :title="drafts[`${item.id}:${column.column.id}`]?.error"
              >
                !
              </span>
            </template>

            <span
              v-if="peerLock(item.id, column.column.id)"
              class="fj-lock"
              :title="`${peerLock(item.id, column.column.id)?.name || '協作者'}正在編輯`"
            >
              {{ peerLock(item.id, column.column.id)?.name || '鎖定' }}
            </span>

            <span
              v-if="remoteFor(item.id, column.column.id).length"
              class="fj-remote-frame"
              :style="{
              borderColor: personColor(
                remoteFor(item.id, column.column.id)[0]!.userId,
              ),
            }"
              :title="
                remoteFor(item.id, column.column.id)
                  .map(
                    (p) =>
                      `${p.name || p.displayName || '協作者'}${p.editing?.lexemeId === item.id && p.editing?.columnId === column.column.id ? '正在編輯' : ''}`,
                  )
                  .join('、')
              "
            >
              <span
                :style="{
                background: personColor(
                  remoteFor(item.id, column.column.id)[0]!.userId,
                ),
              }"
              >
                {{ remoteFor(item.id, column.column.id).length }}
              </span>
            </span>
          </div>
        </template>
      </div>
    </div>

    <div v-if="!ids.length && !failed" class="fj-grid-empty">
      {{ loading ? '載入中…' : '沒有符合條件的詞條' }}
    </div>

    <div v-if="scrollingIndicator" class="fj-scroll-pill">
      {{ scrollingIndicator }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { rememberSelection, focusEditor } from '~/utils/faanjyutInput'
import type {
  CellAddress, EditSession,
  CellDraft,
  WorkspaceCell,
  WorkspaceColumn,
  WorkspaceDensity,
  WorkspacePresence,
  WorkspaceRow,
} from '~/types/faanjyut-workspace'
import { densities, layoutColumns, gutterWidth, reorderBefore } from '~/utils/faanjyutView'
import { parseGridText, readGridRows } from '~/utils/faanjyutGrid'
import { useVirtualizer, defaultRangeExtractor } from '@tanstack/vue-virtual'
import { resolveFaanjyutColumnMeta } from '~shared/faanjyut-columns'
import { faanJyutCellInputValue } from '~/utils/faanjyutFormat'
import { getColumnCellStyle, getColumnHeaderStyle } from '~/utils/faanjyutColor'

type LayoutColumn = ReturnType<typeof layoutColumns>['items'][number]

const props = defineProps<{
  sense?: { row: string; symbol: string; columns: string[] } | null
  ids: string[]
  rows: WorkspaceRow[]
  columns: WorkspaceColumn[]
  widths: Record<string, number>
  frozenColumnIds: string[]
  selected: CellAddress | null
  rowTarget?: string
  editing: EditSession | null
  editValue: string
  pending: Record<string, boolean>
  drafts: Record<string, CellDraft>
  people: WorkspacePresence[]
  locks?: Record<string, { sessionId: string; name?: string }>
  sessionId: string
  acquiring: string | null
  writeEnabled: boolean
  loading: boolean
  failed: boolean
  display: import('~/types/faanjyut-workspace').WorkspaceDisplay
  density: WorkspaceDensity
  isDark: boolean
  matchColumns: Record<string, string[]>
  searching: boolean
  isSearchHit?: (row: WorkspaceRow, column: WorkspaceColumn) => boolean
}>()

const emit = defineEmits<{
  settings: [column: WorkspaceColumn]
  locate: [address: CellAddress]
  viewport: [index: number]
  select: [address: CellAddress | null]
  begin: [address: CellAddress, replacement?: string]
  input: [value: string]
  commit: [event: KeyboardEvent]
  finish: [cancel?: boolean]
  navigate: [dx: number, dy: number]
  editTab: [event: KeyboardEvent]
  undo: []
  redo: []
  resize: [id: string, width: number | null]
  reorderColumns: [columnIds: string[]]
  columnMenu: [column: WorkspaceColumn, event: MouseEvent]
  cellMenu: [address: CellAddress, event: MouseEvent]
  rowMenu: [id: string, event: MouseEvent]
  toggleFreeze: [id: string]
  note: [address: CellAddress, preview: boolean]
  leaveNote: []
  closeNote: []
  copy: [address: CellAddress]
  pasteMatrix: [start: CellAddress, matrix: string[][], text: string]
  batchEdit: [items: Array<{ lexemeId: string; columnId: string; value: string }>]
  openSearch: []
  openJump: []
  openCommandPalette: []
}>()

const visibleIds = computed(() => new Set(props.columns.map(c => c.id)))
function hiddenMatch(id: string) {
  return props.matchColumns[id]?.find(col => !visibleIds.value.has(col))
}
function rowTitle(item: { index: number; id: string; row?: WorkspaceRow }) {
  return ['結果行 ' + (item.index + 1), item.row?.sourceRow && '匯入時原表行 ' + item.row.sourceRow, item.row?.sourceKey || item.id, hiddenMatch(item.id) ? '雙擊行號查看隱藏列命中' : '',
    item.row?.unresolvedCount ? item.row.unresolvedCount + ' 則未歸檔批註' : ''].filter(Boolean).join('，')
}
function locateHidden(lexemeId: string) {
  const columnId = hiddenMatch(lexemeId)
  if (columnId) emit('locate', { lexemeId, columnId })
}

const viewport = ref<HTMLElement>()
const inputProxy = ref<HTMLTextAreaElement>()
const editor = ref<Array<HTMLTextAreaElement>>([])
const scrollTop = ref(0)
const scrollLeft = ref(0)
const viewportWidth = ref(1000)
const viewportHeight = ref(600)
const composing = ref(false)
const headerId = defineModel<string>('headerId', { default: '' })
const dragColumnId = ref<string | null>(null)
const dragOverColumnId = ref<string | null>(null)
const scrollingIndicator = ref('')
const headerHeight = computed(() => 28 + (props.display.letters ? 15 : 0) + (props.display.hideProgress ? 0 : 16))
const rowHeight = computed(() => densities[props.density].height)
const shortNames: Record<string, string> = { I: '標', J: '訓', K: '繁', M: 'IDS', A: '綜' }
function heading(item: LayoutColumn) {
  const c = item.column
  if (props.display.brief && c.sourceColumnLetter === 'CZ') return '簡釋'
  if (c.label.length * 12 + 8 <= item.width || c.customLabel) return c.label
  return shortNames[c.sourceColumnLetter ?? ''] || c.shortLabel || c.label
}

let observer: ResizeObserver | undefined
let resizeRaf = 0
let frame = 0
let resizeCleanup: (() => void) | undefined
let compositionTimer: ReturnType<typeof setTimeout> | undefined
let scrollPillTimer: ReturnType<typeof setTimeout> | undefined
let pendingSelect: CellAddress | null = null
let compositionBlur: {
  lexemeId: string
  columnId: string
  token?: string
} | null = null

const rowMap = computed(() => new Map(props.rows.map((row) => [row.id, row])))
const rawFrozenSet = computed(() => new Set(props.frozenColumnIds))
const geometry = computed(() => layoutColumns(props.columns, props.widths, props.frozenColumnIds, viewportWidth.value, props.density))
const layout = computed(() => geometry.value.items)
const totalWidth = computed(() => geometry.value.width)
const suspended = computed(() => geometry.value.suspended)

const renderedColumns = computed(() => {
  let end = gutterWidth
  return layout.value.filter(c =>
    c.frozen || c.column.sourceColumnLetter === 'CZ' || c.column.id === props.editing?.columnId ||
    (c.left + c.width >= scrollLeft.value - 150 && c.left <= scrollLeft.value + viewportWidth.value + 150),
  ).map(c => {
    const gap = c.left - end
    end = c.left + c.width
    return { ...c, gap }
  })
})

const rowKey = computed(() => {
  const ids = props.ids
  return (index: number) => ids[index]!
})

const virtualRows = useVirtualizer<HTMLElement, HTMLElement>(computed(() => {
  const ids = props.ids
  const editing = props.editing ? ids.indexOf(props.editing.lexemeId) : -1
  return {
    count: ids.length,
    getScrollElement: () => viewport.value ?? null,
    getItemKey: rowKey.value,
    estimateSize: () => rowHeight.value,
    paddingStart: headerHeight.value,
    scrollPaddingStart: headerHeight.value,
    overscan: 6,
    rangeExtractor(range: Parameters<typeof defaultRangeExtractor>[0]) {
      const indices = defaultRangeExtractor(range)
      if (editing >= 0 && !indices.includes(editing)) indices.push(editing)
      return indices
    },
  }
}))

function measureRow(el: unknown) {
  virtualRows.value.measureElement(el as HTMLElement | null)
}

const renderedRows = computed(() => virtualRows.value.getVirtualItems().map(({ index, size, start }) => {
  const id = props.ids[index]!
  return { id, index, size, start, row: rowMap.value.get(id) }
}))

function rowAt(offset: number) {
  return virtualRows.value.getVirtualItemForOffset(offset + headerHeight.value)?.index ?? 0
}

function rowTop(index: number) {
  return (virtualRows.value.measurementsCache[index]?.start ?? headerHeight.value) - headerHeight.value
}

const rowIndexMap = computed(() => new Map(props.ids.map((id, i) => [id, i])))
const colIndexMap = computed(() => new Map(props.columns.map((c, i) => [c.id, i])))
const inputPosition = computed(() => {
  const cell = props.selected
  const row = cell && rowIndexMap.value.get(cell.lexemeId)
  const index = cell && colIndexMap.value.get(cell.columnId)
  const column = index == null ? undefined : layout.value[index]
  const x = column?.left ?? scrollLeft.value
  const y = row == null ? scrollTop.value : rowTop(row)
  return {
    left: Math.max(scrollLeft.value + gutterWidth, Math.min(x, scrollLeft.value + viewportWidth.value - 8)) + 'px',
    top: Math.max(scrollTop.value + headerHeight.value, Math.min(y + headerHeight.value, scrollTop.value + viewportHeight.value - 24)) + 'px',
  }
})

const selectionSummary = computed(() => {
  if (!props.selected) return props.columns.find(c => c.id === headerId.value)?.label ?? ''
  const { lexemeId, columnId } = props.selected
  const row = rowMap.value.get(lexemeId)
  const cell = row?.cells[columnId]
  const lock = peerLock(lexemeId, columnId)
  const state = !row ? '載入中' : cell?.state === 'absent' ? '無此詞' : cell?.state === 'cleared' ? '已清空' : valueOf(cell) || '未填'
  return state + (lock ? '，' + (lock.name || '協作者') + ' 正在編輯' : '') + '，第 ' + ((rowIndexMap.value.get(lexemeId) ?? -1) + 1) + ' 行，' + (props.columns.find(c => c.id === columnId)?.label ?? '')
})

const domId = (address: CellAddress) => `fj-${address.lexemeId}-${address.columnId}`
const isSelected = (id: string, columnId: string) =>
  props.selected?.lexemeId === id && props.selected.columnId === columnId
const isEditing = (id: string, columnId: string) =>
  props.editing?.lexemeId === id && props.editing.columnId === columnId

const activeDescendantId = computed(() => {
  const sel = props.selected
  if (!sel) return undefined
  const mounted =
    renderedRows.value.some((r) => r.id === sel.lexemeId) &&
    renderedColumns.value.some((c) => c.column.id === sel.columnId)
  return mounted ? domId(sel) : undefined
})

const valueOf = (cell?: WorkspaceCell) => faanJyutCellInputValue(cell)
const displayValue = (cell: WorkspaceCell | undefined) => {
  if (cell?.state === 'cleared') return '∅'
  if (cell?.state === 'absent') return '—'
  const value = valueOf(cell)
  return value === '_' ? '—' : value
}

const peerLock = (id: string, columnId: string) => {
  const lock = props.locks?.[`${id}:${columnId}`]
  return lock && lock.sessionId !== props.sessionId ? lock : undefined
}

function presenceTitle(id: string, columnId: string) {
  const lock = peerLock(id, columnId)
  const names = remoteFor(id, columnId).map(p => p.name || p.displayName || '協作者')
  if (lock) names.unshift((lock.name || '協作者') + ' 持有編輯權')
  return names.length ? [rowMap.value.get(id)?.sourceKey, ...names].filter(Boolean).join('，') : ''
}
const visibleRange = computed(() => ({
  start: rowAt(scrollTop.value),
  end: rowAt(scrollTop.value + viewportHeight.value - headerHeight.value - 1) + 1,
}))

const remotePositions = computed(() => {
  const visibleIds = new Set(
    props.ids.slice(visibleRange.value.start, visibleRange.value.end + 1),
  )
  const positions = new Map<string, WorkspacePresence[]>()
  for (const person of props.people) {
    if (
      person.sessionId === props.sessionId ||
      !person.selected ||
      !visibleIds.has(person.selected.lexemeId)
    ) {
      continue
    }
    const key = `${person.selected.lexemeId}:${person.selected.columnId}`
    positions.set(key, [...(positions.get(key) || []), person])
  }
  return positions
})

const remoteFor = (id: string, columnId: string) =>
  remotePositions.value.get(`${id}:${columnId}`) || []

const personColor = (id: string) =>
  `hsl(${[...id].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 360, 0)} 65% 44%)`

function columnTitle(column: WorkspaceColumn) {
  const meta = resolveFaanjyutColumnMeta(column)
  if (column.sourceColumnLetter === 'I') return '行標記，問題詳情見此格備註'
  return [...new Set([column.sourceColumnLetter, column.label, column.fullName, column.rawLabel, ...meta.aliases].filter(Boolean))].join('，')
}

function columnPosition(item: LayoutColumn) {
  return {
    flex: '0 0 ' + item.width + 'px',
    left: item.frozen ? gutterWidth + item.before + 'px' : undefined,
    right: item.frozen ? item.after + 'px' : undefined,
  }
}

function headingStyle(item: LayoutColumn) {
  const { backgroundColor, color } = getColumnHeaderStyle(item.column, props.isDark)
  return {
    ...columnPosition(item),
    zIndex: item.frozen ? 22 : 1,
    backgroundColor,
    color,
  }
}

function cellStyle(item: LayoutColumn, row?: WorkspaceRow) {
  const cell = row?.cells[item.column.id]
  const value = valueOf(cell)
  const editingCell = row ? isEditing(row.id, item.column.id) : false
  const selectedCell = row ? isSelected(row.id, item.column.id) : false
  const zIndex = editingCell
    ? item.frozen
      ? 16
      : 14
    : selectedCell
      ? item.frozen
        ? 10
        : 5
      : item.frozen
        ? 6
        : 1

  const palette = getColumnCellStyle(
    item.column,
    cell?.state,
    value,
    props.isDark,
    props.display.darkEmpty,
  )

  return {
    ...columnPosition(item),
    zIndex,
    fontSize: densities[props.density].font + 'px',
    paddingInline: item.width < 65 ? '2px' : '4px',
    backgroundColor: palette.backgroundColor,
    color: palette.color,
    ...(palette.backgroundImage ? { backgroundImage: palette.backgroundImage } : {}),
  }
}

function editorStyle(column: LayoutColumn) {
  const desired = Math.max(column.width, column.column.sourceColumnLetter === 'CZ' ? 300 : 180)
  const width = Math.min(desired, Math.max(60, viewportWidth.value - gutterWidth - 4))
  const naturalX = column.left - scrollLeft.value
  const x = column.frozen
    ? Math.max(gutterWidth + column.before, Math.min(naturalX, viewportWidth.value - column.after - column.width))
    : naturalX
  const left = Math.max(gutterWidth - x, Math.min(0, viewportWidth.value - x - width - 2))
  return { width: width + 'px', left: left + 'px', minHeight: rowHeight.value + 'px' }
}

function fitEditor() {
  const el = editor.value[0]
  if (!el || !viewport.value || !el.parentElement) return
  const parent = el.parentElement.getBoundingClientRect()
  const bounds = viewport.value.getBoundingClientRect()
  const top = bounds.top + headerHeight.value
  if (parent.bottom < top || parent.top > bounds.bottom) return
  el.style.height = 'auto'
  const height = Math.min(240, bounds.bottom - top, Math.max(el.scrollHeight + 4, rowHeight.value))
  el.style.height = height + 'px'
  el.style.top = Math.max(top - parent.top, Math.min(0, bounds.bottom - parent.top - height - 2)) + 'px'
}

watch([() => props.editValue, viewportWidth, viewportHeight, scrollTop, scrollLeft, rowHeight], fitEditor, { flush: 'post' })

function valueAlignmentClass(column: WorkspaceColumn) {
  const letter = column.sourceColumnLetter
  if (letter === 'K' || letter === 'DQ' || letter === 'J') {
    return 'fj-val-headword jc-headword-rare-font'
  }
  if (letter === 'CZ') {
    return 'jc-headword-rare-font'
  }
  if (column.sourceRole === 'domestic' || column.sourceRole === 'external' || letter === 'A') {
    return 'fj-val-phonetic'
  }
  return ''
}

function cellClasses(
  id: string,
  column: WorkspaceColumn,
  row: WorkspaceRow | undefined,
  frozenCol: boolean,
  isLastFrozen: boolean,
) {
  const cell = row?.cells[column.id]
  return {
    'fj-grid-current': isSelected(id, column.id),
    'fj-grid-editing': isEditing(id, column.id),
    'fj-grid-pinned': frozenCol,
    'fj-grid-last-pinned': isLastFrozen,
    'fj-grid-loading': !row,
    'fj-cell-cleared': cell?.state === 'cleared',
    'fj-cell-search-hit': !!(row && props.isSearchHit?.(row, column)),
  }
}

async function selectInitialCell() {
  await nextTick()
  const lexemeId = props.ids[visibleRange.value.start]
  const columnId = props.columns[0]?.id
  if (!props.selected && !headerId.value && !props.rowTarget && lexemeId && columnId) emit('select', { lexemeId, columnId })
}

function focusGrid() {
  inputProxy.value?.focus({ preventScroll: true })
}

function beginCell(address: CellAddress, replacement?: string) {
  emit('begin', address, replacement)
}

function onCellPointerDown(event: PointerEvent, lexemeId: string, columnId: string) {
  if (event.button !== 0) return
  if (isEditing(lexemeId, columnId)) return
  event.preventDefault()
  if (composing.value && props.editing) {
    pendingSelect = { lexemeId, columnId }
    return
  }
  headerId.value = ''
  emit('select', { lexemeId, columnId })
  focusGrid()
}

function openRowMenu(id: string, event: KeyboardEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  emit('rowMenu', id, new MouseEvent('contextmenu', { clientX: rect.left, clientY: rect.bottom }))
}

function onCellContextMenu(lexemeId: string, columnId: string, event: MouseEvent) {
  if (!isSelected(lexemeId, columnId)) emit('select', { lexemeId, columnId })
  emit('cellMenu', { lexemeId, columnId }, event)
}

function selectHeader(columnId: string) {
  headerId.value = columnId
  if (props.selected || props.editing) emit('select', null)
}

function onColDragStart(columnId: string, event: DragEvent) {
  dragColumnId.value = columnId
  event.dataTransfer?.setData('text/plain', columnId)
}

function onColDrop(targetColumnId: string) {
  const sourceId = dragColumnId.value
  dragColumnId.value = null
  dragOverColumnId.value = null
  if (!sourceId || sourceId === targetColumnId) return
  const ids = props.columns.map((c) => c.id)
  emit('reorderColumns', reorderBefore(ids, sourceId, targetColumnId))
}

function showIndicator(value: string) {
  scrollingIndicator.value = value
  clearTimeout(scrollPillTimer)
  scrollPillTimer = setTimeout(() => { scrollingIndicator.value = '' }, 450)
}

function onScroll() {
  if (!viewport.value) return
  const dx = Math.abs(scrollLeft.value - viewport.value.scrollLeft)
  const dy = Math.abs(scrollTop.value - viewport.value.scrollTop)
  scrollLeft.value = viewport.value.scrollLeft
  if (dx >= 60 && dx > dy) {
    const visible = layout.value.filter(c => !c.frozen && c.left + c.width > scrollLeft.value + gutterWidth + c.before && c.left < scrollLeft.value + viewportWidth.value)
    if (visible.length) showIndicator(visible[0]!.column.label + ' — ' + visible.at(-1)!.column.label)
  }
  if (!dy) return
  scrollTop.value = viewport.value.scrollTop
  const rh = rowHeight.value
  const topIndex = rowAt(scrollTop.value)
  const topRow = props.ids[topIndex] ? rowMap.value.get(props.ids[topIndex]!) : undefined
  if (dy >= rh && dy >= dx && props.ids.length) {
    const label = topRow?.compositePronunciation?.display || topRow?.sourceKey || ''
    showIndicator('第 ' + (topIndex + 1) + ' / ' + props.ids.length.toLocaleString() + ' 行，' + label)
  }
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    if (!composing.value && props.ids.length) {
      emit('viewport', rowAt(scrollTop.value + (viewportHeight.value - headerHeight.value) / 2))
    }
  })
}

function scrollToRow(index: number) {
  if (!viewport.value) return
  virtualRows.value.scrollToIndex(index, { align: 'start' })
  onScroll()
}

function reveal(address: CellAddress) {
  const el = viewport.value
  if (!el) return
  const index = rowIndexMap.value.get(address.lexemeId)
  if (index === undefined) return
  const top = rowTop(index)
  const height = virtualRows.value.measurementsCache[index]?.size ?? rowHeight.value
  const available = el.clientHeight - headerHeight.value
  const readingLongRow = height > available && top <= el.scrollTop && top + height > el.scrollTop
  if (!readingLongRow && (top < el.scrollTop || top + height > el.scrollTop + available)) {
    el.scrollTop = top < el.scrollTop ? top : top + Math.min(height - available, 0)
  }
  const column = layout.value.find((c) => c.column.id === address.columnId)
  if (column && !column.frozen) {
    const min = column.left - gutterWidth - column.before
    const max = column.left + column.width + column.after - el.clientWidth
    if (el.scrollLeft > min) {
      el.scrollLeft = min
    } else if (el.scrollLeft < max) {
      el.scrollLeft = Math.min(min, max)
    }
  }
  onScroll()
}

const toast = useToast()
async function jumpEdge(dx: number, dy: number) {
  const origin = props.selected
  const ids = props.ids
  const cols = props.columns
  if (!origin) return
  let row = ids.indexOf(origin.lexemeId)
  let col = cols.findIndex(c => c.id === origin.columnId)
  if (row < 0 || col < 0) return
  let cache = rowMap.value
  let contiguous: boolean | undefined
  try {
    for (;;) {
      if (origin !== props.selected || ids !== props.ids || cols !== props.columns) return
      const nextRow = row + dy
      const nextCol = col + dx
      if (nextRow < 0 || nextRow >= ids.length || nextCol < 0 || nextCol >= cols.length) break
      if (!cache.has(ids[nextRow]!) || !cache.has(ids[row]!)) {
        const batch = dy < 0 ? ids.slice(Math.max(0, row - 119), row + 1) : ids.slice(row, row + (dy ? 120 : 1))
        cache = await readGridRows(batch, dy ? [origin.columnId] : cols.map(c => c.id), props.rows)
      }
      const filled = !!valueOf(cache.get(ids[nextRow]!)?.cells[cols[nextCol]!.id])
      contiguous ??= filled && !!valueOf(cache.get(ids[row]!)?.cells[cols[col]!.id])
      if (contiguous && !filled) break
      row = nextRow
      col = nextCol
      if (!contiguous && filled) break
    }
    if (origin === props.selected && ids === props.ids && cols === props.columns) {
      emit('select', { lexemeId: ids[row]!, columnId: cols[col]!.id })
    }
  } catch {
    toast.add({ title: '未能載入相鄰資料，請再試', color: 'warning' })
  }
}

function columnMenu(column: WorkspaceColumn, event: MouseEvent) {
  selectHeader(column.id)
  emit('columnMenu', column, event)
}

function columnKeyMenu(column: WorkspaceColumn, event: KeyboardEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  columnMenu(column, new MouseEvent('contextmenu', { clientX: rect.left, clientY: rect.bottom }))
}

function onGridKey(event: KeyboardEvent) {
  if (event.isComposing || composing.value) return
  const mod = event.ctrlKey || event.metaKey
  const key = event.key.toLowerCase()

  if (mod && key === 'z' && !event.shiftKey) {
    event.preventDefault()
    emit('undo')
    return
  }
  if ((mod && key === 'y') || (mod && event.shiftKey && key === 'z')) {
    event.preventDefault()
    emit('redo')
    return
  }
  if (mod && key === 'f') {
    event.preventDefault()
    emit('openSearch')
    return
  }
  if (mod && key === 'g') {
    event.preventDefault()
    emit('openJump')
    return
  }
  if (mod && key === 'k') {
    event.preventDefault()
    emit('openCommandPalette')
    return
  }
  if (mod && event.altKey && key === 'm' && props.selected) {
    event.preventDefault()
    emit('note', props.selected, false)
    return
  }
  if (mod && key === 'c' && props.selected) {
    event.preventDefault()
    emit('copy', props.selected)
    return
  }
  if (event.shiftKey && event.key === 'F10' && props.selected && event.altKey) {
    event.preventDefault()
    const rect = document.getElementById(domId(props.selected))?.getBoundingClientRect()
    emit('rowMenu', props.selected.lexemeId, new MouseEvent('contextmenu', { clientX: rect?.left, clientY: rect?.top }))
    return
  }
  if (event.shiftKey && event.key === 'F10' && props.selected) {
    event.preventDefault()
    const cellEl = document.getElementById(domId(props.selected))
    const rect = cellEl?.getBoundingClientRect()
    emit('cellMenu', props.selected, new MouseEvent('contextmenu', {
      clientX: rect ? rect.left + 12 : 120,
      clientY: rect ? rect.bottom : 120,
    }))
    return
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && props.selected && props.writeEnabled) {
    event.preventDefault()
    emit('batchEdit', [{ ...props.selected, value: '' }])
    return
  }
  if (mod && event.shiftKey && key === 'x' && props.selected && props.writeEnabled) {
    event.preventDefault()
    emit('batchEdit', [{ ...props.selected, value: '_' }])
    return
  }
  if (event.key === 'Home') {
    event.preventDefault()
    const cols = props.columns
    if (!cols.length || !props.ids.length) return
    const targetRow = mod ? props.ids[0]! : (props.selected?.lexemeId ?? props.ids[0]!)
    emit('select', { lexemeId: targetRow, columnId: cols[0]!.id })
    if (mod && viewport.value) {
      viewport.value.scrollLeft = 0
      scrollToRow(0)
    }
    return
  }
  if (event.key === 'End') {
    event.preventDefault()
    const cols = props.columns
    if (!cols.length || !props.ids.length) return
    const targetRow = mod ? props.ids[props.ids.length - 1]! : (props.selected?.lexemeId ?? props.ids[0]!)
    emit('select', { lexemeId: targetRow, columnId: cols[cols.length - 1]!.id })
    if (mod) scrollToRow(props.ids.length - 1)
    return
  }

  if ((event.key === 'PageUp' || event.key === 'PageDown') && props.selected) {
    event.preventDefault()
    const index = rowIndexMap.value.get(props.selected.lexemeId) ?? 0
    const step = event.key === 'PageUp' ? -1 : 1
    const next = rowAt(rowTop(index) + step * (viewportHeight.value - headerHeight.value))
    emit('navigate', 0, next === index ? step : next - index)
    return
  }
  const directions: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  }
  const direction = directions[event.key]
  if (direction) {
    event.preventDefault()
    if (mod && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      jumpEdge(direction[0], direction[1])
    } else {
      emit('navigate', direction[0], direction[1])
    }
    return
  }
  if ((event.key === 'Enter' || event.key === 'F2') && props.selected) {
    event.preventDefault()
    beginCell(props.selected)
    return
  }
  if (event.key === 'Tab') {
    const i = colIndexMap.value.get(props.selected?.columnId ?? '')
    if (i === undefined || (event.shiftKey ? i === 0 : i === props.columns.length - 1)) return
    event.preventDefault()
    emit('navigate', event.shiftKey ? -1 : 1, 0)
  }
}

function proxyInput(event: Event) {
  if (composing.value || (event as InputEvent).isComposing) return
  const el = event.target as HTMLTextAreaElement
  if (el.value && props.selected) beginCell(props.selected, el.value)
  el.value = ''
}

function endComposition(event: CompositionEvent) {
  composing.value = false
  proxyInput(event)
  onScroll()
}

function onProxyBlur() {
  composing.value = false
}

function proxyPaste(event: ClipboardEvent) {
  const text = event.clipboardData?.getData('text/plain') ?? ''
  if (!props.selected || !text) return
  event.preventDefault()
  const matrix = parseGridText(text)
  if (matrix.length > 1 || (matrix[0]?.length ?? 0) > 1) {
    emit('pasteMatrix', props.selected, matrix, text)
  } else {
    beginCell(props.selected, matrix[0]?.[0] ?? '')
  }
}

function matchesEditor(event: Event, lexemeId: string, columnId: string) {
  const element = event.currentTarget as HTMLInputElement | HTMLSelectElement
  return (
    isEditing(lexemeId, columnId) &&
    (element.dataset.editToken || '') === (props.editing?.token || '')
  )
}

function editorInput(event: Event, lexemeId: string, columnId: string) {
  if (matchesEditor(event, lexemeId, columnId)) {
    emit('input', (event.currentTarget as HTMLTextAreaElement).value)
  }
}

function onEditorKey(event: KeyboardEvent, lexemeId: string, columnId: string) {
  if (!matchesEditor(event, lexemeId, columnId)) return
  if (event.isComposing || composing.value) return
  if (event.key === 'Enter' && event.altKey) {
    event.preventDefault()
    const input = event.currentTarget as HTMLTextAreaElement
    input.setRangeText('\n', input.selectionStart, input.selectionEnd, 'end')
    emit('input', input.value)
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    emit('commit', event)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    emit('finish', true)
    void nextTick(focusGrid)
  } else if (event.key === 'Tab') {
    emit('editTab', event)
  }
}

function flushDeferredComposition(el?: HTMLTextAreaElement) {
  clearTimeout(compositionTimer)
  compositionTimer = undefined
  if (el && props.editing) {
    emit('input', el.value)
  }
  composing.value = false
  const next = pendingSelect
  pendingSelect = null
  compositionBlur = null
  emit('finish')
  onScroll()
  if (next) {
    emit('select', next)
    focusGrid()
  }
}

function editorBlur(event: FocusEvent, lexemeId: string, columnId: string) {
  if (!matchesEditor(event, lexemeId, columnId)) return
  rememberSelection(event, props.editing)
  const related = event.relatedTarget as HTMLElement | null
  if (related?.closest('.fj-formula-bar')) return
  if (composing.value) {
    const targetEl = event.currentTarget as HTMLTextAreaElement
    const token = props.editing?.token
    compositionBlur = { lexemeId, columnId, token }
    clearTimeout(compositionTimer)
    compositionTimer = setTimeout(() => {
      if (
        compositionBlur &&
        compositionBlur.lexemeId === lexemeId &&
        compositionBlur.columnId === columnId &&
        compositionBlur.token === props.editing?.token &&
        isEditing(lexemeId, columnId)
      ) {
        flushDeferredComposition(targetEl)
      }
    }, 0)
  } else {
    emit('finish')
  }
}

function editorCompositionEnd(
  event: CompositionEvent,
  lexemeId: string,
  columnId: string,
) {
  clearTimeout(compositionTimer)
  compositionTimer = undefined
  editorInput(event, lexemeId, columnId)
  composing.value = false
  onScroll()
  if (
    matchesEditor(event, lexemeId, columnId) &&
    (pendingSelect ||
      (compositionBlur &&
        compositionBlur.lexemeId === lexemeId &&
        compositionBlur.columnId === columnId &&
        compositionBlur.token === props.editing?.token))
  ) {
    const next = pendingSelect
    pendingSelect = null
    compositionBlur = null
    emit('finish')
    if (next) {
      emit('select', next)
      focusGrid()
    }
  } else {
    compositionBlur = null
  }
}

function startResize(event: PointerEvent, item: LayoutColumn) {
  const start = event.clientX
  const width = item.width
  const onMove = (next: PointerEvent) =>
    emit(
      'resize',
      item.column.id,
      Math.max(32, Math.min(640, width + next.clientX - start)),
    )
  const onEnd = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onEnd)
    window.removeEventListener('pointercancel', onEnd)
    resizeCleanup = undefined
  }
  resizeCleanup?.()
  resizeCleanup = onEnd
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onEnd, { once: true })
  window.addEventListener('pointercancel', onEnd, { once: true })
}

function clearCompositionState() {
  clearTimeout(compositionTimer)
  compositionTimer = undefined
  composing.value = false
  compositionBlur = null
  pendingSelect = null
}

watch([rowHeight, headerHeight, () => props.display.brief, () => layout.value.find(c => c.column.sourceColumnLetter === 'CZ')?.width], () => {
  const index = visibleRange.value.start
  virtualRows.value.measure()
  if (props.ids.length) scrollToRow(index)
})

watch(
  () => props.selected,
  (address) => {
    if (address) void nextTick(() => reveal(address))
  },
)

watch(
  () => props.editing,
  async (address, prev) => {
    if (
      !address ||
      address.lexemeId !== prev?.lexemeId ||
      address.columnId !== prev?.columnId ||
      address.token !== prev?.token
    ) {
      clearCompositionState()
    }
    if (!address) return
    reveal(address)
    await nextTick()
    fitEditor()
    const input = editor.value[0]
    if (document.activeElement?.matches('.fj-fb-input, .fj-fb-textarea')) return
    focusEditor(input, address)
  },
)

onMounted(() => {
  observer = new ResizeObserver(() => {
    cancelAnimationFrame(resizeRaf)
    resizeRaf = requestAnimationFrame(() => {
      if (!viewport.value) return
      const w = viewport.value.clientWidth
      const h = viewport.value.clientHeight
      if (w !== viewportWidth.value) viewportWidth.value = w
      if (h !== viewportHeight.value) viewportHeight.value = h
    })
  })
  if (viewport.value) observer.observe(viewport.value)
})

onDeactivated(() => {
  clearCompositionState()
})

onBeforeUnmount(() => {
  clearCompositionState()
  clearTimeout(scrollPillTimer)
  observer?.disconnect()
  cancelAnimationFrame(resizeRaf)
  cancelAnimationFrame(frame)
  resizeCleanup?.()
})

defineExpose({
  scrollToRow,
  visibleRange,
  suspended,
  scrollLeft,
  getOffset: () => scrollTop.value - rowTop(visibleRange.value.start),
  restoreScroll(x: number, offset: number) {
    if (!viewport.value) return
    viewport.value.scrollLeft = x
    viewport.value.scrollTop += offset
  },
  reveal,
  focusGrid,
  viewportWidth,
  getAnchor: () => props.ids[visibleRange.value.start],
})
</script>

<style scoped>
.fj-grid-number.fj-row-hit { color: var(--jc-accent); font-weight: 700; text-decoration: underline; }
.fj-comment-mark.resolved { color: #a8b1c0; }
.fj-grid {
  isolation: isolate;
  flex: 1;
  min-height: 0;
  overflow: auto;
  position: relative;
  background: var(--fj-surface-soft);
  border-top: 1px solid var(--fj-border);
  overscroll-behavior: contain;
  overflow-anchor: none;
  user-select: none;
}
.fj-grid-surface {
  position: relative;
}
.fj-grid-header-wrap {
  position: sticky;
  top: 0;
  z-index: 20;
}
.fj-grid-header {
  position: absolute;
  left: 0;
  height: 100%;
  display: flex;
  align-items: stretch;
}
.fj-grid-heading {
  position: relative;
  min-width: 0;
  top: 0;
  height: 100%;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 2px;
  padding: 0 3px;
  border-right: 1px solid var(--fj-grid-head-border);
  border-bottom: 2px solid var(--fj-grid-head-bottom);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}
.fj-grid-heading.fj-col-drag-over {
  box-shadow: inset 3px 0 0 var(--jc-accent);
}
.fj-heading-label small { display: block; height: 15px; line-height: 15px; font-size: 11px; font-weight: 500; font-variant-numeric: tabular-nums; }
.current-label > span { text-decoration: underline 2px; text-underline-offset: 2px; }
.fj-heading-label {
  flex: 1;
  min-width: 0;
  text-align: center;
}
.fj-grid-heading.fj-grid-active-heading {
  --cell-focus: inset 0 0 0 2px #101828, inset 0 0 0 4px white;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.fj-grid-row {
  position: absolute;
  left: 0;
  display: flex;
  align-items: stretch;
}
.fj-grid-cell {
  position: relative;
  min-width: 0;
  padding: 2px 5px;
  border-right: 1px solid var(--fj-grid-line);
  border-bottom: 1px solid var(--fj-grid-line);
  display: flex;
  align-items: center;
  font-size: 13px;
  line-height: 17px;
  cursor: cell;
}
.fj-grid-selected-row .fj-grid-cell::after {
  content: '';
  position: absolute;
  inset: 0;
  border-block: 1px solid color-mix(in srgb, currentColor 32%, transparent);
  pointer-events: none;
}
.fj-grid-pinned {
  position: sticky;
}
.fj-val-headword {
  justify-content: center;
  text-align: center;
  font-size: 15px;
  font-weight: 600;
}
.fj-val-phonetic {
  font-variant-numeric: tabular-nums;
}
.fj-grid-number {
  position: sticky;
  left: 0;
  flex: none;
  width: 44px;
  z-index: 12;
  display: flex;
  justify-content: center;
  align-items: center;
  background: var(--fj-surface);
  color: var(--fj-muted);
  font-size: 11px;
  border-right: 1px solid var(--fj-border);
  border-bottom: 1px solid var(--fj-hairline);
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.fj-grid-header-number {
  z-index: 25;
  cursor: default;
  font-weight: 700;
  border-bottom: 2px solid var(--fj-grid-head-bottom);
}
.fj-row-link-dot {
  position: absolute;
  right: 2px;
  top: 2px;
  width: 4px;
  height: 4px;
  background: var(--jc-accent);
}
.fj-grid-current {
  outline: 1px solid var(--fj-sel-outer);
  outline-offset: -1px;
  --cell-focus: inset 0 0 0 2px var(--fj-sel-inner);
}
.fj-grid-selected-row .fj-grid-number {
  color: var(--jc-accent);
  font-weight: 700;
  box-shadow: inset -2px 0 0 var(--jc-accent);
}
.fj-grid-last-pinned {
  --cell-pin: 2px 0 0 var(--fj-grid-shadow-pin);
}
.fj-cell-search-hit {
  --cell-hit: inset 0 0 0 3px #eab308;
}
.fj-grid-cell, .fj-grid-heading {
  box-shadow: var(--cell-focus, inset 0 0 transparent), var(--cell-hit, inset 0 0 transparent), var(--cell-pin, 0 0 transparent);
}
.fj-grid-editing {
  overflow: visible;
}
.fj-grid-editor.centered { text-align: center; }
.fj-grid-editor {
  position: absolute;
  top: 0;
  left: 0;
  box-sizing: border-box;
  padding: 4px 6px;
  margin: 0;
  border: 2px solid var(--jc-accent);
  outline: 1px solid var(--fj-sel-outer);
  background: var(--fj-editor-bg);
  color: var(--fj-ink);
  font: inherit;
  line-height: 1.4;
  resize: none;
  overflow: auto;
  box-shadow: var(--fj-editor-shadow);
  z-index: 30;
}
.fj-column-resizer {
  position: absolute;
  right: 0;
  top: 0;
  width: 7px;
  height: 100%;
  cursor: col-resize;
  z-index: 30;
  touch-action: none;
}
.fj-column-resizer:hover {
  background: var(--jc-accent);
}
.fj-pin {
  position: absolute;
  top: 0;
  right: 5px;
  line-height: 14px;
  font-size: 9px;
  opacity: 0;
  cursor: pointer;
  flex-shrink: 0;
}
.fj-grid-heading:hover .fj-pin,
.fj-pin:focus-visible {
  background: var(--fj-editor-bg);
  color: var(--fj-ink);
  opacity: 0.85;
}
.fj-badge-bottom-right {
  position: absolute;
  right: 10px;
  bottom: 1px;
  font-size: 10px;
  line-height: 1;
  padding: 1px 2px;
  background: #0f172a;
  color: #ffffff;
  pointer-events: none;
}
.fj-comment-mark {
  position: absolute;
  top: 0;
  right: 0;
  width: 16px;
  height: 16px;
  color: #fbbf24;
  cursor: pointer;
  z-index: 8;
}
.fj-comment-mark::before, .fj-comment-mark::after {
  content: '';
  position: absolute;
  top: 0;
  right: 0;
  border-left: 10px solid transparent;
  border-top: 10px solid #0f172a;
}
.fj-comment-mark::after {
  border-width: 7px 0 0 7px;
  border-top-color: currentColor;
}
.fj-error-mark {
  position: absolute;
  bottom: 0;
  left: 0;
  padding: 0 4px;
  line-height: 13px;
  font-size: 11px;
  font-weight: 700;
  background: #dc2626;
  color: #ffffff;
  z-index: 8;
}
.fj-lock {
  position: absolute;
  top: 0;
  left: 0;
  max-width: calc(100% - 15px);
  padding: 0 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #ffffff;
  background: #0f172a;
  font-size: 10px;
  line-height: 13px;
  pointer-events: none;
  z-index: 9;
}
.fj-remote-frame {
  position: absolute;
  inset: 0;
  border: 2px solid;
  pointer-events: none;
  z-index: 11;
}
.fj-remote-frame > span {
  position: absolute;
  top: -13px;
  right: -1px;
  padding: 0 3px;
  max-width: 90%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: white;
  font-size: 9px;
  line-height: 12px;
}
.fj-cell-skeleton {
  width: 70%;
  height: 12px;
  background: rgba(148, 163, 184, 0.25);
  animation: fj-pulse 1.2s ease-in-out infinite;
}
@keyframes fj-pulse {
  0%, 100% { opacity: 0.35; }
  50% { opacity: 0.75; }
}
.fj-scroll-pill {
  position: sticky;
  left: 12px;
  bottom: 12px;
  width: fit-content;
  max-width: 90%;
  margin-top: -30px;
  padding: 4px 10px;
  background: #0f172a;
  color: #ffffff;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  box-shadow: var(--jc-shadow-hard);
  pointer-events: none;
  z-index: 45;
}
.fj-input-proxy {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  padding: 0;
  resize: none;
  z-index: -1;
}
.fj-grid-empty {
  position: absolute;
  top: 64px;
  left: 20px;
  font-size: 14px;
  color: var(--fj-muted);
}
</style>
