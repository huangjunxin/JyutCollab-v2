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
        height: `${headerHeight + ids.length * rowHeight}px`,
      }"
    >
      <div
        role="row"
        class="fj-grid-header"
        :style="{ width: `${totalWidth}px` }"
      >
        <div
          role="columnheader"
          class="fj-grid-number fj-grid-header-number"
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
            'fj-grid-active-heading': selected?.columnId === item.column.id,
          }"
          :style="headingStyle(item)"
          :title="item.column.sourceMeta?.note || item.column.label"
          @dblclick="emit('columnSettings', item.column)"
        >
          <span class="truncate">{{ item.column.label }}</span>
          <button
            v-if="item.frozen"
            type="button"
            class="fj-pin"
            aria-label="取消凍結"
            title="取消凍結"
            @click="emit('toggleFreeze', item.column.id)"
          >
            ◆
          </button>
          <span
            class="fj-column-resizer"
            role="separator"
            tabindex="0"
            aria-orientation="vertical"
            :aria-label="`調整${item.column.label}列寬`"
            @pointerdown.prevent.stop="startResize($event, item)"
            @dblclick.stop="
              emit('resize', item.column.id, defaultWidth(item.column))
            "
            @keydown="onResizerKeydown($event, item)"
          />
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
          top: `${headerHeight + item.index * rowHeight}px`,
          height: `${rowHeight}px`,
          width: `${totalWidth}px`,
        }"
      >
        <button
          type="button"
          role="rowheader"
          class="fj-grid-number"
          :aria-label="`第 ${item.index + 1} 行詞條操作`"
          :title="item.row?.sourceKey || item.id"
          @click="emit('rowMenu', item.id)"
        >
          {{ item.index + 1 }}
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
          :class="cellClasses(item.id, column.column.id, item.row, column.frozen)"
          :style="cellStyle(column, item.row)"
          @click="clickCell(item.id, column.column.id)"
          @dblclick="
            beginCell({ lexemeId: item.id, columnId: column.column.id })
          "
        >
          <template v-if="isEditing(item.id, column.column.id)">
            <select
              v-if="isTheme(column.column)"
              ref="editor"
              class="fj-grid-editor"
              :data-edit-token="editing?.token"
              :value="editValue"
              :aria-label="column.column.label"
              @change="editorInput($event, item.id, column.column.id)"
              @keydown="onEditorKey($event, item.id, column.column.id)"
              @blur="editorBlur($event, item.id, column.column.id)"
            >
              <option value="">—</option>
              <option
                v-if="
                  editValue &&
                  !themeChoices(column.column, item.row).some(
                    (o) => o.value === editValue,
                  )
                "
                :value="editValue"
              >
                {{ editValue }}（原值）
              </option>
              <option
                v-for="option in themeChoices(column.column, item.row)"
                :key="option.value"
                :value="option.value"
              >
                {{ option.label }}
              </option>
            </select>
            <textarea
              v-else
              ref="editor"
              class="fj-grid-editor"
              :data-edit-token="editing?.token"
              :value="editValue"
              :aria-label="column.column.label"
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
            <span class="fj-grid-value" :class="{ 'opacity-30': !item.row }">
              <template v-if="item.row && column.column.sourceColumnLetter === 'CZ'">
                <span
                  v-for="sense in definitionSenses(item.row.cells[column.column.id])"
                  :key="sense.key"
                  class="fj-sense"
                >{{ sense.text }}</span>
              </template>
              <template v-else>{{
                item.row ? displayValue(item.row.cells[column.column.id]) : '⋯'
              }}</template>
            </span>
            <span
              v-if="pending[`${item.id}:${column.column.id}`]"
              class="fj-save-dot"
              title="正在保存"
            >•</span>
            <button
              v-if="item.row?.cells[column.column.id]?.commentCount"
              type="button"
              class="fj-comment-mark"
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
              v-if="acquiring === `${item.id}:${column.column.id}`"
              class="fj-save-dot"
            >⌛</span>
          </template>
          <span
            v-if="peerLock(item.id, column.column.id)"
            class="fj-lock"
            :title="`${peerLock(item.id, column.column.id)?.name || '協作者'}正在編輯`"
          >🔒 {{ peerLock(item.id, column.column.id)?.name || '協作者' }}</span>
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
  </div>
</template>

<script setup lang="ts">
import type {
  CellAddress,
  CellDraft,
  WorkspaceCell,
  WorkspaceColumn,
  WorkspacePresence,
  WorkspaceRow,
} from '~/types/faanjyut-workspace'
import { parseFaanjyutSenses } from '~shared/faanjyut-senses'
import { faanJyutCellInputValue } from '~/utils/faanjyutFormat'

type LayoutColumn = {
  column: WorkspaceColumn
  index: number
  left: number
  width: number
  frozen: boolean
}
type ThemeOption = {
  value: string
  label: string
  level: number
  parentValue?: string
}

const props = defineProps<{
  ids: string[]
  rows: WorkspaceRow[]
  columns: WorkspaceColumn[]
  widths: Record<string, number>
  frozenColumnIds: string[]
  selected: CellAddress | null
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
  themeOptions?: ThemeOption[]
}>()

const emit = defineEmits<{
  viewport: [index: number]
  select: [address: CellAddress]
  begin: [address: CellAddress, replacement?: string]
  input: [value: string]
  finish: [cancel?: boolean]
  navigate: [dx: number, dy: number, edit?: boolean]
  undo: []
  resize: [id: string, width: number]
  columnSettings: [column: WorkspaceColumn]
  toggleFreeze: [id: string]
  comments: [address: CellAddress]
  rowMenu: [id: string]
  copy: [address: CellAddress]
}>()

const viewport = ref<HTMLElement>()
const inputProxy = ref<HTMLTextAreaElement>()
const editor = ref<Array<HTMLTextAreaElement | HTMLSelectElement>>([])
const scrollTop = ref(0)
const scrollLeft = ref(0)
const viewportWidth = ref(1000)
const viewportHeight = ref(600)
const composing = ref(false)
const rowHeight = 44
const headerHeight = 36
const gutterWidth = 48
let observer: ResizeObserver | undefined
let frame = 0
let resizeCleanup: (() => void) | undefined
let compositionTimer: ReturnType<typeof setTimeout> | undefined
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
      ? 72
      : 108

const rawFrozenSet = computed(() => new Set(props.frozenColumnIds))
const rawFrozenWidth = computed(() =>
  props.columns
    .filter((c) => rawFrozenSet.value.has(c.id))
    .reduce((sum, c) => sum + (props.widths[c.id] || defaultWidth(c)), 0),
)
const rawFrozenCount = computed(
  () => props.columns.filter((c) => rawFrozenSet.value.has(c.id)).length,
)
const freezeEnabled = computed(
  () =>
    gutterWidth +
      rawFrozenWidth.value +
      (rawFrozenCount.value < props.columns.length ? 72 : 0) <=
    viewportWidth.value,
)

/** 凍結開啟時將凍結列統一置左，保證 position: sticky 累積偏移與鍵盤序一致 */
const orderedColumns = computed(() => {
  if (!freezeEnabled.value) return props.columns
  const frozenCols = props.columns.filter((c) => rawFrozenSet.value.has(c.id))
  const normalCols = props.columns.filter((c) => !rawFrozenSet.value.has(c.id))
  return [...frozenCols, ...normalCols]
})

const layout = computed<LayoutColumn[]>(() => {
  let left = gutterWidth
  return orderedColumns.value.map((column, index) => {
    const width = props.widths[column.id] || defaultWidth(column)
    const frozen = freezeEnabled.value && rawFrozenSet.value.has(column.id)
    const item: LayoutColumn = { column, index, left, width, frozen }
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
const frozen = computed(() => layout.value.filter((c) => c.frozen))
const leftPinnedWidth = computed(() =>
  frozen.value.reduce((sum, c) => sum + c.width, 0),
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

const renderedRows = computed(() => {
  const start = Math.max(0, Math.floor(scrollTop.value / rowHeight) - 5)
  const end = Math.min(
    props.ids.length,
    start + Math.min(120, Math.ceil(viewportHeight.value / rowHeight) + 12),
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
  const value = valueOf(cell)
  return value === '_' ? '' : value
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

const visibleRange = computed(() => ({
  start: Math.floor(scrollTop.value / rowHeight),
  end: Math.ceil(
    (scrollTop.value + viewportHeight.value - headerHeight) / rowHeight,
  ),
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

function normalizeHex(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const clean = raw.trim().replace(/^#/, '')
  if (/^[\da-f]{6}$/i.test(clean)) return `#${clean}`
  if (/^[\da-f]{3}$/i.test(clean)) {
    return `#${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
  }
  return raw
}

function isLightHexColor(hex: string): boolean {
  if (!/^#[\da-f]{6}$/i.test(hex)) return false
  const r = parseInt(hex.slice(1, 3), 16) / 255
  const g = parseInt(hex.slice(3, 5), 16) / 255
  const b = parseInt(hex.slice(5, 7), 16) / 255
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45
}

function headingStyle(item: LayoutColumn) {
  return {
    left: `${item.left}px`,
    width: `${item.width}px`,
    zIndex: item.frozen ? 22 : 1,
    ...(item.frozen ? { position: 'sticky' as const } : {}),
  }
}

function cellStyle(item: LayoutColumn, row?: WorkspaceRow) {
  const cell = row?.cells[item.column.id]
  const value = valueOf(cell)
  const isCleared = cell?.state === 'cleared'
  const customBg = normalizeHex(
    item.column.style?.backgroundColor || item.column.style?.color,
  )
  const customFg = normalizeHex(
    item.column.style?.foregroundColor || item.column.style?.defaultTextColor,
  )
  const editingCell = row ? isEditing(row.id, item.column.id) : false
  const selectedCell = row ? isSelected(row.id, item.column.id) : false
  const zIndex = editingCell
    ? item.frozen
      ? 9
      : 4
    : selectedCell
      ? item.frozen
        ? 8
        : 3
      : item.frozen
        ? 6
        : 1

  let backgroundColor: string
  let textColor: string
  if (!value) {
    backgroundColor = isCleared ? 'var(--fj-cleared)' : 'var(--fj-empty)'
    textColor = 'var(--fj-text)'
  } else if (value === '_') {
    backgroundColor = 'var(--fj-absent)'
    textColor = 'var(--fj-text)'
  } else {
    backgroundColor = customBg ?? 'var(--fj-filled)'
    textColor =
      customFg ??
      (customBg
        ? isLightHexColor(customBg)
          ? '#0f172a'
          : '#f8fafc'
        : 'var(--fj-text)')
  }

  return {
    left: `${item.left}px`,
    width: `${item.width}px`,
    zIndex,
    ...(item.frozen ? { position: 'sticky' as const } : {}),
    backgroundColor,
    color: textColor,
  }
}

function cellClasses(
  id: string,
  columnId: string,
  row: WorkspaceRow | undefined,
  frozenCol: boolean,
) {
  return {
    'fj-grid-current': isSelected(id, columnId),
    'fj-grid-editing': isEditing(id, columnId),
    'fj-grid-pinned': frozenCol,
    'fj-grid-loading': !row,
    'fj-cell-cleared': row?.cells[columnId]?.state === 'cleared',
  }
}

const isTheme = (column: WorkspaceColumn) =>
  ['DI', 'DJ', 'DK'].includes(column.sourceColumnLetter || '')

function themeChoices(column: WorkspaceColumn, row?: WorkspaceRow) {
  const level = ['DI', 'DJ', 'DK'].indexOf(column.sourceColumnLetter || '') + 1
  const parentColumn = props.columns.find(
    (c) => c.sourceColumnLetter === (level === 2 ? 'DI' : 'DJ'),
  )
  const parent = parentColumn ? valueOf(row?.cells[parentColumn.id]) : undefined
  return (props.themeOptions || []).filter(
    (option) =>
      option.level === level && (level === 1 || option.parentValue === parent),
  )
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

function clickCell(lexemeId: string, columnId: string) {
  if (isEditing(lexemeId, columnId)) return
  if (composing.value && props.editing) {
    pendingSelect = { lexemeId, columnId }
    return
  }
  emit('select', { lexemeId, columnId })
  focusGrid()
}

function onScroll() {
  if (!viewport.value) return
  scrollTop.value = viewport.value.scrollTop
  scrollLeft.value = viewport.value.scrollLeft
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
              (scrollTop.value + (viewportHeight.value - headerHeight) / 2) /
                rowHeight,
            ),
          ),
        ),
      )
    }
  })
}

function scrollToRow(index: number) {
  if (!viewport.value) return
  viewport.value.scrollTop = Math.max(0, index * rowHeight)
  onScroll()
}

function reveal(address: CellAddress) {
  const el = viewport.value
  if (!el) return
  const index = props.ids.indexOf(address.lexemeId)
  if (index < 0) return
  if (index * rowHeight < el.scrollTop) el.scrollTop = index * rowHeight
  else if (
    (index + 1) * rowHeight >
    el.scrollTop + el.clientHeight - headerHeight
  ) {
    el.scrollTop = (index + 1) * rowHeight - el.clientHeight + headerHeight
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

function onGridKey(event: KeyboardEvent) {
  if (event.isComposing || composing.value) return
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault()
    emit('undo')
    return
  }
  if (
    (event.ctrlKey || event.metaKey) &&
    event.key.toLowerCase() === 'c' &&
    props.selected
  ) {
    event.preventDefault()
    emit('copy', props.selected)
    return
  }
  const directions: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    PageUp: [0, -Math.floor(viewportHeight.value / rowHeight)],
    PageDown: [0, Math.floor(viewportHeight.value / rowHeight)],
  }
  const direction = directions[event.key]
  if (direction) {
    event.preventDefault()
    emit('navigate', ...direction)
    return
  }
  if ((event.key === 'Enter' || event.key === 'F2') && props.selected) {
    event.preventDefault()
    beginCell(props.selected)
    return
  }
  if (event.key === 'Tab' && hasNextEditable(event.shiftKey ? -1 : 1)) {
    event.preventDefault()
    emit('navigate', event.shiftKey ? -1 : 1, 0, true)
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
  beginCell(props.selected, text)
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
    emit(
      'input',
      (event.currentTarget as HTMLTextAreaElement | HTMLSelectElement).value,
    )
  }
}

function onEditorKey(event: KeyboardEvent, lexemeId: string, columnId: string) {
  if (!matchesEditor(event, lexemeId, columnId)) return
  if (event.isComposing || composing.value) return
  if (event.key === 'Enter' || event.key === 'Escape') {
    event.preventDefault()
    emit('finish', event.key === 'Escape')
    void nextTick(focusGrid)
  } else if (event.key === 'Tab' && hasNextEditable(event.shiftKey ? -1 : 1)) {
    event.preventDefault()
    emit('navigate', event.shiftKey ? -1 : 1, 0, true)
  }
}

function flushDeferredComposition(el?: HTMLTextAreaElement | HTMLSelectElement) {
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
  if (composing.value) {
    const targetEl = event.currentTarget as HTMLTextAreaElement | HTMLSelectElement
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
      Math.max(64, Math.min(640, width + next.clientX - start)),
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

function onResizerKeydown(event: KeyboardEvent, item: LayoutColumn) {
  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    emit('resize', item.column.id, Math.max(64, item.width - 16))
  } else if (event.key === 'ArrowRight') {
    event.preventDefault()
    emit('resize', item.column.id, Math.min(640, item.width + 16))
  } else if (event.key === 'Enter' || event.key === '0') {
    event.preventDefault()
    emit('resize', item.column.id, defaultWidth(item.column))
  }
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
    if (!viewport.value) return
    viewportWidth.value = viewport.value.clientWidth
    viewportHeight.value = viewport.value.clientHeight
  })
  if (viewport.value) observer.observe(viewport.value)
})

onDeactivated(clearCompositionState)

onBeforeUnmount(() => {
  clearCompositionState()
  observer?.disconnect()
  cancelAnimationFrame(frame)
  resizeCleanup?.()
})

defineExpose({
  scrollToRow,
  reveal,
  focusGrid,
  viewportWidth,
  orderedColumns,
  getAnchor: () => props.ids[Math.floor(scrollTop.value / rowHeight)],
})
</script>

<style scoped>
.fj-grid {
  --fj-empty: var(--ui-bg-elevated);
  --fj-absent: color-mix(in srgb, var(--ui-text) 22%, var(--ui-bg));
  --fj-cleared: #fef9c3;
  --fj-filled: var(--ui-bg);
  --fj-text: var(--ui-text);
  flex: 1;
  min-height: 0;
  overflow: auto;
  position: relative;
  background: var(--fj-empty);
  border: 1px solid var(--ui-border);
  overscroll-behavior: contain;
}
:global(.dark) .fj-grid {
  --fj-cleared: color-mix(in srgb, #f59e0b 16%, var(--ui-bg));
}
.fj-grid-surface {
  position: relative;
}
.fj-grid-header {
  position: sticky;
  top: 0;
  height: 36px;
  z-index: 20;
  display: flex;
  align-items: stretch;
  background: var(--fj-filled);
}
.fj-grid-heading {
  position: absolute;
  top: 0;
  height: 36px;
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 0 8px;
  border-right: 1px solid var(--ui-border);
  border-bottom: 1px solid var(--ui-border);
  background: var(--fj-filled);
  font-size: 13px;
  font-weight: 600;
}
.fj-grid-heading.fj-grid-pinned {
  flex: none;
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
  padding: 3px 6px;
  border-right: 1px solid var(--ui-border);
  border-bottom: 1px solid var(--ui-border);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  line-height: 18px;
  cursor: cell;
}
.fj-grid-cell.fj-grid-pinned {
  flex: none;
}
.fj-cell-cleared .fj-grid-value {
  opacity: 0.65;
}
.fj-grid-value {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  max-height: 36px;
  text-align: center;
}
.fj-sense {
  display: block;
}
.fj-grid-number {
  position: sticky;
  left: 0;
  flex: none;
  width: 48px;
  height: 100%;
  z-index: 12;
  display: flex;
  justify-content: center;
  align-items: center;
  background: var(--fj-filled);
  color: var(--fj-text);
  font-size: 11px;
  border-right: 1px solid #80808088;
  border-bottom: 1px solid #80808033;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.fj-grid-header-number {
  z-index: 25;
  cursor: default;
}
.fj-grid-current {
  outline: 2px solid #3280e8;
  outline-offset: -2px;
}
.fj-grid-editing {
  padding: 0;
}
.fj-grid-selected-row .fj-grid-number,
.fj-grid-active-heading {
  box-shadow: inset 0 -2px #3280e8;
}
.fj-grid-editor {
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: 3px 5px;
  margin: 0;
  border: 0;
  border-radius: 0;
  outline: 2px solid #3280e8;
  outline-offset: -2px;
  background: inherit;
  color: inherit;
  font: inherit;
  line-height: inherit;
  resize: none;
  overflow: auto;
  scrollbar-width: none;
}
.fj-grid-editor::-webkit-scrollbar {
  display: none;
}
.fj-grid-pinned {
  box-shadow: 1px 0 2px #0002;
}
.fj-column-resizer {
  position: absolute;
  right: -3px;
  top: 0;
  width: 7px;
  height: 100%;
  cursor: col-resize;
  z-index: 30;
  touch-action: none;
}
.fj-column-resizer:hover,
.fj-column-resizer:focus-visible {
  background: #3280e866;
  outline: none;
}
.fj-pin {
  font-size: 8px;
  margin-left: 3px;
  opacity: 0.6;
  cursor: pointer;
}
.fj-grid-number:focus-visible,
.fj-pin:focus-visible,
.fj-comment-mark:focus-visible {
  outline: 2px solid var(--jc-accent);
  outline-offset: -2px;
}
.fj-save-dot {
  position: absolute;
  bottom: 0;
  right: 3px;
  color: #3280e8;
  font-size: 13px;
}
.fj-comment-mark {
  position: absolute;
  top: -3px;
  right: 0;
  color: #b06f10;
  font-size: 13px;
  cursor: pointer;
}
.fj-error-mark {
  position: absolute;
  top: 1px;
  left: 2px;
  color: #e43e42;
  font-weight: bold;
}
.fj-lock {
  position: absolute;
  top: 0;
  right: 2px;
  max-width: 80%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--fj-text);
  background: var(--ui-bg-elevated);
  font-size: 10px;
  line-height: 14px;
  pointer-events: none;
}
.fj-remote-frame {
  position: absolute;
  inset: 1px;
  border: 2px solid;
  pointer-events: none;
  z-index: 11;
}
.fj-remote-frame > span {
  position: absolute;
  bottom: 0;
  right: 0;
  padding: 0 3px;
  max-width: 95%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: white;
  font-size: 9px;
  line-height: 12px;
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
  top: 50px;
  left: 20px;
  font-size: 14px;
}
</style>
