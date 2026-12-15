<template>
  <div
    ref="viewport"
    class="fj-grid"
    id="fj-matrix-grid"
    role="grid"
    aria-label="泛粵字表"
    aria-multiselectable="true"
    :aria-activedescendant="activeDescendantId"
    :aria-rowcount="ids.length + 1"
    :aria-colcount="columns.length + 1"
    @scroll.passive="onScroll"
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
            :title="columnTitle(item.column)"
            @dblclick.stop="emit('settings', item.column)"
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
              aria-valuemin="56"
              aria-valuemax="640"
              @keydown.left.prevent.stop="emit('resize', item.column.id, Math.max(56, item.width - 10))"
              @keydown.right.prevent.stop="emit('resize', item.column.id, Math.min(640, item.width + 10))"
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
        :class="{ 'fj-grid-selected-row': selected?.lexemeId === item.id || rowTarget === item.id }"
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
          tabindex="-1"
          :aria-label="`第 ${item.index + 1} 行`"
          :class="{ 'fj-row-hit': searching && !matchColumns[item.id]?.length }"
          :title="rowTitle(item)"
          @dblclick.stop="locateHidden(item.id)"
          @click="selectEntireRow(item.id, $event)"
          @contextmenu.prevent.stop="emit('rowMenu', item.id, $event)"
          @keydown.shift.f10.prevent.stop="openRowMenu(item.id, $event)"
          @keydown.context-menu.prevent.stop="openRowMenu(item.id, $event)"
        >
          <span>{{ item.index + 1 }}{{ hiddenMatch(item.id) ? '↗' : '' }}<sup v-if="item.row?.unresolvedCount" class="ml-1 text-warning">{{ item.row.unresolvedCount }}</sup></span>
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
          :aria-selected="isSelected(item.id, column.column.id) || isInSelectionRange(item.id, column.column.id)"
          :aria-label="column.column.label + '，' + (item.row ? displayValue(item.row.cells[column.column.id]) || '未填' : '載入中')"
          :title="presenceTitle(item.id, column.column.id)"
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
          @mouseleave="deferPeekClose"
        >
          <template v-if="isEditing(item.id, column.column.id)">
            <textarea
              ref="editor"
              @select="rememberSelection($event, editing)"
              @keyup="rememberSelection($event, editing)"
              @pointerup="rememberSelection($event, editing)"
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
              :style="{ WebkitLineClamp: density === 'comfortable' ? 3 : density === 'ultra' ? 1 : 2, lineHeight: density === 'compact' ? '16px' : '18px' }"
            >
              <template v-if="column.column.sourceColumnLetter === 'CZ' && item.row.cells[column.column.id]?.state === 'normal'">
                <span
                  v-for="sense in definitionSenses(item.row.cells[column.column.id])"
                  :key="sense.key"
                  class="fj-sense"
                ><span v-if="sense.more" class="fj-sense-more">+{{ sense.more }}</span>{{ sense.text }}</span>
              </template>
              <template v-else>{{
                displayValue(item.row.cells[column.column.id])
              }}</template>
            </span>

            <span v-if="sense?.row === item.id && sense.columns.includes(column.column.id)"
              class="absolute bottom-0 left-0 px-1 bg-default text-primary font-bold pointer-events-none">{{ sense.symbol }}</span>
            <span
              v-if="pending[`${item.id}:${column.column.id}`]"
              class="fj-badge-bottom-right fj-badge-saving"
              title="正在儲存"
            >↻</span>

            <button
              v-if="item.row?.cells[column.column.id]?.commentCount"
              type="button"
              class="fj-comment-mark"
              :class="{ resolved: !item.row.cells[column.column.id]?.unresolvedCount }"
              :aria-label="`${item.row.cells[column.column.id]?.unresolvedCount ?? 0} 則未解決，共 ${item.row.cells[column.column.id]?.commentCount} 則批註`"
              :title="`${item.row.cells[column.column.id]?.unresolvedCount ?? 0} 則未解決，共 ${item.row.cells[column.column.id]?.commentCount} 則批註`"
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
              title="拖曳至選區外填充"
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
            >{{ remoteFor(item.id, column.column.id).length }}</span>
          </span>
        </div>
      </div>
    </div>

    <div v-if="!ids.length && !failed" class="fj-grid-empty">
      {{ loading ? '載入中…' : '沒有符合條件的詞條' }}
    </div>

    <div v-if="scrollingIndicator" class="fj-scroll-pill">
      {{ scrollingIndicator }}
    </div>

    <UModal :open="!!fillChoice" title="向選區外填充" @update:open="open => { if (!open) fillChoice = null }">
      <template #body>
        <div class="flex flex-wrap gap-2">
          <button class="fj-button" @click="fillChoice = null">取消</button>
          <button class="fj-button" @click="fillChoice?.(false)">延續邊界行</button>
          <button class="fj-button fj-primary" @click="fillChoice?.(true)">重複原選區序列</button>
        </div>
      </template>
    </UModal>
    <Teleport to="body">
      <div
        v-if="hoverPeek"
        class="fj-hover-peek"
        @mouseenter="holdPeek"
        @mouseleave="deferPeekClose"
        @keydown.esc.stop="clearPeek(); focusGrid()"
        :style="{ left: `${hoverPeek.x}px`, top: `${hoverPeek.y}px` }"
      >
        <button type="button" class="float-right underline" @click="peekPinned ? clearPeek() : (peekPinned = true)">{{ peekPinned ? '關閉' : '固定' }}</button>
        <button v-if="peekPinned" type="button" class="mr-3 underline" @click="inspectPeek">檢查字形</button>
        <FaanjyutGlyphInspector v-if="peekText" :text="peekText" :row-id="hoverPeek.rowId" :ids-column="idsColumn" />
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
import { rememberSelection, focusEditor } from '~/utils/faanjyutInput'
import type {
  CellAddress, EditSession,
  CellDraft,
  CellRange,
  WorkspaceCell,
  WorkspaceColumn,
  WorkspaceDensity,
  WorkspacePresence,
  WorkspaceRow,
} from '~/types/faanjyut-workspace'
import { defaultWidth, layoutColumns, gutterWidth, reorderBefore } from '~/utils/faanjyutView'
import { parseGridText, isThemeColumn, readGridRows } from '~/utils/faanjyutGrid'
import { parseFaanjyutSenses } from '~shared/faanjyut-senses'
import { resolveFaanjyutColumnMeta } from '~shared/faanjyut-groups'
import { faanJyutCellInputValue } from '~/utils/faanjyutFormat'
import { getColumnCellStyle, getColumnHeaderStyle } from '~/utils/faanjyutColor'

type LayoutColumn = ReturnType<typeof layoutColumns>['items'][number]

const props = defineProps<{
  sense?: { row: string; symbol: string; columns: string[] } | null
  idsColumn?: string
  survey?: boolean
  ids: string[]
  rows: WorkspaceRow[]
  columns: WorkspaceColumn[]
  widths: Record<string, number>
  frozenColumnIds: string[]
  selected: CellAddress | null
  rowTarget?: string
  selectionRange: CellRange | null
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
  density: WorkspaceDensity
  showGroupHeaders: boolean
  isDark: boolean
  matchColumns: Record<string, string[]>
  searching: boolean
  isSearchHit?: (row: WorkspaceRow, column: WorkspaceColumn) => boolean
}>()

const emit = defineEmits<{
  settings: [column: WorkspaceColumn]
  locate: [address: CellAddress]
  viewport: [index: number]
  select: [address: CellAddress, extendRange?: boolean]
  setRange: [range: CellRange | null]
  begin: [address: CellAddress, replacement?: string]
  input: [value: string]
  advance: []
  finish: [cancel?: boolean]
  navigate: [dx: number, dy: number, extendRange?: boolean]
  editTab: [event: KeyboardEvent]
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
function rowTitle(item: { id: string; row?: WorkspaceRow }) {
  return [item.row?.sourceKey || item.id, hiddenMatch(item.id) ? '雙擊行號查看隱藏列命中' : '',
    item.row?.unresolvedCount ? item.row.unresolvedCount + ' 則未解決批註' : ''].filter(Boolean).join('，')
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
const dragSelecting = ref(false)
const fillDragColumnId = ref<string | null>(null)
const fillTargetLexemeId = ref<string | null>(null)
const dragColumnId = ref<string | null>(null)
const dragOverColumnId = ref<string | null>(null)
const scrollingIndicator = ref('')
const hoverPeek = ref<{
  x: number
  y: number
  rowId: string
  title: string
  text: string
  senses?: Array<{ index: number; text: string }>
} | null>(null)

const headerHeight = 32
const groupHeaderHeight = 20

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
const rawFrozenSet = computed(() => new Set(props.frozenColumnIds))
const orderedColumns = computed(() => props.columns)
const geometry = computed(() => layoutColumns(props.columns, props.widths, props.frozenColumnIds, viewportWidth.value, scrollLeft.value))
const layout = computed(() => geometry.value.items)
const totalWidth = computed(() => geometry.value.width)
const suspended = computed(() => geometry.value.suspended)

const renderedColumns = computed(() =>
  layout.value.filter(
    (c) =>
      c.frozen ||
      c.column.id === props.editing?.columnId ||
      (c.left + c.width >= scrollLeft.value + gutterWidth - 150 &&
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
const inputPosition = computed(() => {
  const cell = props.selected
  const row = cell && rowIndexMap.value.get(cell.lexemeId)
  const index = cell && colIndexMap.value.get(cell.columnId)
  const column = index == null ? undefined : layout.value[index]
  const x = column?.left ?? scrollLeft.value
  const y = row == null ? scrollTop.value : row * rowHeight.value
  return {
    left: Math.max(scrollLeft.value + gutterWidth, Math.min(x, scrollLeft.value + viewportWidth.value - 8)) + 'px',
    top: Math.max(scrollTop.value + totalHeaderHeight.value, Math.min(y + totalHeaderHeight.value, scrollTop.value + viewportHeight.value - 24)) + 'px',
  }
})

function isInSelectionRange(lexemeId: string, columnId: string): boolean {
  const b = rangeBounds.value
  if (!b) return false
  const r = rowIndexMap.value.get(lexemeId)
  const c = colIndexMap.value.get(columnId)
  if (r === undefined || c === undefined) return false
  return r >= b.rMin && r <= b.rMax && c >= b.cMin && c <= b.cMax
}

function isFillHandleCell(lexemeId: string, columnId: string): boolean {
  if (!props.writeEnabled || props.editing || !rowMap.value.has(lexemeId) || props.pending[`${lexemeId}:${columnId}`] || peerLock(lexemeId, columnId)) return false
  const b = rangeBounds.value
  if (b) {
    return (
      rowIndexMap.value.get(lexemeId) === b.rMax &&
      colIndexMap.value.get(columnId) === b.cMax &&
      !isThemeColumn(orderedColumns.value[b.cMax]) && !!orderedColumns.value[b.cMax]?.canEdit
    )
  }
  return (
    isSelected(lexemeId, columnId) &&
    !!props.columns.find((c) => c.id === columnId && !isThemeColumn(c))?.canEdit
  )
}

const selectionSummary = computed(() => {
  const bounds = rangeBounds.value
  if (bounds) return '已選 ' + (bounds.rMax - bounds.rMin + 1) * (bounds.cMax - bounds.cMin + 1) + ' 格，第 ' + (bounds.rMin + 1) + ' 至 ' + (bounds.rMax + 1) + ' 行，第 ' + (bounds.cMin + 1) + ' 至 ' + (bounds.cMax + 1) + ' 列'
  if (!props.selected) return ''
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

const definitionSenses = (cell?: WorkspaceCell) => {
  const value = valueOf(cell)
  if (!value || value === '_') return []
  const senses = parseFaanjyutSenses(value).senses
  const limit = props.density === 'ultra' ? 1 : props.density === 'comfortable' ? 3 : 2
  const numbered = senses.length > 1 || /\{\d+\}/.test(value)
  return senses.slice(0, limit).map((sense, index) => ({
    key: index,
    more: index === limit - 1 ? senses.length - limit : 0,
    text: `${numbered ? `${sense.index}. ` : ''}${sense.text}`,
  }))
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

function columnTitle(column: WorkspaceColumn) {
  const meta = resolveFaanjyutColumnMeta(column)
  return [...new Set([column.sourceColumnLetter, column.label, column.fullName, column.rawLabel, ...meta.aliases].filter(Boolean))].join('，')
}

function headingStyle(item: LayoutColumn) {
  const { backgroundColor, color } = getColumnHeaderStyle(item.column, props.isDark)
  return {
    left: `${item.left}px`,
    width: `${item.width}px`,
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
  )

  return {
    left: `${item.left}px`,
    width: `${item.width}px`,
    zIndex,
    backgroundColor: palette.backgroundColor,
    color: palette.color,
    ...(palette.backgroundImage ? { backgroundImage: palette.backgroundImage } : {}),
  }
}

function editorStyle(column: LayoutColumn) {
  const desired = Math.max(column.width, column.column.sourceColumnLetter === 'CZ' ? 300 : 180)
  const width = Math.min(desired, Math.max(60, viewportWidth.value - gutterWidth - 4))
  const x = column.left - scrollLeft.value
  const left = Math.max(gutterWidth - x, Math.min(0, viewportWidth.value - x - width - 2))
  return { width: width + 'px', left: left + 'px', minHeight: rowHeight.value + 'px' }
}

function fitEditor() {
  const el = editor.value[0]
  if (!el || !viewport.value || !el.parentElement) return
  const parent = el.parentElement.getBoundingClientRect()
  const bounds = viewport.value.getBoundingClientRect()
  const top = bounds.top + totalHeaderHeight.value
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
    'fj-fill-preview': fillPreview(id, column.id),
  }
}

async function selectInitialCell() {
  await nextTick()
  const lexemeId = props.ids[visibleRange.value.start]
  const columnId = props.columns[0]?.id
  if (!props.selected && !props.rowTarget && lexemeId && columnId) emit('select', { lexemeId, columnId }, false)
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

function openRowMenu(id: string, event: KeyboardEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  emit('rowMenu', id, new MouseEvent('contextmenu', { clientX: rect.left, clientY: rect.bottom }))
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

function fillPreview(id: string, columnId: string) {
  if (!fillTargetLexemeId.value || !props.selected) return false
  const start = rowIndexMap.value.get(props.selected.lexemeId)!
  const bounds = rangeBounds.value
  const col = colIndexMap.value.get(columnId)!
  if (bounds ? col < bounds.cMin || col > bounds.cMax : columnId !== fillDragColumnId.value) return false
  const row = rowIndexMap.value.get(id)!
  const end = rowIndexMap.value.get(fillTargetLexemeId.value)!
  return (row >= end && row < (bounds?.rMin ?? start)) || (row <= end && row > (bounds?.rMax ?? start))
}

const fillChoice = shallowRef<((repeat: boolean) => void) | null>(null)

function startFillDrag(lexemeId: string, columnId: string) {
  fillDragColumnId.value = columnId
  fillTargetLexemeId.value = lexemeId
  const b = rangeBounds.value
  const from = b?.rMin ?? props.ids.indexOf(lexemeId)
  const to = b?.rMax ?? from
  const cols = b ? orderedColumns.value.slice(b.cMin, b.cMax + 1) : props.columns.filter(c => c.id === columnId)
  const cancel = () => {
    fillDragColumnId.value = null
    fillTargetLexemeId.value = null
    window.removeEventListener('pointerup', onEnd)
    window.removeEventListener('pointercancel', cancel)
  }
  const order = props.ids
  const onEnd = async () => {
    const end = props.ids.indexOf(fillTargetLexemeId.value ?? '')
    cancel()
    if (end < 0 || from < 0 || (end >= from && end <= to)) return
    const sourceIds = order.slice(from, to + 1)
    const ids = end < from ? order.slice(end, from) : order.slice(to + 1, end + 1)
    try {
      const snapshot = await readGridRows(sourceIds, cols.map(c => c.id), props.rows)
      if (order !== props.ids) return
      const fill = (repeat: boolean) => {
        fillChoice.value = null
        if (order !== props.ids) return
        emit('batchEdit', ids.flatMap((lexemeId, i) => {
          const offset = end < from ? i - ids.length : i
          const index = repeat ? ((offset % sourceIds.length) + sourceIds.length) % sourceIds.length : end < from ? 0 : sourceIds.length - 1
          const source = snapshot.get(sourceIds[index]!)!
          return cols.map(col => ({ lexemeId, columnId: col.id, value: valueOf(source.cells[col.id]) }))
        }))
      }
      if (sourceIds.length > 1) fillChoice.value = fill
      else fill(false)
    } catch (e) {
      toast.add({ title: e instanceof Error ? e.message : '未能載入來源行', color: 'error' })
    }
  }
  window.addEventListener('pointerup', onEnd)
  window.addEventListener('pointercancel', cancel)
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
  const current = props.ids.indexOf(props.selected?.lexemeId ?? '')
  const focus = current >= visibleRange.value.start && current < visibleRange.value.end
    ? current : visibleRange.value.start
  emit('select', { lexemeId: props.ids[focus] ?? firstRow, columnId }, false)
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
  emit('reorderColumns', reorderBefore(ids, sourceId, targetColumnId))
}

function schedulePeek(row: WorkspaceRow | undefined, column: WorkspaceColumn, event: MouseEvent) {
  if (!peekPinned.value) showPeek(row, column, event.currentTarget as HTMLElement, false)
}
const peekPinned = ref(false)
function showPeek(row: WorkspaceRow | undefined, column: WorkspaceColumn, target: HTMLElement, pin: boolean) {
  clearPeek()
  if (!row || props.editing) return
  const cell = row.cells[column.id]
  const val = valueOf(cell)
  if (!val || val === '_') return
  const content = target.querySelector<HTMLElement>('.fj-grid-value')
  if (!content || (!pin && !content.querySelector('.fj-sense-more') && content.scrollHeight <= content.clientHeight && content.scrollWidth <= content.clientWidth)) return
  const rect = target.getBoundingClientRect()
  peekPinned.value = pin
  peekTimer = setTimeout(() => {
    const parsed =
      column.sourceColumnLetter === 'CZ' ? parseFaanjyutSenses(val).senses : undefined
    hoverPeek.value = {
      x: Math.max(6, Math.min(rect.left, window.innerWidth - 380)),
      y: Math.max(6, Math.min(rect.bottom + 2, window.innerHeight - 240)),
      rowId: row.id,
      title: `${row.representativeChar?.display || row.sourceKey || ''}（${column.label}）`,
      text: val,
      senses: parsed && parsed.length > 1 ? parsed : undefined,
    }
  }, pin ? 0 : 380)
}

function holdPeek() {
  clearTimeout(peekTimer)
}

function deferPeekClose() {
  if (peekPinned.value) return
  clearTimeout(peekTimer)
  if (hoverPeek.value) peekTimer = setTimeout(clearPeek, 180)
}

const peekText = ref('')
function inspectPeek() {
  peekText.value = peekText.value ? '' : window.getSelection()?.toString() || hoverPeek.value?.text || ''
}
function clearPeek() {
  peekText.value = ''
  peekPinned.value = false
  clearTimeout(peekTimer)
  peekTimer = undefined
  hoverPeek.value = null
}

function showIndicator(value: string) {
  scrollingIndicator.value = value
  clearTimeout(scrollPillTimer)
  scrollPillTimer = setTimeout(() => { scrollingIndicator.value = '' }, 450)
}

function onScroll() {
  if (!viewport.value) return
  clearPeek()
  const dx = Math.abs(scrollLeft.value - viewport.value.scrollLeft)
  const dy = Math.abs(scrollTop.value - viewport.value.scrollTop)
  scrollLeft.value = viewport.value.scrollLeft
  if (dx >= 60 && dx > dy) {
    const visible = layout.value.filter(c => !c.frozen && c.left + c.width > scrollLeft.value + gutterWidth && c.left < scrollLeft.value + viewportWidth.value)
    if (visible.length) showIndicator(visible[0]!.column.label + ' — ' + visible.at(-1)!.column.label)
  }
  if (!dy) return
  scrollTop.value = viewport.value.scrollTop
  const rh = rowHeight.value
  const topIndex = Math.max(0, Math.min(props.ids.length - 1, Math.floor(scrollTop.value / rh)))
  const topRow = props.ids[topIndex] ? rowMap.value.get(props.ids[topIndex]!) : undefined
  if (dy >= rh && dy >= dx && props.ids.length) {
    const label = topRow?.representativeChar?.display || topRow?.sourceKey || ''
    showIndicator('第 ' + (topIndex + 1) + ' / ' + props.ids.length.toLocaleString() + ' 行，' + label)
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
async function jumpEdge(dx: number, dy: number, extendRange = false) {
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
      emit('select', { lexemeId: ids[row]!, columnId: cols[col]!.id }, extendRange)
    }
  } catch {
    toast.add({ title: '未能載入相鄰資料，請再試', color: 'warning' })
  }
}

function columnKeyMenu(column: WorkspaceColumn, event: KeyboardEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  emit('columnMenu', column, new MouseEvent('contextmenu', { clientX: rect.left, clientY: rect.bottom }))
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
  if (event.altKey && event.key === 'Enter' && props.selected) {
    event.preventDefault()
    const { lexemeId, columnId } = props.selected
    const el = document.getElementById(domId(props.selected))
    const col = props.columns.find(c => c.id === columnId)
    if (el && col) showPeek(rowMap.value.get(lexemeId), col, el, true)
    return
  }
  if (event.key === 'Escape') {
    if (hoverPeek.value) {
      clearPeek()
      return
    }
    if (props.selectionRange) {
      event.preventDefault()
      emit('setRange', null)
    }
    return
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && props.selected && props.writeEnabled) {
    event.preventDefault()
    const targets = getRangeOrSelectedTargets('')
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
      emit('navigate', direction[0], direction[1], event.shiftKey)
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
    if (i === undefined || (event.shiftKey ? i === 0 : i === orderedColumns.value.length - 1)) return
    event.preventDefault()
    emit('navigate', event.shiftKey ? -1 : 1, 0, false)
  }
}

function getRangeOrSelectedTargets(value: string) {
  const b = rangeBounds.value
  if (!b) return props.selected ? [{ ...props.selected, value }] : []
  const cols = orderedColumns.value.slice(b.cMin, b.cMax + 1)
  return props.ids.slice(b.rMin, b.rMax + 1).flatMap(lexemeId =>
    cols.map(c => ({ lexemeId, columnId: c.id, value })),
  )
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
  if (matrix.length > 1 || (matrix[0]?.length ?? 0) > 1 || rangeBounds.value) {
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
  if (event.key === 'Enter' && (event.altKey || event.shiftKey)) {
    event.preventDefault()
    const input = event.currentTarget as HTMLTextAreaElement
    input.setRangeText('\n', input.selectionStart, input.selectionEnd, 'end')
    emit('input', input.value)
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    if (props.survey && (event.ctrlKey || event.metaKey)) {
      emit('advance')
      return
    }
    emit('finish', false)
    void nextTick(focusGrid)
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

watch(rowHeight, async (height, old) => {
  const anchor = scrollTop.value / old
  await nextTick()
  if (!viewport.value) return
  viewport.value.scrollTop = anchor * height
  onScroll()
  if (props.editing) reveal(props.editing)
  else emit('viewport', Math.floor(anchor))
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
    clearPeek()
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
  visibleRange,
  suspended,
  scrollLeft,
  getOffset: () => scrollTop.value % rowHeight.value,
  restoreScroll(x: number, offset: number) {
    if (!viewport.value) return
    viewport.value.scrollLeft = x
    viewport.value.scrollTop += offset
  },
  reveal,
  focusGrid,
  viewportWidth,
  getAnchor: () => props.ids[Math.floor(scrollTop.value / rowHeight.value)],
})
</script>

<style scoped>
.fj-grid-number.fj-row-hit { color: var(--jc-accent); font-weight: 700; text-decoration: underline; }
.fj-comment-mark.resolved { color: var(--fj-muted); }
.fj-grid {
  flex: 1;
  min-height: 0;
  overflow: auto;
  position: relative;
  background: var(--fj-surface-soft);
  border-top: 1px solid var(--fj-border);
  overscroll-behavior: contain;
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
.fj-grid-group-row {
  position: sticky;
  top: 0;
  height: 20px;
  display: flex;
  align-items: stretch;
  background: var(--fj-surface-soft);
  border-bottom: 1px solid var(--fj-border);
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
  color: var(--fj-muted);
  background: var(--fj-surface-soft);
  border-right: 1px solid var(--fj-border);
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
  border-right: 1px solid var(--fj-grid-head-border);
  border-bottom: 2px solid var(--fj-grid-head-bottom);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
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
.fj-sense-more {
  float: right;
  font-size: 11px;
  font-weight: 600;
  margin-left: 4px;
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
.fj-grid-cell, .fj-grid-heading.fj-grid-last-pinned {
  box-shadow: var(--cell-focus, inset 0 0 transparent), var(--cell-hit, inset 0 0 transparent), var(--cell-pin, 0 0 transparent);
}
.fj-grid-editing {
  padding: 0;
  overflow: visible;
}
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
.fj-pin:focus-visible,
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
.fj-hover-peek {
  position: fixed;
  z-index: 75;
  max-width: min(360px, 94vw);
  max-height: min(220px, 80vh);
  overflow: auto;
  background: var(--fj-surface);
  color: var(--fj-ink);
  border: 1px solid var(--fj-border);
  box-shadow: var(--fj-editor-shadow);
  padding: 8px 10px;
  font-size: 12px;
  pointer-events: auto;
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
  color: var(--fj-muted);
}
</style>
