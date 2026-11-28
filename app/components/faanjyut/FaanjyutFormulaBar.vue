<template>
  <section class="fj-formula-bar" aria-label="格內容編輯欄">
    <div class="fj-fb-main">
      <div class="fj-fb-coord-wrap">
        <button
          v-if="!jumping"
          type="button"
          class="fj-fb-row-badge"
          title="點擊跳轉行號 (Ctrl+G)"
          @click="openJump"
        >
          {{ rowIndex > 0 ? `#${rowIndex}` : '#—' }}
        </button>
        <input
          v-else
          ref="jumpInput"
          v-model="jumpText"
          type="number"
          min="1"
          :max="totalRows || 1"
          class="fj-fb-jump-input"
          aria-label="輸入行號"
          @keydown.enter.prevent="submitJump"
          @keydown.esc.prevent="jumping = false"
          @blur="jumping = false"
        />

        <button
          v-if="selectedColumn"
          type="button"
          class="fj-fb-col-badge"
          :style="columnSwatch"
          :title="selectedColumn.fullName || selectedColumn.label"
          @click="emit('openDetail')"
        >
          <span class="truncate">{{ selectedColumn.label }}</span>
          <span v-if="selectedColumn.sourceColumnLetter" class="fj-fb-col-letter">{{ selectedColumn.sourceColumnLetter }}</span>
        </button>
        <span v-else class="fj-fb-col-empty">未選中</span>

        <button
          v-if="selectedRow"
          type="button"
          class="fj-fb-headword jc-headword-rare-font"
          title="開啟詞條詳情"
          @click="emit('openDetail')"
        >
          {{ selectedRow.representativeChar?.display || selectedRow.representativeChar?.raw || selectedRow.sourceKey }}
        </button>
      </div>

      <div class="fj-fb-input-wrap">
        <textarea
          v-if="expanded"
          ref="editorEl"
          :value="currentText"
          class="fj-fb-textarea"
          :readonly="!canEditSelected"
          :placeholder="selected ? (canEditSelected ? '輸入內容，Enter 儲存，Alt+Enter 換行' : '此格只讀') : '點擊表格任一格開始閱覽或編輯'"
          rows="4"
          spellcheck="false"
          @focus="handleFocus"
          @input="handleInput"
          @keydown="handleKeydown"
          @blur="handleBlur"
        />
        <input
          v-else
          ref="editorEl"
          :value="currentText"
          class="fj-fb-input"
          :readonly="!canEditSelected"
          :placeholder="selected ? (canEditSelected ? '編輯此格… (Enter 提交 / Alt+Enter 換行)' : '此格只讀') : '點擊表格任一格開始閱覽或編輯'"
          spellcheck="false"
          @focus="handleFocus"
          @input="handleInput"
          @keydown="handleKeydown"
          @blur="handleBlur"
        />
      </div>

      <div class="fj-fb-actions">
        <span
          v-if="isDefinition && senseInfo.warnings.length"
          class="fj-fb-warn"
          :title="senseInfo.warnings.join('；')"
        >
          ! {{ senseInfo.warnings[0] }}
        </span>
        <span
          v-else-if="isDefinition && senseInfo.senses.length"
          class="fj-fb-meta"
        >
          {{ senseInfo.senses.length }} 義項
        </span>
        <button
          v-if="selected"
          type="button"
          class="fj-fb-btn"
          :class="{ active: expanded }"
          :title="expanded ? '收合編輯框' : '展開多行編輯'"
          @click="expanded = !expanded"
        >
          {{ expanded ? '收合' : '展開' }}
        </button>
        <button
          v-if="canEditSelected && !isTheme"
          type="button"
          class="fj-fb-btn"
          title="標記為確認無此詞 (_)"
          @click="emit('markAbsent')"
        >
          無此詞 _
        </button>
        <button
          v-if="canEditSelected && !isTheme && currentText"
          type="button"
          class="fj-fb-btn"
          title="清空此格"
          @click="emit('clearCell')"
        >
          清空
        </button>
        <button
          v-if="selectedColumn?.sourceMeta?.note"
          type="button"
          class="fj-fb-btn"
          title="查看本列音系與記音規範"
          @click="emit('openPhonetics')"
        >
          音系
        </button>
        <button
          v-if="selected"
          type="button"
          class="fj-fb-btn"
          @click="emit('openComments')"
        >
          批註<template v-if="commentCount"> {{ commentCount }}</template>
        </button>
        <button
          v-if="selected"
          type="button"
          class="fj-fb-btn"
          @click="emit('openHistory')"
        >
          歷史
        </button>
      </div>
    </div>

    <div
      v-if="canEditSelected && !isTheme && (expanded || isEditingHere)"
      class="fj-fb-symbols"
    >
      <span class="fj-fb-sym-label">符號</span>
      <button
        v-for="sym in symbolButtons"
        :key="sym.label"
        type="button"
        class="fj-fb-sym-btn"
        @mousedown.prevent="insertSymbol(sym.insert, sym.cursorOffset)"
      >
        {{ sym.label }}
      </button>
      <span v-if="isDefinition && affectedCircleRefs.length" class="fj-fb-ref-hint">
        本行圈號引用：{{ affectedCircleRefs.join('、') }}
      </span>
    </div>
  </section>
</template>

<script setup lang="ts">
import type {
  CellAddress,
  EditSession,
  WorkspaceColumn,
  WorkspaceRow,
} from '~/types/faanjyut-workspace'
import {
  getFaanjyutSenseReferenceWarnings,
  parseFaanjyutSenses,
} from '~shared/faanjyut-senses'
import { getColumnSwatchStyle } from '~/utils/faanjyutColor'

const props = defineProps<{
  selected: CellAddress | null
  selectedRow?: Omit<WorkspaceRow, 'cells'> & { cells?: WorkspaceRow['cells'] }
  selectedColumn?: WorkspaceColumn
  rowIndex: number
  totalRows: number
  value: string
  editing: EditSession | null
  writeEnabled: boolean
  columns: WorkspaceColumn[]
  commentCount?: number
  isDark: boolean
}>()

const emit = defineEmits<{
  begin: [address: CellAddress]
  input: [value: string]
  finish: [cancel?: boolean]
  jumpRow: [row: number]
  markAbsent: []
  clearCell: []
  openDetail: []
  openComments: []
  openHistory: []
  openPhonetics: []
}>()

const expanded = ref(false)
const jumping = ref(false)
const jumpText = ref('')
const jumpInput = ref<HTMLInputElement>()
const editorEl = ref<HTMLInputElement | HTMLTextAreaElement>()

const isEditingHere = computed(
  () =>
    !!props.selected &&
    !!props.editing &&
    props.editing.lexemeId === props.selected.lexemeId &&
    props.editing.columnId === props.selected.columnId,
)

const isTheme = computed(() =>
  ['DI', 'DJ', 'DK'].includes(props.selectedColumn?.sourceColumnLetter || ''),
)

const isDefinition = computed(
  () => props.selectedColumn?.sourceColumnLetter === 'CZ',
)

const canEditSelected = computed(
  () => !!props.selected && props.writeEnabled && !!props.selectedColumn?.canEdit,
)

const currentText = computed(() =>
  isEditingHere.value ? (props.editing?.value ?? '') : props.value,
)

const columnSwatch = computed(() =>
  props.selectedColumn
    ? getColumnSwatchStyle(props.selectedColumn, props.isDark)
    : {},
)

const senseInfo = computed(() =>
  isDefinition.value
    ? parseFaanjyutSenses(currentText.value)
    : { senses: [], warnings: [] },
)

const affectedCircleRefs = computed(() => {
  if (!isDefinition.value || !props.selectedRow?.cells) return []
  const warnings: string[] = []
  for (const [colId, cell] of Object.entries(props.selectedRow.cells)) {
    if (!cell?.raw) continue
    const col = props.columns.find((c) => c.id === colId)
    if (!col || col.sourceColumnLetter === 'CZ') continue
    const w = getFaanjyutSenseReferenceWarnings(cell.raw, senseInfo.value.senses)
    if (w.length) warnings.push(`${col.label}(${w.length})`)
  }
  return warnings.slice(0, 6)
})

const symbolButtons = computed(() => {
  if (isDefinition.value) {
    return [
      { label: '{1}', insert: '{1}', cursorOffset: 0 },
      { label: '$', insert: '$', cursorOffset: 0 },
      { label: '～', insert: '～', cursorOffset: 0 },
      { label: '｜', insert: '｜', cursorOffset: 0 },
      { label: '『』', insert: '『』', cursorOffset: -1 },
      { label: '〔〕', insert: '〔〕', cursorOffset: -1 },
      { label: '[]', insert: '[]', cursorOffset: -1 },
      { label: '（）', insert: '（）', cursorOffset: -1 },
      { label: '⟨꞉⟩', insert: '⟨꞉⟩', cursorOffset: -1 },
      { label: '«»', insert: '«»', cursorOffset: -1 },
      { label: '〖〗', insert: '〖〗', cursorOffset: -1 },
    ]
  }
  return [
    { label: '①', insert: '①', cursorOffset: 0 },
    { label: '②', insert: '②', cursorOffset: 0 },
    { label: '③', insert: '③', cursorOffset: 0 },
    { label: '④', insert: '④', cursorOffset: 0 },
    { label: '⑤', insert: '⑤', cursorOffset: 0 },
    { label: '*', insert: '*', cursorOffset: 0 },
    { label: "'", insert: "'", cursorOffset: 0 },
    { label: '/', insert: '/', cursorOffset: 0 },
    { label: ';', insert: ';', cursorOffset: 0 },
  ]
})

function openJump() {
  jumpText.value = props.rowIndex > 0 ? String(props.rowIndex) : ''
  jumping.value = true
  void nextTick(() => {
    jumpInput.value?.focus()
    jumpInput.value?.select()
  })
}

function submitJump() {
  const n = Number(jumpText.value)
  jumping.value = false
  if (Number.isInteger(n) && n >= 1) emit('jumpRow', n)
}

function handleFocus() {
  if (props.selected && canEditSelected.value && !isEditingHere.value) {
    emit('begin', props.selected)
  }
}

function handleInput(e: Event) {
  if (!canEditSelected.value) return
  const val = (e.target as HTMLInputElement | HTMLTextAreaElement).value
  if (!isEditingHere.value && props.selected) {
    emit('begin', props.selected)
  }
  emit('input', val)
}

function handleKeydown(e: KeyboardEvent) {
  if (e.isComposing) return
  if (e.key === 'Enter' && (e.altKey || e.shiftKey)) {
    if (!expanded.value) {
      e.preventDefault()
      expanded.value = true
      const next = `${currentText.value}\n`
      emit('input', next)
      void nextTick(() => editorEl.value?.focus())
    }
    return
  }
  if (e.key === 'Enter') {
    e.preventDefault()
    emit('finish', false)
    editorEl.value?.blur()
  } else if (e.key === 'Escape') {
    e.preventDefault()
    emit('finish', true)
    editorEl.value?.blur()
  }
}

function handleBlur(e: FocusEvent) {
  const next = e.relatedTarget as HTMLElement | null
  if (next?.closest('.fj-formula-bar')) return
  if (isEditingHere.value) emit('finish', false)
}

function insertSymbol(text: string, cursorOffset: number) {
  if (!props.selected || !canEditSelected.value) return
  if (!isEditingHere.value) emit('begin', props.selected)
  const el = editorEl.value
  const base = currentText.value
  const start = el?.selectionStart ?? base.length
  const end = el?.selectionEnd ?? base.length
  const nextVal = base.slice(0, start) + text + base.slice(end)
  emit('input', nextVal)
  void nextTick(() => {
    const target = editorEl.value
    if (!target) return
    target.focus()
    const pos = start + text.length + cursorOffset
    target.setSelectionRange(pos, pos)
  })
}

watch(
  () => props.selected?.columnId,
  () => {
    if (props.selectedColumn?.sourceColumnLetter !== 'CZ' && currentText.value.length < 80) {
      expanded.value = false
    }
  },
)

defineExpose({ openJump })
</script>

<style scoped>
.fj-formula-bar {
  border-bottom: 1px solid var(--jc-border);
  background: var(--jc-canvas);
  flex-shrink: 0;
}
:global(.dark) .fj-formula-bar {
  border-bottom-color: var(--jc-dark-border);
  background: var(--jc-dark-surface);
}
.fj-fb-main {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 8px;
  min-height: 32px;
}
.fj-fb-coord-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
  shrink: 0;
  max-width: 340px;
}
.fj-fb-row-badge {
  border: 1px solid var(--jc-border);
  padding: 2px 6px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  background: var(--jc-canvas-soft);
  color: var(--jc-ink);
  cursor: pointer;
}
:global(.dark) .fj-fb-row-badge {
  border-color: var(--jc-dark-border);
  background: var(--jc-dark-bg);
  color: #e2e8f0;
}
.fj-fb-jump-input {
  width: 68px;
  height: 24px;
  border: 1px solid var(--jc-accent);
  padding: 0 4px;
  font-size: 12px;
  background: var(--jc-canvas);
  color: var(--jc-ink);
}
:global(.dark) .fj-fb-jump-input {
  background: var(--jc-dark-bg);
  color: #f8fafc;
}
.fj-fb-col-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 150px;
  padding: 2px 7px;
  font-size: 12px;
  font-weight: 600;
  border: 1px solid rgba(15, 23, 42, 0.22);
  cursor: pointer;
}
.fj-fb-col-letter {
  font-family: var(--jc-font-mono);
  font-size: 10px;
  opacity: 0.78;
}
.fj-fb-col-empty {
  font-size: 11px;
  color: var(--jc-muted);
  padding: 0 4px;
}
.fj-fb-headword {
  font-size: 15px;
  font-weight: 700;
  padding: 0 4px;
  cursor: pointer;
}
.fj-fb-input-wrap {
  flex: 1;
  min-width: 0;
  display: flex;
}
.fj-fb-input {
  width: 100%;
  height: 26px;
  border: 1px solid var(--jc-border);
  background: var(--jc-canvas-soft);
  padding: 2px 8px;
  font-size: 13px;
  color: var(--jc-ink);
}
.fj-fb-textarea {
  width: 100%;
  min-height: 74px;
  max-height: 156px;
  border: 1px solid var(--jc-accent);
  background: var(--jc-canvas);
  padding: 4px 8px;
  font-size: 13px;
  line-height: 1.45;
  color: var(--jc-ink);
  resize: vertical;
}
:global(.dark) .fj-fb-input,
:global(.dark) .fj-fb-textarea {
  border-color: var(--jc-dark-border);
  background: var(--jc-dark-bg);
  color: #f8fafc;
}
.fj-fb-input:focus-visible,
.fj-fb-textarea:focus-visible,
.fj-fb-btn:focus-visible,
.fj-fb-row-badge:focus-visible,
.fj-fb-col-badge:focus-visible {
  outline: 2px solid var(--jc-accent);
  outline-offset: -1px;
}
.fj-fb-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.fj-fb-btn {
  border: 1px solid var(--jc-border);
  background: var(--jc-canvas);
  color: var(--jc-ink);
  padding: 2px 7px;
  height: 24px;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}
.fj-fb-btn:hover,
.fj-fb-btn.active {
  border-color: var(--jc-accent);
  color: var(--jc-accent);
}
:global(.dark) .fj-fb-btn {
  border-color: var(--jc-dark-border);
  background: var(--jc-dark-bg);
  color: #e2e8f0;
}
.fj-fb-meta {
  font-size: 11px;
  color: var(--jc-muted);
  white-space: nowrap;
}
.fj-fb-warn {
  font-size: 11px;
  color: #b45309;
  background: #fef3c7;
  padding: 2px 6px;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:global(.dark) .fj-fb-warn {
  background: rgba(245, 158, 11, 0.2);
  color: #fcd34d;
}
.fj-fb-symbols {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  padding: 3px 8px 4px;
  border-top: 1px solid var(--jc-hairline);
  background: var(--jc-canvas-soft);
}
:global(.dark) .fj-fb-symbols {
  border-top-color: var(--jc-dark-border);
  background: var(--jc-dark-bg);
}
.fj-fb-sym-label {
  font-size: 11px;
  color: var(--jc-muted);
  margin-right: 2px;
}
.fj-fb-sym-btn {
  border: 1px solid var(--jc-border);
  background: var(--jc-canvas);
  color: var(--jc-ink);
  padding: 1px 6px;
  font-size: 12px;
  cursor: pointer;
}
.fj-fb-sym-btn:hover {
  border-color: var(--jc-accent);
  color: var(--jc-accent);
}
:global(.dark) .fj-fb-sym-btn {
  border-color: var(--jc-dark-border);
  background: var(--jc-dark-surface);
  color: #f8fafc;
}
.fj-fb-ref-hint {
  margin-left: auto;
  font-size: 11px;
  color: #b45309;
}
:global(.dark) .fj-fb-ref-hint {
  color: #fcd34d;
}
</style>
