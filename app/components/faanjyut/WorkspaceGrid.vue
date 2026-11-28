<template>
  <div
    ref="viewport"
    class="fj-grid"
    role="grid"
    :aria-rowcount="ids.length + 1"
    :aria-colcount="columns.length + 1"
    @scroll.passive="onScroll"
  >
    <textarea
      ref="inputProxy"
      class="fj-input-proxy"
      :tabindex="editing ? -1 : 0"
      :aria-activedescendant="activeDescendantId"
      aria-label="字表鍵盤輸入，Enter 編輯，方向鍵移動"
      @keydown="onGridKey"
      @input="proxyInput"
      @compositionstart="composing = true"
      @compositionend="endComposition"
      @blur="onProxyBlur"
      @paste="proxyPaste"
    />

    <div
      class="fj-grid-surface"
      :style="{
        width: `${totalWidth}px`,
        height: `${totalHeaderHeight + ids.length * rowHeight}px`,
      }"
    >
      <div
        class="fj-grid-header-wrap"
        :style="{ width: `${totalWidth}px`, height: `${totalHeaderHeight}px` }"
      >
        <div
          v-if="showGroupHeaders"
          class="fj-grid-group-row"
          :style="{ width: `${totalWidth}px` }"
        >
          <div class="fj-grid-number fj-grid-group-corner" />
          <div
            v-for="grp in headerGroups"
            :key="grp.key"
            class="fj-grid-group-cell"
            :class="{ 'fj-grid-pinned': grp.frozen }"
            :style="{
              left: `${grp.left}px`,
              width: `${grp.width}px`,
              zIndex: grp.frozen ? 23 : 2,
              ...(grp.frozen ? { position: 'sticky' } : {}),
            }"
          >
            <span class="truncate">{{ grp.label }}</span>
          </div>
        </div>

        <div
          role="row"
          class="fj-grid-header"
          :style="{
            top: `${showGroupHeaders ? groupHeaderHeight : 0}px`,
            width: `${totalWidth}px`,
          }"
        >
          <div
            role="columnheader"
            class="fj-grid-number fj-grid-header-number"
            title="行號"
          >
            行
          </div>
          <div
            v-for="item in renderedColumns"
            :key="item.column.id"
            role="columnheader"
            :aria-colindex="item.index + 2"
            class="fj-grid-heading"
            :class="{
              'fj-grid-pinned': item.frozen,
              'fj-grid-last-pinned': item.isLastFrozen,
              'fj-grid-active-heading': selected?.columnId === item.column.id,
              'fj-col-drag-over': dragOverColumnId === item.column.id,
            }"
            :style="headingStyle(item)"
            :title="item.column.fullName || item.column.label"
            draggable="true"
            @click="selectEntireColumn(item.column.id, $event)"
            @contextmenu.prevent.stop="emit('columnMenu', item.column, $event)"
            @dragstart="onColDragStart(item.column.id, $event)"
            @dragover.prevent="dragOverColumnId = item.column.id"
            @dragleave="() => { if (dragOverColumnId === item.column.id) dragOverColumnId = null }"
            @drop.prevent="onColDrop(item.column.id)"
            @dragend="dragColumnId = null; dragOverColumnId = null"
          >
            <span class="truncate fj-heading-label">{{ item.column.label }}</span>
            <button
              type="button"
              class="fj-pin"
              :class="{ active: item.frozen }"
              :aria-label="item.frozen ? '取消凍結' : '凍結此列'"
              :title="item.frozen ? '取消凍結' : '凍結此列'"
              tabindex="-1"
              @click.stop="emit('toggleFreeze', item.column.id)"
            >
              {{ item.frozen ? '◆' : '◇' }}
            </button>
            <span
              class="fj-column-resizer"
              role="separator"
              tabindex="-1"
              aria-orientation="vertical"
              :aria-label="`調整${item.column.label}列寬`"
              @pointerdown.prevent.stop="startResize($event, item)"
              @dblclick.stop="
                emit('resize', item.column.id, defaultWidth(item.column))
              "
            />
          </div>
        </div>
      </div>

      <div
        v-for="item in renderedRows"
        :key="item.id"
        role="row"
        :aria-rowindex="item.index + 2"
        class="fj-grid-row"
        :class="{ 'fj-grid-selected-row': selected?.lexemeId === item.id }"
        :style="{
          top: `${totalHeaderHeight + item.index * rowHeight}px`,
          height: `${rowHeight}px`,
          width: `${totalWidth}px`,
        }"
      >
        <button
          type="button"
          role="rowheader"
          class="fj-grid-number"
          :aria-label="`第 ${item.index + 1} 行`"
          :title="item.row?.sourceKey || item.id"
          tabindex="-1"
          @click="selectEntireRow(item.id, $event)"
          @contextmenu.prevent.stop="emit('rowMenu', item.id, $event)"
        >
          <span>{{ item.index + 1 }}</span>
          <span
            v-if="item.row?.links?.length"
            class="fj-row-link-dot"
            :title="`含 ${item.row.links.length} 條關聯詞條`"
          />
        </button>

        <div
          v-for="column in renderedColumns"
          :id="domId({ lexemeId: item.id, columnId: column.column.id })"
          :key="column.column.id"
          role="gridcell"
          :aria-colindex="column.index + 2"
          :aria-selected="isSelected(item.id, column.column.id)"
          :aria-readonly="
            !column.column.canEdit ||
            !writeEnabled ||
            !!peerLock(item.id, column.column.id)
          "
          class="fj-grid-cell"
          :class="cellClasses(item.id, column.column, item.row, column.frozen, column.isLastFrozen)"
          :style="cellStyle(column, item.row)"
          @pointerdown="onCellPointerDown($event, item.id, column.column.id)"
          @pointerenter="onCellPointerEnter(item.id, column.column.id)"
          @dblclick="
            beginCell({ lexemeId: item.id, columnId: column.column.id })
          "
          @contextmenu.prevent.stop="
            onCellContextMenu(item.id, column.column.id, $event)
          "
          @mouseenter="schedulePeek(item.row, column.column, $event)"
          @mouseleave="clearPeek"
        >
          <template v-if="isEditing(item.id, column.column.id)">
            <textarea
              ref="editor"
              class="fj-grid-editor"
              :data-edit-token="editing?.token"
              :value="editValue"
              :aria-label="column.column.label"
              :style="editorStyle(column)"
              spellcheck="false"
              @input="editorInput($event, item.id, column.column.id)"
              @keydown="onEditorKey($event, item.id, column.column.id)"
              @compositionstart="composing = true"
              @compositionend="
                editorCompositionEnd($event, item.id, column.column.id)
              "
              @blur="editorBlur($event, item.id, column.column.id)"
            />
          </template>
          <template v-else>
            <div v-if="!item.row" class="fj-cell-skeleton" />
            <span
              v-else
              class="fj-grid-value"
              :class="valueAlignmentClass(column.column)"
              :style="{ maxHeight: `${Math.max(18, rowHeight - 6)}px` }"
            >
              <template v-if="column.column.sourceColumnLetter === 'CZ'">
                <span
                  v-for="sense in definitionSenses(item.row.cells[column.column.id])"
                  :key="sense.key"
                  class="fj-sense"
                >{{ sense.text }}</span>
              </template>
              <template v-else>{{
                displayValue(item.row.cells[column.column.id])
              }}</template>
            </span>

            <span
              v-if="pending[`${item.id}:${column.column.id}`]"
              class="fj-badge-bottom-right fj-badge-saving"
              title="正在儲存"
            >↻</span>

            <button
              v-if="item.row?.cells[column.column.id]?.commentCount"
              type="button"
              class="fj-comment-mark"
              tabindex="-1"
              :aria-label="`${item.row.cells[column.column.id]?.commentCount} 則批註`"
              :title="`${item.row.cells[column.column.id]?.commentCount} 則批註`"
              @click.stop="
                emit('comments', {
                  lexemeId: item.id,
                  columnId: column.column.id,
                })
              "
            >
              ◥
            </button>

            <span
              v-if="drafts[`${item.id}:${column.column.id}`]?.error"
              class="fj-error-mark"
              :title="drafts[`${item.id}:${column.column.id}`]?.error"
            >!</span>

            <span
              v-if="isFillHandleCell(item.id, column.column.id)"
              class="fj-fill-handle"
              title="向下拖曳批量填充"
              @pointerdown.stop.prevent="startFillDrag(item.id, column.column.id)"
            />
          </template>

          <span
            v-if="peerLock(item.id, column.column.id)"
            class="fj-lock"
            :title="`${peerLock(item.id, column.column.id)?.name || '協作者'}正在編輯`"
          >{{ peerLock(item.id, column.column.id)?.name || '鎖定' }}</span>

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
                    `${p.name || p.displayName || '協作者'}${p.editing?.lexemeId === item.id && p.editing?.columnId === column.column.id ? ' · 編輯中' : ''}`,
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
            >{{ remoteFor(item.id, column.column.id)[0]?.name || '協作者' }}{{
              remoteFor(item.id, column.column.id).length > 1
                ? ` +${remoteFor(item.id, column.column.id).length - 1}`
                : ''
            }}</span>
          </span>
        </div>
      </div>
    </div>

    <div v-if="!ids.length" class="fj-grid-empty">
      {{ loading ? '載入中…' : '沒有符合條件的詞條' }}
    </div>

    <div v-if="scrollingIndicator" class="fj-scroll-pill">
      {{ scrollingIndicator }}
    </div>

    <Teleport to="body">
      <div
        v-if="hoverPeek"
        class="fj-hover-peek"
        :style="{ left: `${hoverPeek.x}px`, top: `${hoverPeek.y}px` }"
      >
        <div class="fj-hover-peek-title">{{ hoverPeek.title }}</div>
        <ol v-if="hoverPeek.senses?.length" class="fj-hover-peek-list">
          <li v-for="s in hoverPeek.senses" :key="s.index" :value="s.index">
            {{ s.index }}. {{ s.text }}
          </li>
        </ol>
        <pre v-else class="fj-hover-peek-body">{{ hoverPeek.text }}</pre>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import type {
  CellAddress,
  CellDraft,
  CellRange,
  WorkspaceCell,
  WorkspaceColumn,
  WorkspaceDensity,
  WorkspacePresence,
  WorkspaceRow,
} from '~/types/faanjyut-workspace'
import { parseFaanjyutSenses } from '~shared/faanjyut-senses'
import { resolveFaanjyutColumnMeta } from '~shared/faanjyut-groups'
import { faanJyutCellInputValue } from '~/utils/faanjyutFormat'
import { getColumnCellStyle, getColumnHeaderStyle } from '~/utils/faanjyutColor'

type LayoutColumn = {
  column: WorkspaceColumn
  index: number
  left: number
  width: number
  frozen: boolean
  isLastFrozen: boolean
}

const props = defineProps<{
  ids: string[]
  rows: WorkspaceRow[]
  columns: WorkspaceColumn[]
  widths: Record<string, number>
  frozenColumnIds: string[]
  selected: CellAddress | null
  selectionRange: CellRange | null
  editing: (CellAddress & { token?: string }) | null
  editValue: string
  pending: Record<string, boolean>
  drafts: Record<string, CellDraft>
  people: WorkspacePresence[]
  locks?: Record<string, { sessionId: string; name?: string }>
  sessionId: string
  acquiring: string | null
  writeEnabled: boolean
  loading: boolean
  density: WorkspaceDensity
  showGroupHeaders: boolean
  isDark: boolean
  isSearchHit?: (row: WorkspaceRow, column: WorkspaceColumn) => boolean
}>()

const emit = defineEmits<{
  viewport: [index: number]
  select: [address: CellAddress, extendRange?: boolean]
  setRange: [range: CellRange | null]
  begin: [address: CellAddress, replacement?: string]
  input: [value: string]
  finish: [cancel?: boolean]
  navigate: [dx: number, dy: number, edit?: boolean, extendRange?: boolean]
  undo: []
  redo: []
  resize: [id: string, width: number]
  reorderColumns: [columnIds: string[]]
  columnMenu: [column: WorkspaceColumn, event: MouseEvent]
  cellMenu: [address: CellAddress, event: MouseEvent]
  rowMenu: [id: string, event: MouseEvent]
  toggleFreeze: [id: string]
  comments: [address: CellAddress]
  copy: [address: CellAddress]
  pasteMatrix: [start: CellAddress, matrix: string[][]]
  batchEdit: [items: Array<{ lexemeId: string; columnId: string; value: string }>]
  openSearch: []
  openJump: []
  openCommandPalette: []
}>()

const viewport = ref<HTMLElement>()
const inputProxy = ref<HTMLTextAreaElement>()
const editor = ref<Array<HTMLTextAreaElement>>([])
const scrollTop = ref(0)
const scrollLeft = ref(0)
const viewportWidth = ref(1000)
const viewportHeight = ref(600)
const composing = ref(false)
const dragSelecting = ref(false)
const fillDragColumnId = ref<string | null>(null)
const fillTargetLexemeId = ref<string | null>(null)
const dragColumnId = ref<string | null>(null)
const dragOverColumnId = ref<string | null>(null)
const scrollingIndicator = ref('')
const hoverPeek = ref<{
  x: number
  y: number
  title: string
  text: string
  senses?: Array<{ index: number; text: string }>
} | null>(null)

const headerHeight = 32
const groupHeaderHeight = 20
const gutterWidth = 44

const rowHeight = computed(() => {
  switch (props.density) {
    case 'ultra':
      return 32
    case 'compact':
      return 38
    case 'comfortable':
      return 68
    default:
      return 44
  }
})

const totalHeaderHeight = computed(() =>
  props.showGroupHeaders ? headerHeight + groupHeaderHeight : headerHeight,
)

let observer: ResizeObserver | undefined
let resizeRaf = 0
let frame = 0
let resizeCleanup: (() => void) | undefined
let compositionTimer: ReturnType<typeof setTimeout> | undefined
let scrollPillTimer: ReturnType<typeof setTimeout> | undefined
let peekTimer: ReturnType<typeof setTimeout> | undefined
let pendingSelect: CellAddress | null = null
let compositionBlur: {
  lexemeId: string
  columnId: string
  token?: string
} | null = null

const rowMap = computed(() => new Map(props.rows.map((row) => [row.id, row])))
const defaultWidth = (column: WorkspaceColumn) =>
  column.sourceColumnLetter === 'CZ'
    ? 260
    : column.sourceColumnLetter === 'K'
      ? 64
      : column.sourceColumnLetter === 'A'
        ? 86
        : 102

const rawFrozenSet = computed(() => new Set(props.frozenColumnIds))

const orderedColumns = computed(() => {
  const frozenCols = props.columns.filter((c) => rawFrozenSet.value.has(c.id))
  const normalCols = props.columns.filter((c) => !rawFrozenSet.value.has(c.id))
  return [...frozenCols, ...normalCols]
})

const effectiveFrozenSet = computed(() => {
  const set = new Set<string>()
  let used = gutterWidth
  const frozenCandidates = orderedColumns.value.filter((c) => rawFrozenSet.value.has(c.id))
  for (let i = 0; i < frozenCandidates.length; i++) {
    const col = frozenCandidates[i]!
    const w = props.widths[col.id] || defaultWidth(col)
    const remainingUnfrozenReserve = i < orderedColumns.value.length - 1 ? 80 : 0
    if (used + w + remainingUnfrozenReserve <= viewportWidth.value || i === 0) {
      if (used + w <= viewportWidth.value - 40) {
        set.add(col.id)
        used += w
      } else {
        break
      }
    } else {
      break
    }
  }
  return set
})

const layout = computed<LayoutColumn[]>(() => {
  let left = gutterWidth
  const frozenSet = effectiveFrozenSet.value
  const frozenList = orderedColumns.value.filter((c) => frozenSet.has(c.id))
  const lastFrozenId = frozenList[frozenList.length - 1]?.id
  return orderedColumns.value.map((column, index) => {
    const width = props.widths[column.id] || defaultWidth(column)
    const frozen = frozenSet.has(column.id)
    const item: LayoutColumn = {
      column,
      index,
      left,
      width,
      frozen,
      isLastFrozen: frozen && column.id === lastFrozenId,
    }
    left += width
    return item
  })
})

const totalWidth = computed(() =>
  Math.max(
    viewportWidth.value,
    gutterWidth + layout.value.reduce((sum, c) => sum + c.width, 0),
  ),
)

const leftPinnedWidth = computed(() =>
  layout.value.filter((c) => c.frozen).reduce((sum, c) => sum + c.width, 0),
)

const renderedColumns = computed(() =>
  layout.value.filter(
    (c) =>
      c.frozen ||
      c.column.id === props.editing?.columnId ||
      (c.left + c.width >= scrollLeft.value + gutterWidth + leftPinnedWidth.value - 150 &&
        c.left <= scrollLeft.value + viewportWidth.value + 150),
  ),
)

const headerGroups = computed(() => {
  const groups: Array<{
    key: string
    label: string
    left: number
    width: number
    frozen: boolean
  }> = []
  for (const item of renderedColumns.value) {
    const subGroup = resolveFaanjyutColumnMeta(item.column).subGroup
    const prev = groups[groups.length - 1]
    if (prev && prev.label === subGroup && prev.frozen === item.frozen && Math.abs(prev.left + prev.width - item.left) < 1) {
      prev.width += item.width
    } else {
      groups.push({
        key: `${subGroup}:${item.index}`,
        label: subGroup,
        left: item.left,
        width: item.width,
        frozen: item.frozen,
      })
    }
  }
  return groups
})

const renderedRows = computed(() => {
  const rh = rowHeight.value
  const start = Math.max(0, Math.floor(scrollTop.value / rh) - 5)
  const end = Math.min(
    props.ids.length,
    start + Math.min(120, Math.ceil(viewportHeight.value / rh) + 12),
  )
  const result = props.ids.slice(start, end).map((id, offset) => ({
    id,
    index: start + offset,
    row: rowMap.value.get(id),
  }))
  if (
    props.editing &&
    !result.some((row) => row.id === props.editing?.lexemeId)
  ) {
    const index = props.ids.indexOf(props.editing.lexemeId)
    if (index >= 0) {
      result.push({
        id: props.editing.lexemeId,
        index,
        row: rowMap.value.get(props.editing.lexemeId),
      })
    }
  }
  return result
})

const rangeBounds = computed(() => {
  const range = props.selectionRange
  if (!range) return null
  const r1 = props.ids.indexOf(range.anchor.lexemeId)
  const r2 = props.ids.indexOf(range.focus.lexemeId)
  const c1 = orderedColumns.value.findIndex((c) => c.id === range.anchor.columnId)
  const c2 = orderedColumns.value.findIndex((c) => c.id === range.focus.columnId)
  if (r1 < 0 || r2 < 0 || c1 < 0 || c2 < 0) return null
  return {
    rMin: Math.min(r1, r2),
    rMax: Math.max(r1, r2),
    cMin: Math.min(c1, c2),
    cMax: Math.max(c1, c2),
  }
})

const rowIndexMap = computed(() => new Map(props.ids.map((id, i) => [id, i])))
const colIndexMap = computed(() => new Map(orderedColumns.value.map((c, i) => [c.id, i])))

function isInSelectionRange(lexemeId: string, columnId: string): boolean {
  const b = rangeBounds.value
  if (!b) return false
  const r = rowIndexMap.value.get(lexemeId)
  const c = colIndexMap.value.get(columnId)
  if (r === undefined || c === undefined) return false
  return r >= b.rMin && r <= b.rMax && c >= b.cMin && c <= b.cMax
}

function isFillHandleCell(lexemeId: string, columnId: string): boolean {
  if (!props.writeEnabled || props.editing) return false
  const b = rangeBounds.value
  if (b) {
    return (
      rowIndexMap.value.get(lexemeId) === b.rMax &&
      colIndexMap.value.get(columnId) === b.cMax &&
      !!orderedColumns.value[b.cMax]?.canEdit
    )
  }
  return (
    isSelected(lexemeId, columnId) &&
    !!props.columns.find((c) => c.id === columnId)?.canEdit
  )
}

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

const definitionSenses = (cell?: WorkspaceCell) => {
  const value = valueOf(cell)
  if (!value || value === '_') return []
  const senses = parseFaanjyutSenses(value).senses
  const numbered = senses.length > 1 || /\{\d+\}/.test(value)
  return senses.map((sense, index) => ({
    key: index,
    text: `${numbered ? `${sense.index}. ` : ''}${sense.text}`,
  }))
}

const peerLock = (id: string, columnId: string) => {
  const lock = props.locks?.[`${id}:${columnId}`]
  return lock && lock.sessionId !== props.sessionId ? lock : undefined
}

const visibleRange = computed(() => {
  const rh = rowHeight.value
  return {
    start: Math.floor(scrollTop.value / rh),
    end: Math.ceil((scrollTop.value + viewportHeight.value - totalHeaderHeight.value) / rh),
  }
})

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

function headingStyle(item: LayoutColumn) {
  const { backgroundColor, color } = getColumnHeaderStyle(item.column, props.isDark)
  return {
    left: `${item.left}px`,
    width: `${item.width}px`,
    zIndex: item.frozen ? 22 : 1,
    ...(item.frozen ? { position: 'sticky' as const } : {}),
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
  )

  return {
    left: `${item.left}px`,
    width: `${item.width}px`,
    zIndex,
    ...(item.frozen ? { position: 'sticky' as const } : {}),
    backgroundColor: palette.backgroundColor,
    color: palette.color,
    ...(palette.backgroundImage ? { backgroundImage: palette.backgroundImage } : {}),
  }
}

function editorStyle(column: LayoutColumn) {
  const minW = Math.max(column.width, column.column.sourceColumnLetter === 'CZ' ? 300 : 180)
  return {
    minWidth: `${minW}px`,
    minHeight: `${rowHeight.value}px`,
  }
}

function valueAlignmentClass(column: WorkspaceColumn) {
  const letter = column.sourceColumnLetter
  if (letter === 'K' || letter === 'DQ' || letter === 'J') {
    return 'fj-val-headword jc-headword-rare-font'
  }
  if (letter === 'CZ') {
    return 'fj-val-left jc-headword-rare-font'
  }
  if (column.sourceRole === 'domestic' || column.sourceRole === 'external' || letter === 'A') {
    return 'fj-val-phonetic'
  }
  return 'fj-val-left'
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
    'fj-grid-in-range': isInSelectionRange(id, column.id),
    'fj-grid-editing': isEditing(id, column.id),
    'fj-grid-pinned': frozenCol,
    'fj-grid-last-pinned': isLastFrozen,
    'fj-grid-loading': !row,
    'fj-cell-cleared': cell?.state === 'cleared',
    'fj-cell-search-hit': !!(row && props.isSearchHit?.(row, column)),
    'fj-fill-preview':
      !!fillDragColumnId.value &&
      fillDragColumnId.value === column.id &&
      fillTargetLexemeId.value === id,
  }
}

function focusGrid() {
  inputProxy.value?.focus({ preventScroll: true })
}

function beginCell(address: CellAddress, replacement?: string) {
  if (
    !props.writeEnabled ||
    !props.columns.find((column) => column.id === address.columnId)?.canEdit ||
    peerLock(address.lexemeId, address.columnId)
  ) {
    return
  }
  emit('begin', address, replacement)
}

function onCellPointerDown(event: PointerEvent, lexemeId: string, columnId: string) {
  if (event.button !== 0) return
  if (isEditing(lexemeId, columnId)) return
  if (composing.value && props.editing) {
    pendingSelect = { lexemeId, columnId }
    return
  }
  clearPeek()
  emit('select', { lexemeId, columnId }, event.shiftKey)
  if (!event.shiftKey) {
    dragSelecting.value = true
    const stopDrag = () => {
      dragSelecting.value = false
      window.removeEventListener('pointerup', stopDrag)
    }
    window.addEventListener('pointerup', stopDrag, { once: true })
  }
  focusGrid()
}

function onCellPointerEnter(lexemeId: string, columnId: string) {
  if (fillDragColumnId.value === columnId) {
    fillTargetLexemeId.value = lexemeId
    return
  }
  if (!dragSelecting.value || !props.selected) return
  emit('setRange', {
    anchor: props.selectionRange?.anchor ?? props.selected,
    focus: { lexemeId, columnId },
  })
}

function startFillDrag(lexemeId: string, columnId: string) {
  fillDragColumnId.value = columnId
  fillTargetLexemeId.value = lexemeId
  const onEnd = () => {
    const startId = props.selected?.lexemeId
    const endId = fillTargetLexemeId.value
    fillDragColumnId.value = null
    fillTargetLexemeId.value = null
    window.removeEventListener('pointerup', onEnd)
    if (!startId || !endId || startId === endId) return
    const r1 = props.ids.indexOf(startId)
    const r2 = props.ids.indexOf(endId)
    if (r1 < 0 || r2 < 0) return
    const srcCell = rowMap.value.get(startId)?.cells[columnId]
    const fillVal = valueOf(srcCell)
    const minR = Math.min(r1, r2)
    const maxR = Math.max(r1, r2)
    const items: Array<{ lexemeId: string; columnId: string; value: string }> = []
    for (let r = minR; r <= maxR; r++) {
      const targetId = props.ids[r]!
      if (targetId !== startId) {
        items.push({ lexemeId: targetId, columnId, value: fillVal })
      }
    }
    if (items.length) emit('batchEdit', items)
  }
  window.addEventListener('pointerup', onEnd, { once: true })
}

function onCellContextMenu(lexemeId: string, columnId: string, event: MouseEvent) {
  if (!isInSelectionRange(lexemeId, columnId) && !isSelected(lexemeId, columnId)) {
    emit('select', { lexemeId, columnId }, false)
  }
  emit('cellMenu', { lexemeId, columnId }, event)
}

function selectEntireRow(lexemeId: string, event: MouseEvent) {
  if (!orderedColumns.value.length) return
  const firstCol = orderedColumns.value[0]!.id
  const lastCol = orderedColumns.value[orderedColumns.value.length - 1]!.id
  emit('select', { lexemeId, columnId: firstCol }, false)
  emit('setRange', {
    anchor: { lexemeId, columnId: firstCol },
    focus: { lexemeId, columnId: lastCol },
  })
  if (event.shiftKey) return
  focusGrid()
}

function selectEntireColumn(columnId: string, event: MouseEvent) {
  if ((event.target as HTMLElement).closest('.fj-pin, .fj-column-resizer')) return
  if (!props.ids.length) return
  const firstRow = props.ids[0]!
  const lastRow = props.ids[props.ids.length - 1]!
  emit('select', { lexemeId: firstRow, columnId }, false)
  emit('setRange', {
    anchor: { lexemeId: firstRow, columnId },
    focus: { lexemeId: lastRow, columnId },
  })
  focusGrid()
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
  const from = ids.indexOf(sourceId)
  const to = ids.indexOf(targetColumnId)
  if (from < 0 || to < 0) return
  ids.splice(from, 1)
  ids.splice(to, 0, sourceId)
  emit('reorderColumns', ids)
}

function schedulePeek(row: WorkspaceRow | undefined, column: WorkspaceColumn, event: MouseEvent) {
  clearPeek()
  if (!row || props.editing) return
  const cell = row.cells[column.id]
  const val = valueOf(cell)
  if (!val || val === '_') return
  const isLong = val.length > 28 || val.includes('\n') || column.sourceColumnLetter === 'CZ'
  if (!isLong) return
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  peekTimer = setTimeout(() => {
    const parsed =
      column.sourceColumnLetter === 'CZ' ? parseFaanjyutSenses(val).senses : undefined
    hoverPeek.value = {
      x: Math.min(rect.left, window.innerWidth - 380),
      y: Math.min(rect.bottom + 4, window.innerHeight - 240),
      title: `${row.representativeChar?.display || row.sourceKey || ''} · ${column.label}`,
      text: val,
      senses: parsed && parsed.length > 1 ? parsed : undefined,
    }
  }, 380)
}

function clearPeek() {
  clearTimeout(peekTimer)
  peekTimer = undefined
  hoverPeek.value = null
}

function hasNextEditable(direction: number) {
  const cols = orderedColumns.value
  if (
    !props.writeEnabled ||
    !props.selected ||
    !cols.some((column) => column.canEdit)
  ) {
    return false
  }
  const row = props.ids.indexOf(props.selected.lexemeId)
  const column = cols.findIndex((item) => item.id === props.selected?.columnId)
  if (row < 0 || column < 0) return false
  for (
    let position = row * cols.length + column + direction;
    position >= 0 && position < props.ids.length * cols.length;
    position += direction
  ) {
    const candidate = cols[position % cols.length]!
    if (
      candidate.canEdit &&
      !peerLock(
        props.ids[Math.floor(position / cols.length)]!,
        candidate.id,
      )
    ) {
      return true
    }
  }
  return false
}

function onScroll() {
  if (!viewport.value) return
  clearPeek()
  scrollTop.value = viewport.value.scrollTop
  scrollLeft.value = viewport.value.scrollLeft
  const rh = rowHeight.value
  const topIndex = Math.max(0, Math.min(props.ids.length - 1, Math.floor(scrollTop.value / rh)))
  const topRow = props.ids[topIndex] ? rowMap.value.get(props.ids[topIndex]!) : undefined
  if (props.ids.length > 0) {
    const label = topRow?.representativeChar?.display || topRow?.sourceKey || ''
    scrollingIndicator.value = `第 ${topIndex + 1} / ${props.ids.length.toLocaleString()} 行${label ? ` · ${label}` : ''}`
    clearTimeout(scrollPillTimer)
    scrollPillTimer = setTimeout(() => {
      scrollingIndicator.value = ''
    }, 900)
  }
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    if (!composing.value) {
      emit(
        'viewport',
        Math.min(
          props.ids.length - 1,
          Math.max(
            0,
            Math.floor(
              (scrollTop.value + (viewportHeight.value - totalHeaderHeight.value) / 2) /
                rh,
            ),
          ),
        ),
      )
    }
  })
}

function scrollToRow(index: number) {
  if (!viewport.value) return
  viewport.value.scrollTop = Math.max(0, index * rowHeight.value)
  onScroll()
}

function reveal(address: CellAddress) {
  const el = viewport.value
  if (!el) return
  const rh = rowHeight.value
  const th = totalHeaderHeight.value
  const index = props.ids.indexOf(address.lexemeId)
  if (index < 0) return
  if (index * rh < el.scrollTop) el.scrollTop = index * rh
  else if ((index + 1) * rh > el.scrollTop + el.clientHeight - th) {
    el.scrollTop = (index + 1) * rh - el.clientHeight + th
  }
  const column = layout.value.find((c) => c.column.id === address.columnId)
  if (column && !column.frozen) {
    const pinned = leftPinnedWidth.value
    if (column.left < el.scrollLeft + gutterWidth + pinned) {
      el.scrollLeft = column.left - gutterWidth - pinned
    } else if (column.left + column.width > el.scrollLeft + el.clientWidth) {
      el.scrollLeft = column.left + column.width - el.clientWidth
    }
  }
  onScroll()
}

function jumpEdge(dx: number, dy: number, extendRange = false) {
  const cols = orderedColumns.value
  const ids = props.ids
  if (!cols.length || !ids.length || !props.selected) return
  let r = ids.indexOf(props.selected.lexemeId)
  let c = cols.findIndex((col) => col.id === props.selected?.columnId)
  if (r < 0 || c < 0) return
  if (dx !== 0) {
    const row = rowMap.value.get(ids[r]!)
    const startFilled = !!valueOf(row?.cells[cols[c]!.id])
    let nextC = c + dx
    while (nextC >= 0 && nextC < cols.length) {
      const filled = !!valueOf(row?.cells[cols[nextC]!.id])
      if (startFilled && !filled) break
      if (!startFilled && filled) {
        c = nextC
        break
      }
      c = nextC
      nextC += dx
    }
  } else if (dy !== 0) {
    const colId = cols[c]!.id
    const startFilled = !!valueOf(rowMap.value.get(ids[r]!)?.cells[colId])
    let nextR = r + dy
    while (nextR >= 0 && nextR < ids.length) {
      const row = rowMap.value.get(ids[nextR]!)
      if (!row) {
        r = nextR
        break
      }
      const filled = !!valueOf(row.cells[colId])
      if (startFilled && !filled) break
      if (!startFilled && filled) {
        r = nextR
        break
      }
      r = nextR
      nextR += dy
    }
  }
  emit('select', { lexemeId: ids[r]!, columnId: cols[c]!.id }, extendRange)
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
  if (mod && key === 'c' && props.selected) {
    event.preventDefault()
    emit('copy', props.selected)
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
  if (event.key === 'Escape') {
    if (props.selectionRange) {
      event.preventDefault()
      emit('setRange', null)
    }
    return
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && props.selected && props.writeEnabled) {
    event.preventDefault()
    const targets = getRangeOrSelectedTargets(event.shiftKey ? '_' : '')
    if (targets.length) emit('batchEdit', targets)
    return
  }
  if (mod && event.shiftKey && key === 'x' && props.selected && props.writeEnabled) {
    event.preventDefault()
    const targets = getRangeOrSelectedTargets('_')
    if (targets.length) emit('batchEdit', targets)
    return
  }
  if (event.key === 'Home') {
    event.preventDefault()
    const cols = orderedColumns.value
    if (!cols.length || !props.ids.length) return
    const targetRow = mod ? props.ids[0]! : (props.selected?.lexemeId ?? props.ids[0]!)
    emit('select', { lexemeId: targetRow, columnId: cols[0]!.id }, event.shiftKey)
    if (mod) scrollToRow(0)
    return
  }
  if (event.key === 'End') {
    event.preventDefault()
    const cols = orderedColumns.value
    if (!cols.length || !props.ids.length) return
    const targetRow = mod ? props.ids[props.ids.length - 1]! : (props.selected?.lexemeId ?? props.ids[0]!)
    emit('select', { lexemeId: targetRow, columnId: cols[cols.length - 1]!.id }, event.shiftKey)
    if (mod) scrollToRow(props.ids.length - 1)
    return
  }

  const directions: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    PageUp: [0, -Math.max(1, Math.floor(viewportHeight.value / rowHeight.value))],
    PageDown: [0, Math.max(1, Math.floor(viewportHeight.value / rowHeight.value))],
  }
  const direction = directions[event.key]
  if (direction) {
    event.preventDefault()
    if (mod && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      jumpEdge(direction[0], direction[1], event.shiftKey)
    } else {
      emit('navigate', direction[0], direction[1], false, event.shiftKey)
    }
    return
  }
  if ((event.key === 'Enter' || event.key === 'F2') && props.selected) {
    event.preventDefault()
    beginCell(props.selected)
    return
  }
  if (event.key === 'Tab') {
    event.preventDefault()
    emit('navigate', event.shiftKey ? -1 : 1, 0, false, false)
  }
}

function getRangeOrSelectedTargets(value: string) {
  const b = rangeBounds.value
  const cols = orderedColumns.value
  const targets: Array<{ lexemeId: string; columnId: string; value: string }> = []
  if (b) {
    for (let r = b.rMin; r <= b.rMax; r++) {
      for (let c = b.cMin; c <= b.cMax; c++) {
        const col = cols[c]!
        if (col.canEdit && !['DI', 'DJ', 'DK'].includes(col.sourceColumnLetter || '')) {
          targets.push({ lexemeId: props.ids[r]!, columnId: col.id, value })
        }
      }
    }
  } else if (props.selected) {
    const col = cols.find((c) => c.id === props.selected?.columnId)
    if (col?.canEdit && !['DI', 'DJ', 'DK'].includes(col.sourceColumnLetter || '')) {
      targets.push({ lexemeId: props.selected.lexemeId, columnId: col.id, value })
    }
  }
  return targets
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

function parseTsvMatrix(raw: string): string[][] {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const trimmed = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized
  return trimmed.split('\n').map((line) => line.split('\t'))
}

function proxyPaste(event: ClipboardEvent) {
  const text = event.clipboardData?.getData('text/plain') ?? ''
  if (!props.selected || !text) return
  event.preventDefault()
  const matrix = parseTsvMatrix(text)
  if (matrix.length > 1 || (matrix[0]?.length ?? 0) > 1 || rangeBounds.value) {
    emit('pasteMatrix', props.selected, matrix)
  } else {
    beginCell(props.selected, text)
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
  if (event.key === 'Enter' && (event.altKey || event.shiftKey)) {
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    emit('finish', false)
    emit('navigate', 0, 1, false, false)
    void nextTick(focusGrid)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    emit('finish', true)
    void nextTick(focusGrid)
  } else if (event.key === 'Tab' && hasNextEditable(event.shiftKey ? -1 : 1)) {
    event.preventDefault()
    emit('navigate', event.shiftKey ? -1 : 1, 0, true, false)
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
    compositionBlur &&
    matchesEditor(event, lexemeId, columnId) &&
    compositionBlur.lexemeId === lexemeId &&
    compositionBlur.columnId === columnId &&
    compositionBlur.token === props.editing?.token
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
      Math.max(56, Math.min(640, width + next.clientX - start)),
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
    clearPeek()
    reveal(address)
    await nextTick()
    const input = editor.value[0]
    input?.focus({ preventScroll: true })
    if (input instanceof HTMLTextAreaElement) {
      input.setSelectionRange(input.value.length, input.value.length)
    }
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
  clearPeek()
})

onBeforeUnmount(() => {
  clearCompositionState()
  clearPeek()
  clearTimeout(scrollPillTimer)
  observer?.disconnect()
  cancelAnimationFrame(resizeRaf)
  cancelAnimationFrame(frame)
  resizeCleanup?.()
})

defineExpose({
  scrollToRow,
  reveal,
  focusGrid,
  viewportWidth,
  orderedColumns,
  getAnchor: () => props.ids[Math.floor(scrollTop.value / rowHeight.value)],
})
</script>

<style scoped>
.fj-grid {
  flex: 1;
  min-height: 0;
  overflow: auto;
  position: relative;
  background: var(--jc-canvas-soft);
  border-top: 1px solid var(--jc-border);
  overscroll-behavior: contain;
  user-select: none;
}
:global(.dark) .fj-grid {
  background: var(--jc-dark-bg);
  border-top-color: var(--jc-dark-border);
}
.fj-grid-surface {
  position: relative;
}
.fj-grid-header-wrap {
  position: sticky;
  top: 0;
  z-index: 20;
}
.fj-grid-group-row {
  position: sticky;
  top: 0;
  height: 20px;
  display: flex;
  align-items: stretch;
  background: var(--jc-canvas-soft);
  border-bottom: 1px solid var(--jc-border);
}
:global(.dark) .fj-grid-group-row {
  background: var(--jc-dark-bg);
  border-bottom-color: var(--jc-dark-border);
}
.fj-grid-group-corner {
  height: 20px !important;
  z-index: 25 !important;
}
.fj-grid-group-cell {
  position: absolute;
  top: 0;
  height: 20px;
  display: flex;
  align-items: center;
  padding: 0 6px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: var(--jc-muted);
  background: var(--jc-canvas-soft);
  border-right: 1px solid var(--jc-border);
}
:global(.dark) .fj-grid-group-cell {
  color: #94a3b8;
  background: var(--jc-dark-bg);
  border-right-color: var(--jc-dark-border);
}
.fj-grid-header {
  position: absolute;
  left: 0;
  height: 32px;
  display: flex;
  align-items: stretch;
}
.fj-grid-heading {
  position: absolute;
  top: 0;
  height: 32px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 2px;
  padding: 0 6px;
  border-right: 1px solid rgba(15, 23, 42, 0.16);
  border-bottom: 2px solid rgba(15, 23, 42, 0.28);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}
:global(.dark) .fj-grid-heading {
  border-right-color: rgba(248, 250, 252, 0.14);
  border-bottom-color: rgba(248, 250, 252, 0.28);
}
.fj-grid-heading.fj-col-drag-over {
  box-shadow: inset 3px 0 0 var(--jc-accent);
}
.fj-heading-label {
  flex: 1;
  min-width: 0;
  text-align: center;
}
.fj-grid-heading.fj-grid-active-heading {
  box-shadow: inset 0 -3px 0 var(--jc-accent);
}
.fj-grid-row {
  position: absolute;
  left: 0;
  display: flex;
  align-items: stretch;
}
.fj-grid-cell {
  position: absolute;
  top: 0;
  height: 100%;
  padding: 2px 5px;
  border-right: 1px solid rgba(15, 23, 42, 0.12);
  border-bottom: 1px solid rgba(15, 23, 42, 0.12);
  display: flex;
  align-items: center;
  font-size: 13px;
  line-height: 17px;
  cursor: cell;
}
:global(.dark) .fj-grid-cell {
  border-right-color: rgba(248, 250, 252, 0.1);
  border-bottom-color: rgba(248, 250, 252, 0.1);
}
.fj-grid-selected-row .fj-grid-cell::after {
  content: '';
  position: absolute;
  inset: 0;
  background: rgba(211, 41, 19, 0.045);
  pointer-events: none;
}
.fj-grid-in-range::before {
  content: '';
  position: absolute;
  inset: 0;
  background: rgba(211, 41, 19, 0.12);
  border: 1px solid rgba(211, 41, 19, 0.45);
  pointer-events: none;
  z-index: 4;
}
.fj-fill-preview {
  outline: 1px dashed var(--jc-accent);
  outline-offset: -2px;
}
.fj-grid-value {
  width: 100%;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.fj-val-headword {
  justify-content: center;
  text-align: center;
  font-size: 15px;
  font-weight: 600;
}
.fj-val-left {
  text-align: left;
}
.fj-val-phonetic {
  text-align: left;
  font-variant-numeric: tabular-nums;
}
.fj-sense {
  display: block;
}
.fj-grid-number {
  position: sticky;
  left: 0;
  flex: none;
  width: 44px;
  height: 100%;
  z-index: 12;
  display: flex;
  justify-content: center;
  align-items: center;
  background: var(--jc-canvas);
  color: var(--jc-muted);
  font-size: 11px;
  border-right: 1px solid var(--jc-border);
  border-bottom: 1px solid var(--jc-hairline);
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
:global(.dark) .fj-grid-number {
  background: var(--jc-dark-surface);
  color: #94a3b8;
  border-right-color: var(--jc-dark-border);
  border-bottom-color: rgba(51, 65, 85, 0.55);
}
.fj-grid-header-number {
  z-index: 25;
  cursor: default;
  font-weight: 700;
  border-bottom: 2px solid rgba(15, 23, 42, 0.25);
}
:global(.dark) .fj-grid-header-number {
  border-bottom-color: rgba(248, 250, 252, 0.25);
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
  outline: 1px solid #0f172a;
  outline-offset: -1px;
  box-shadow: inset 0 0 0 2px #d32913;
}
:global(.dark) .fj-grid-current {
  outline: 1px solid #ffffff;
  outline-offset: -1px;
  box-shadow: inset 0 0 0 2px #f87171;
}
.fj-grid-selected-row .fj-grid-number {
  color: var(--jc-accent);
  font-weight: 700;
  box-shadow: inset -2px 0 0 var(--jc-accent);
}
.fj-grid-last-pinned {
  box-shadow: 2px 0 0 rgba(15, 23, 42, 0.22);
}
:global(.dark) .fj-grid-last-pinned {
  box-shadow: 2px 0 0 rgba(248, 250, 252, 0.2);
}
.fj-cell-search-hit {
  box-shadow: inset 0 0 0 2px #eab308;
}
.fj-grid-editing {
  padding: 0;
  overflow: visible;
}
.fj-grid-editor {
  position: absolute;
  top: 0;
  left: 0;
  max-height: 220px;
  padding: 4px 6px;
  margin: 0;
  border: 2px solid var(--jc-accent);
  outline: 1px solid #0f172a;
  background: var(--jc-canvas);
  color: var(--jc-ink);
  font: inherit;
  line-height: 1.4;
  resize: none;
  overflow: auto;
  box-shadow: var(--jc-shadow-hard-lg);
  z-index: 30;
}
:global(.dark) .fj-grid-editor {
  background: #020617;
  color: #f8fafc;
  outline-color: #ffffff;
  box-shadow: var(--jc-shadow-hard-lg-dark);
}
.fj-column-resizer {
  position: absolute;
  right: -3px;
  top: 0;
  width: 6px;
  height: 100%;
  cursor: col-resize;
  z-index: 30;
  touch-action: none;
}
.fj-column-resizer:hover {
  background: var(--jc-accent);
}
.fj-pin {
  font-size: 9px;
  opacity: 0;
  cursor: pointer;
  flex-shrink: 0;
}
.fj-grid-heading:hover .fj-pin,
.fj-pin.active {
  opacity: 0.85;
}
.fj-fill-handle {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 7px;
  height: 7px;
  background: var(--jc-accent);
  border: 1px solid #ffffff;
  cursor: crosshair;
  z-index: 12;
}
.fj-badge-bottom-right {
  position: absolute;
  right: 1px;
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
  padding: 0 2px;
  line-height: 11px;
  font-size: 10px;
  background: #0f172a;
  color: #fbbf24;
  cursor: pointer;
  z-index: 8;
}
.fj-error-mark {
  position: absolute;
  top: 0;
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
  max-width: 85%;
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
  position: fixed;
  right: 18px;
  bottom: 42px;
  padding: 4px 10px;
  background: #0f172a;
  color: #ffffff;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  box-shadow: var(--jc-shadow-hard);
  pointer-events: none;
  z-index: 45;
}
.fj-hover-peek {
  position: fixed;
  z-index: 75;
  max-width: 360px;
  max-height: 220px;
  overflow: auto;
  background: var(--jc-canvas);
  color: var(--jc-ink);
  border: 1px solid var(--jc-border);
  box-shadow: var(--jc-shadow-hard-lg);
  padding: 8px 10px;
  font-size: 12px;
  pointer-events: none;
}
:global(.dark) .fj-hover-peek {
  background: var(--jc-dark-surface);
  color: #f8fafc;
  border-color: var(--jc-dark-border);
  box-shadow: var(--jc-shadow-hard-lg-dark);
}
.fj-hover-peek-title {
  font-weight: 700;
  margin-bottom: 4px;
  color: var(--jc-accent);
}
.fj-hover-peek-list {
  display: grid;
  gap: 3px;
}
.fj-hover-peek-body {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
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
  color: var(--jc-muted);
}
</style>
