<template>
  <section class="fj-formula-bar" aria-label="格內容編輯欄">
    <div class="fj-fb-main">
      <div class="fj-fb-coord-wrap">
        <button
          v-if="!jumping"
          type="button"
          class="fj-fb-row-badge"
          title="輸入匯入時原表座標、詞條鍵或 #結果行 (Ctrl+G)"
          @click="openJump"
        >
          {{ selectedRow?.sourceRow && selectedColumn?.sourceColumnLetter ? selectedColumn.sourceColumnLetter + selectedRow.sourceRow : rowIndex > 0 ? '#' + rowIndex : '定位' }}
        </button>
        <input
          v-else
          ref="jumpInput"
          v-model="jumpText"
          type="text"
          placeholder="AC9160 或 #行號"
          class="fj-fb-jump-input"
          aria-label="匯入時原表座標、詞條鍵或 #結果行"
          @keydown.enter.prevent="!$event.isComposing && submitJump()"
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
        <button v-if="selectedColumn && isLanguageColumn(selectedColumn)" type="button" class="fj-fb-btn"
          :aria-pressed="favorite" :title="favorite ? '取消收藏此列' : '收藏此列'"
          @mousedown.prevent @click="emit('favorite', selectedColumn.id)">{{ favorite ? '★' : '☆' }}</button>

        <button
          v-if="selectedRow && visibleColumns.some(c => c.sourceColumnLetter === 'K')"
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
          ref="editorEl"
          @select="rememberSelection($event, editing)"
          @keyup="rememberSelection($event, editing)"
          @pointerup="rememberSelection($event, editing)"
          :value="currentText"
          :class="expanded ? 'fj-fb-textarea' : 'fj-fb-input'"
          :readonly="!canEditSelected"
          :placeholder="selected ? (canEditSelected ? (survey && survey === selected.columnId ? 'Enter 儲存並前往下一未填格' : 'Enter 儲存後' + (enterUp ? '上移' : '下移') + '，Alt+Enter 換行') : '此格只讀') : '點擊表格任一格開始閱覽或編輯'"
          :rows="expanded ? 4 : 1"
          spellcheck="false"
          @focus="handleFocus"
          @input="handleInput"
          @keydown="handleKeydown"
          @blur="handleBlur"
        />
      </div>

      <div class="fj-fb-actions">
        <UPopover v-if="selectedColumn && isLanguageColumn(selectedColumn) && canEditSelected && !survey">
          <button class="fj-fb-btn">補錄</button>
          <template #content="{ close }">
            <div class="grid text-sm p-2 gap-1">
              <button class="text-left p-2 hover:bg-muted" @click="emit('surveyStart', selectedColumn!.id, true); close()">從表底往上填</button>
              <button class="text-left p-2 hover:bg-muted" @click="emit('surveyStart', selectedColumn!.id, false); close()">從這裏開始</button>
            </div>
          </template>
        </UPopover>
        <template v-if="selectedColumn && isLanguageColumn(selectedColumn) && !survey">
          <button type="button" class="fj-fb-btn" title="上一個未填格 (Alt+↑)" @mousedown.prevent @click="emit('seekBlank', -1)">↑ 未填</button>
          <button type="button" class="fj-fb-btn" title="下一個未填格 (Alt+↓)" @mousedown.prevent @click="emit('seekBlank', 1)">↓ 未填</button>
        </template>
        <button v-if="selectedColumn && isLanguageColumn(selectedColumn) && !survey" class="fj-fb-btn" @click="emit('compare', selectedColumn.id)">比較</button>
        <button v-if="isTheme && selected && !blockedReason" class="fj-fb-btn" @click="emit('begin', selected)">編輯詞場</button>
        <button v-if="selected && (isDefinition || selectedColumn?.sourceColumnLetter === 'DD')" type="button"
          class="fj-fb-btn" @click="emit('meanings', selected.lexemeId)">釋義與語法</button>
        <button v-if="canEditSelected || symbolsVisible" type="button" class="fj-fb-btn"
          :aria-expanded="symbolsVisible" @mousedown.prevent @click="emit('symbols', !symbolsVisible)">符號</button>
        <button v-if="currentText" type="button" class="fj-fb-btn" :aria-pressed="inspect" @mousedown.prevent @click="inspect = !inspect">檢查字形</button>
        <UPopover v-if="blockedReason">
          <button class="fj-fb-btn">{{ blockedReason }} ▾</button>
          <template #content>
            <div class="grid p-2 gap-2 text-sm">
              <p v-if="sourceCell">原表位置 <strong>{{ sourceCell }}</strong></p>
              <p v-else>{{ selectedRow?.sourceKey }} {{ selectedColumn?.fullName || selectedColumn?.label }}</p>
              <button @click="emit('copyOriginal')">複製原文</button>
              <button @click="emit('openDetail')">查看詞條</button>
              <button v-if="writeEnabled" @click="emit('openComments')">寫批註</button>
            </div>
          </template>
        </UPopover>
        <button v-if="blockedReason && writeEnabled" type="button" class="fj-fb-btn" @click="emit('nextEditable')">下一可寫格</button>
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
          @mousedown.prevent
          @click="expanded = !expanded"
        >
          {{ expanded ? '收合' : '展開' }}
        </button>
        <button
          v-if="canEditSelected && isLanguageColumn(selectedColumn)"
          type="button"
          class="fj-fb-btn"
          title="標記為確認無此詞 (_)"
          @mousedown.prevent @click="emit('markAbsent')"
        >
          無此詞 _
        </button>
        <button
          v-if="canEditSelected && !isTheme && currentText"
          type="button"
          class="fj-fb-btn"
          title="清空此格"
          @mousedown.prevent @click="emit('clearCell')"
        >
          清空
        </button>
        <button
          v-if="selectedColumn?.sourceMeta?.note || (selectedColumn?.canEdit && isLanguageColumn(selectedColumn))"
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

    <FaanjyutGlyphInspector v-if="inspect && selected" :text="inspectText" :row-id="selected.lexemeId"
      :ids-column="columns.find(c => c.sourceColumnLetter === 'M')?.id" />
    <div
      v-if="symbolsVisible"
      class="fj-fb-symbols" :class="{ pinned: symbols }"
    >
      <FaanjyutNotationGuide :column="selectedColumn" />
      <button
        v-for="(sym, i) in symbolButtons"
        :key="i"
        type="button"
        class="fj-fb-sym-btn" :disabled="!canEditSelected"
        :title="sym.hint || sym.label" @mousedown.prevent @click="insertSymbol(sym.label)"
      >
        {{ sym.label }}
      </button>
      <span v-if="activeSense" class="fj-fb-ref-hint">
        <strong>{{ activeSense.symbol }} {{ senseText }}</strong>
        <button class="fj-fb-sym-btn" @mousedown.prevent @click="pinnedSense = pinnedSense ? undefined : activeSense">
          {{ pinnedSense ? '解除固定' : '固定此義' }}
        </button>
        <button v-if="!includeAll && visibleColumns.length < columns.length" class="fj-fb-sym-btn" @mousedown.prevent @click="includeAll = true">全行對照</button>
        <span v-if="referenceError">全行載入失敗</span>
        <button v-for="ref in matchingRefs" :key="ref.id" class="underline mx-1" :title="ref.raw"
          @mousedown.prevent @click="jumpReference(ref.id)">{{ ref.label }} {{ ref.raw }}</button>
      </span>
      <span v-else-if="!isDefinition" class="fj-fb-ref-hint">{{ referenceText(selectedRow?.definitionRaw || '', currentText) }}</span>
      <span v-else class="fj-fb-ref-hint">
        <span v-if="senseInfo.quotedSeparators">引文內 {{ senseInfo.quotedSeparators }} 個分隔符保留為原文。</span>
        <span v-for="(sense, i) in senseInfo.senses" :key="i">{{ sense.index }}. {{ sense.text }}　</span>
        {{ fullRow ? '全行' : '可見列' }}圈號引用（{{ references.length }}）
        <button v-for="item in references" :key="item.id" class="underline mx-1" type="button"
          :title="item.raw" @mousedown.prevent @click="jumpReference(item.id)">
          {{ item.label }} {{ item.refs.join('、') }}
        </button>
      </span>
      <span v-if="issues.length" class="fj-fb-ref-hint" role="status">{{ issues.join('；') }}</span>
    </div>
  </section>
</template>

<script setup lang="ts">
import { rememberSelection, focusEditor, insertAtSelection, senseSymbols, referenceText } from '~/utils/faanjyutInput'
import type {
  CellAddress,
  EditSession,
  WorkspaceColumn,
  WorkspaceRow,
} from '~/types/faanjyut-workspace'
import {
  getFaanjyutSenseWarnings, parseFaanjyutSenseReferences,
  parseFaanjyutSenses, senseReferenceSpans,
} from '~shared/faanjyut-senses'
import { isLanguageColumn } from '~/utils/faanjyutGrid'
import { getColumnSwatchStyle } from '~/utils/faanjyutColor'

const props = defineProps<{
  favorite: boolean
  symbols?: boolean
  enterUp?: boolean
  survey?: string
  selected: CellAddress | null
  selectedRow?: Omit<WorkspaceRow, 'cells'> & { cells?: WorkspaceRow['cells'] }
  selectedColumn?: WorkspaceColumn
  rowIndex: number
  totalRows: number
  value: string
  editing: EditSession | null
  writeEnabled: boolean
  sourceCell?: string
  blockedReason: string
  columns: WorkspaceColumn[]
  visibleColumns: WorkspaceColumn[]
  commentCount?: number
  isDark: boolean
}>()

const emit = defineEmits<{
  favorite: [id: string]
  symbols: [visible: boolean]
  seekBlank: [direction: -1 | 1]
  begin: [address: CellAddress]
  input: [value: string]
  sense: [value: { row: string; symbol: string; columns: string[] } | null]
  commit: [event: KeyboardEvent]
  compare: [id: string]
  surveyStart: [id: string, bottom: boolean]
  finish: [cancel?: boolean]
  nextEditable: []
  coordinate: [text: string]
  reference: [address: CellAddress]
  editTab: [event: KeyboardEvent]
  markAbsent: []
  clearCell: []
  copyOriginal: []
  openDetail: []
  openComments: []
  openHistory: []
  meanings: [id: string]
  openPhonetics: []
}>()

const expanded = ref(false)
const jumping = ref(false)
const jumpText = ref('')
const jumpInput = ref<HTMLInputElement>()
const editorEl = ref<HTMLTextAreaElement>()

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
  () => !!props.selected && props.writeEnabled && !props.blockedReason && !!props.selectedColumn?.canEdit && !isTheme.value,
)

const symbolsVisible = computed(() => props.symbols ?? (canEditSelected.value && (expanded.value || isEditingHere.value)))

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
    : { senses: [], warnings: [], quotedSeparators: 0 },
)

const inspect = ref(false)
watch(() => props.selected, () => { inspect.value = false })
const inspectText = computed(() => {
  const range = props.editing?.cursor ?? [editorEl.value?.selectionStart, editorEl.value?.selectionEnd]
  return currentText.value.slice(range[0], range[1]) || currentText.value
})
const pinnedSense = ref<ReturnType<typeof senseReferenceSpans>[number]>()
const activeSense = computed(() => {
  if (!isEditingHere.value || !isLanguageColumn(props.selectedColumn)) return
  const cursor = props.editing?.cursor?.[0] ?? currentText.value.length
  return pinnedSense.value ?? senseReferenceSpans(currentText.value).find(s => s.start <= cursor && s.end >= cursor)
})
const senseText = computed(() => {
  const matches = parseFaanjyutSenses(props.selectedRow?.definitionRaw || '').senses
    .filter(s => s.index === activeSense.value?.index)
  return !matches.length ? '找不到對應義項' : matches.length > 1 ? '義項編號重複，請核對' : matches[0]!.text
})
const includeAll = ref(false)
const referenceError = ref(false)
watch(() => props.editing, () => {
  pinnedSense.value = undefined
  includeAll.value = false
})
const fullRow = shallowRef<WorkspaceRow>()
watch(() => (isDefinition.value || includeAll.value) && isEditingHere.value ? props.selected?.lexemeId : undefined, async (id, _, onCleanup) => {
  fullRow.value = undefined
  if (!id || props.visibleColumns.length === props.columns.length) return
  referenceError.value = false
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  try {
    const { data } = await $fetch<{ data: { rows: WorkspaceRow[] } }>('/api/faanjyut/window', {
      method: 'POST', body: { ids: [id], columnIds: props.columns.map(c => c.id) }, signal: controller.signal,
    })
    if (!controller.signal.aborted) fullRow.value = data.rows[0]
  } catch {
    if (!controller.signal.aborted) {
      includeAll.value = false
      referenceError.value = true
    }
  }
}, { immediate: true })

const references = computed(() => {
  if (!isDefinition.value && !activeSense.value) return []
  const cells = { ...fullRow.value?.cells }
  for (const col of props.visibleColumns) cells[col.id] = props.selectedRow?.cells?.[col.id]
  return (fullRow.value ? props.columns : props.visibleColumns).flatMap(column => {
    const raw = cells[column.id]?.raw
    if (column.sourceColumnLetter === 'CZ' || !raw) return []
    const refs = parseFaanjyutSenseReferences(raw)
    return refs.length ? [{ id: column.id, label: column.label, raw, refs }] : []
  })
})

const matchingRefs = computed(() => references.value.filter(item =>
  item.id !== props.selected?.columnId && item.refs.includes(activeSense.value?.index ?? 0) &&
  isLanguageColumn(props.columns.find(c => c.id === item.id))))
watchEffect(() => {
  const sense = activeSense.value
  emit('sense', sense && props.selected ? {
    row: props.selected.lexemeId, symbol: sense.symbol, columns: matchingRefs.value.map(r => r.id),
  } : null)
})
const issues = computed(() => {
  if (!isEditingHere.value) return []
  if (isDefinition.value) return getFaanjyutSenseWarnings(currentText.value, references.value, props.editing?.baseValue)
  if (!parseFaanjyutSenseReferences(currentText.value).length) return []
  return getFaanjyutSenseWarnings(props.selectedRow?.definitionRaw ?? '', [{ label: props.selectedColumn?.label ?? '', raw: currentText.value }])
})

function jumpReference(columnId: string) {
  if (props.selected) emit('reference', { lexemeId: props.selected.lexemeId, columnId })
}

const symbolButtons = computed(() => senseSymbols(isDefinition.value ? currentText.value : props.selectedRow?.definitionRaw || '', isDefinition.value, props.selectedColumn))

function openJump() {
  jumpText.value = props.selectedRow?.sourceRow && props.selectedColumn?.sourceColumnLetter
    ? props.selectedColumn.sourceColumnLetter + props.selectedRow.sourceRow : props.rowIndex > 0 ? '#' + props.rowIndex : ''
  jumping.value = true
  void nextTick(() => {
    jumpInput.value?.focus()
    jumpInput.value?.select()
  })
}

function submitJump() {
  jumping.value = false
  if (jumpText.value.trim()) emit('coordinate', jumpText.value.trim())
}

function handleFocus() {
  if (isEditingHere.value && props.editing?.cursor) focusEditor(editorEl.value, props.editing)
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
  if (e.key === 'Tab' && isEditingHere.value) {
    emit('editTab', e)
    return
  }
  if (e.key === 'Enter' && e.altKey) {
    e.preventDefault()
    expanded.value = true
    insertSymbol('\n')
    return
  }
  if (e.key === 'Enter') {
    e.preventDefault()
    emit('commit', e)
    editorEl.value?.blur()
  } else if (e.key === 'Escape') {
    e.preventDefault()
    emit('finish', true)
    editorEl.value?.blur()
  }
}

function handleBlur(e: FocusEvent) {
  rememberSelection(e, props.editing)
  const next = e.relatedTarget as HTMLElement | null
  if (next?.closest('.fj-fb-sym-btn, .fj-grid-editor')) return
  if (isEditingHere.value) emit('finish', false)
}

function insertSymbol(text: string) {
  if (!props.selected || !canEditSelected.value) return
  if (!isEditingHere.value) emit('begin', props.selected)
  insertAtSelection(props.editing, editorEl.value, text)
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
  position: relative;
  border-bottom: 1px solid var(--fj-border);
  background: var(--fj-surface);
  color: var(--fj-ink);
  flex-shrink: 0;
}
.fj-fb-main {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 8px;
  min-height: 32px;
  overflow-x: auto;
}
.fj-fb-coord-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  max-width: 340px;
}
.fj-fb-row-badge {
  border: 1px solid var(--fj-border);
  padding: 2px 6px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  cursor: pointer;
}
.fj-fb-jump-input {
  width: 126px;
  height: 24px;
  border: 1px solid var(--jc-accent);
  padding: 0 4px;
  font-size: 12px;
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
}
.fj-fb-col-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 150px;
  padding: 2px 7px;
  font-size: 12px;
  font-weight: 600;
  border: 1px solid var(--fj-grid-head-border);
  cursor: pointer;
}
.fj-fb-col-letter {
  font-family: var(--jc-font-mono);
  font-size: 10px;
  opacity: 0.78;
}
.fj-fb-col-empty {
  font-size: 11px;
  color: var(--fj-muted);
  padding: 0 4px;
}
.fj-fb-headword {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 15px;
  font-weight: 700;
  padding: 0 4px;
  color: var(--fj-ink);
  cursor: pointer;
}
.fj-fb-input-wrap {
  flex: 1;
  min-width: 180px;
  display: flex;
}
.fj-fb-input {
  resize: none;
  width: 100%;
  height: 26px;
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  padding: 2px 8px;
  font-size: 13px;
  color: var(--fj-ink);
}
.fj-fb-textarea {
  width: 100%;
  min-height: 74px;
  max-height: 156px;
  border: 1px solid var(--jc-accent);
  background: var(--fj-surface-soft);
  padding: 4px 8px;
  font-size: 13px;
  line-height: 1.45;
  color: var(--fj-ink);
  resize: vertical;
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
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  padding: 2px 7px;
  height: 24px;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}
.fj-fb-btn:hover,
.fj-fb-btn[aria-expanded=true],
.fj-fb-btn.active {
  border-color: var(--jc-accent);
  color: var(--jc-accent);
}
.fj-fb-meta {
  font-size: 11px;
  color: var(--fj-muted);
  white-space: nowrap;
}
.fj-fb-warn {
  font-size: 11px;
  color: var(--fj-warn);
  background: rgba(245, 158, 11, 0.16);
  padding: 2px 6px;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fj-fb-symbols {
  position: absolute;
  inset-inline: 0;
  bottom: 100%;
  z-index: 32;
  box-shadow: 0 -3px 10px #0001;
  max-height: min(84px, 14vh);
  overflow: auto;
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  padding: 3px 8px 4px;
  border-top: 1px solid var(--fj-hairline);
  background: var(--fj-surface-soft);
}
.fj-fb-symbols.pinned {
  position: static;
  box-shadow: none;
  height: 36px;
  flex-wrap: nowrap;
  white-space: nowrap;
  scrollbar-width: thin;
}
.fj-fb-sym-btn:disabled { opacity: .55; cursor: default; }
.fj-fb-sym-label {
  font-size: 11px;
  color: var(--fj-muted);
  margin-right: 2px;
}
.fj-fb-sym-btn {
  border: 1px solid var(--fj-border);
  background: var(--fj-surface);
  color: var(--fj-ink);
  padding: 1px 6px;
  font-size: 12px;
  cursor: pointer;
}
.fj-fb-sym-btn:hover {
  border-color: var(--jc-accent);
  color: var(--jc-accent);
}
.fj-fb-ref-hint {
  flex: 1 1 220px;
  overflow-wrap: anywhere;
  font-size: 11px;
  color: var(--fj-warn);
}
</style>
