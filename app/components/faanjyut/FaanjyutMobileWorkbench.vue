<template>
  <div class="fj-mobile" :class="{ 'is-grid': viewMode === 'grid' }">
    <div class="fj-m-topbar">
      <slot name="find" />
      <button
        type="button"
        class="fj-m-icon-btn"
        :class="{ active: hasActiveFilters }"
        aria-label="篩選"
        @click="filterText = searchText; scopeDraft = scope; stateDraft = cellFilter; filterSheetOpen = true"
      >
        篩
      </button>
      <button
        type="button"
        class="fj-m-icon-btn"
        aria-label="列管理"
        v-if="!task" @click="columnsSheetOpen = true"
      >
        列
      </button>
      <button
        v-if="canCreate"
        type="button"
        class="fj-m-icon-btn"
        aria-label="新增詞條"
        @click="emit('openCreate')"
      >
        +
      </button>
    </div>

    <div class="fj-m-subbar">
      <button
        type="button"
        class="fj-m-chip"
        :class="{ active: viewMode === 'cards' }"
        @click="viewMode = 'cards'"
      >
        卡片
      </button>
      <button
        type="button"
        class="fj-m-chip"
        :class="{ active: viewMode === 'grid' }"
        @click="viewMode = 'grid'"
      >
        網格
      </button>
      <button class="fj-m-chip" type="button" @click="emit('reconnect')">{{ syncLabel }}</button>
      <slot name="display" />
      <span class="fj-m-count">{{ totalRows.toLocaleString() }} 行 <span class="ml-2">{{ visibleColumns.length }} 列</span></span>
      <button
        v-if="draftCount > 0"
        type="button"
        class="fj-m-chip warn"
        @click="emit('openDrafts')"
      >
        草稿與待辦 {{ draftCount }}
      </button>
      <button type="button" class="fj-m-chip" @click="emit('openActivity')">
        最近修改
      </button>
    </div>

    <div v-if="viewMode === 'cards'" ref="cardScrollEl" class="fj-m-cards">
      <button v-if="windowStart" class="fj-m-load-more" :disabled="loading" @click="emit('jump', windowStart)">上一批詞條</button>
      <article v-for="(row, idx) in rows" :key="row.id" :data-row="row.id" class="fj-m-card" :class="{ current: selected?.lexemeId === row.id || rowTarget === row.id }">
        <span v-if="row.id === selected?.lexemeId" class="sr-only" aria-live="polite">{{ columns.find(c => c.id === selected?.columnId)?.label }}，{{ cellDisplay(row.cells[selected.columnId]) }}</span>
        <header class="fj-m-card-head">
          <button
            type="button"
            v-if="visibleColumns.some(c => c.sourceColumnLetter === 'K')" class="fj-m-headword jc-headword-rare-font" :class="{ 'ring-1': isCurrent(row, 'K') }"
            @click="openHeader(row, 'K')"
          >
            {{ row.representativeChar?.display || row.representativeChar?.raw || '—' }}
          </button>
          <button type="button" class="fj-m-pron" :class="{ 'ring-1': isCurrent(row, 'A') }" @click="openHeader(row, 'A')">
            {{ row.compositePronunciation?.display || row.compositePronunciation?.raw || '綜合音' }}
          </button>
          <button type="button" class="fj-m-key" @click="emit('openDetail', row.id)"><span>#{{ windowStart + idx + 1 }}</span> <strong>{{ row.sourceKey }}</strong> 詳情</button>
          <button
            v-if="writeEnabled && (row.canWithdraw || access.move || access.merge || access.split || access.delete)"
            type="button"
            class="fj-m-more"
            :aria-label="(row.representativeChar?.display || row.sourceKey) + ' 詞條操作'"
            @click="emit('openRowMenu', row.id, $event)"
          >
            ⋯
          </button>
        </header>

        <button type="button" class="fj-m-def" @click="openHeader(row, 'CZ')">
          <FaanjyutCellText definition :brief="display.brief" :text="row.definitionRaw || '—'" />
        </button>
        <div class="fj-m-dialects">
          <button
            v-for="col in columnsFor(row.id)"
            :key="col.id"
            type="button"
            class="fj-m-dialect-chip"
            :class="{ current: selected?.lexemeId === row.id && selected.columnId === col.id }"
            @click="openCellSheet(row, col)"
          >
            <span class="fj-m-d-label" :style="swatchStyle(col)">{{ col.label }}</span>
            <span class="fj-m-d-val">
              <FaanjyutCellText :column="col" :text="cellDisplay(row.cells[col.id])" />
              <span v-if="row.cells[col.id]?.commentCount" class="fj-m-c-badge">
                備註 {{ row.cells[col.id]?.commentCount }}
              </span>
            </span>
          </button>
          <button v-if="prioritized.length > 12" type="button" class="fj-m-chip" @click="expandedColumns.has(row.id) ? expandedColumns.delete(row.id) : expandedColumns.add(row.id)">
            {{ expandedColumns.has(row.id) ? '收起' : '另有 ' + (prioritized.length - 12) + ' 列' }}
          </button>
        </div>
      </article>

      <div v-if="!rows.length" class="fj-m-empty">
        {{ error ? '加載失敗' : loading ? '加載中…' : '沒有符合條件的詞條' }}
      </div>

      <div v-if="totalRows > windowStart + rows.length" class="fj-m-pager">
        <button type="button" class="fj-m-load-more" :disabled="loading" @click="emit('jump', windowStart + rows.length + 1)">
          加載下一批詞條（當前 {{ windowStart + 1 }}–{{ windowStart + rows.length }} / {{ totalRows }}）
        </button>
      </div>
    </div>

    <UModal :open="sheetOpen" @update:open="!$event && closeSheet()" :title="sheetTitle" :ui="{ content: 'rounded-none' }">
      <template #content>
        <div v-if="sheetRow && sheetCol" class="fj-m-sheet">
          <header class="fj-m-sheet-head">
            <div class="fj-m-sheet-title">
              <span class="jc-headword-rare-font text-lg font-bold">
                {{ sheetRow.compositePronunciation?.display || sheetRow.compositePronunciation?.raw || sheetRow.sourceKey }}
              </span>
              <span class="fj-m-d-label" :style="swatchStyle(sheetCol)">{{ sheetCol.label }}</span>
              <small v-if="isLanguageColumn(sheetCol) && !display.hideProgress">已填 {{ sheetCol.filledCount }}</small>
            </div>
            <button type="button" class="fj-m-icon-btn" aria-label="關閉" @click="closeSheet()">
              ×
            </button>
          </header>

          <div class="fj-m-sheet-body">
            <textarea
              ref="inputEl"
              @select="rememberSelection($event, editing)"
              @keyup="rememberSelection($event, editing)"
              @pointerup="rememberSelection($event, editing)"
              :value="sheetValue"
              @input="emit('input', ($event.target as HTMLTextAreaElement).value)"
              class="fj-m-sheet-input"
              rows="4"
              :readonly="!editing"
              placeholder="輸入方音或釋義…"
            />

            <button v-if="editing" class="fj-m-chip" :aria-expanded="display.symbols !== false"
              @mousedown.prevent @click="emit('symbols', display.symbols === false)">符號</button>
            <div v-if="editing && display.symbols !== false" class="fj-m-sym-row">
              <FaanjyutNotationGuide :column="sheetCol" />
              <button
                v-for="(sym, i) in symbols" :key="i" :title="sym.hint || sym.label"
                type="button"
                class="fj-m-sym-btn"
                @mousedown.prevent @click="insertAtSelection(editing, inputEl, sym.label)"
              >
                {{ sym.label }}
              </button>
            </div>

            <span v-if="!definitionMode" class="text-xs">{{ referenceText(sheetRow.definitionRaw || '', sheetValue) }}</span>
            <div v-if="sheetCol.sourceMeta?.note" class="fj-m-phonetics">
              <button type="button" class="fj-m-phon-toggle" @click="showSheetPhon = !showSheetPhon">
                {{ showSheetPhon ? '收起' : '查看' }}{{ isLanguageColumn(sheetCol) ? '音系與記音規則' : '列說明' }}
              </button>
              <pre v-if="showSheetPhon" class="fj-m-phon-pre">{{ sheetCol.sourceMeta.note }}</pre>
            </div>

            <div class="fj-m-sheet-actions">
              <button v-if="isLanguageColumn(sheetCol) && writeEnabled && ((sheetCol.canEdit && access.notation) || access.columns)" class="fj-m-action-btn" @click="closeSheet(); emit('settings', sheetCol)">編輯音系</button>
              <button v-if="definitionMode || sheetCol.sourceColumnLetter === 'DD'" class="fj-m-action-btn" @click="openMeanings(sheetRow.id)">釋義與語法</button>
              <template v-if="sheetCol.id === fillColumn && editing">
                <button class="fj-m-action-btn primary" @click="emit('advance')">保存並下一格</button>
                <button class="fj-m-action-btn" @click="emit('skip')">暫跳</button>
              </template>
              <template v-else-if="!fillColumn && isLanguageColumn(sheetCol)">
                <button class="fj-m-action-btn" @click="emit('favorite', sheetCol.id)">{{ favorites.includes(sheetCol.id) ? '取消收藏' : '收藏此列' }}</button>
                <button class="fj-m-action-btn" @click="preview = null; emit('seekBlank', -1)">↑ 未填</button>
                <button class="fj-m-action-btn" @click="preview = null; emit('seekBlank', 1)">↓ 未填</button>
                <button v-if="sheetCol.canEdit && writeEnabled" class="fj-m-action-btn" @click="closeSheet(); emit('survey', sheetCol.id)">補錄此列</button>
                <button v-if="sheetCol.canEdit && writeEnabled" class="fj-m-action-btn" @click="closeSheet(); emit('survey', sheetCol.id, true)">從表底往上填</button>
                <button class="fj-m-action-btn" @click="closeSheet(); emit('compare', sheetCol.id)">與另一地比較</button>
              </template>
              <button
                v-if="editing && isLanguageColumn(sheetCol)"
                type="button"
                class="fj-m-action-btn"
                @click="emit('input', '_')"
              >
                無此詞 _
              </button>
              <button
                v-if="editing"
                type="button"
                class="fj-m-action-btn"
                @click="emit('input', '')"
              >
                清空
              </button>
              <button
                type="button"
                class="fj-m-action-btn"
                @click="closeSheet(); emit('openComments', { lexemeId: sheetRow.id, columnId: sheetCol.id })"
              >
                批註
              </button>
              <button
                type="button"
                class="fj-m-action-btn"
                @click="closeSheet(); emit('openHistory', { lexemeId: sheetRow.id, columnId: sheetCol.id })"
              >
                歷史
              </button>
              <button
                v-if="editing"
                type="button"
                class="fj-m-action-btn primary"
                @click="emit('finish')"
              >
                保存
              </button>
            </div>
          </div>
        </div>
      </template>
    </UModal>

    <UModal v-model:open="filterSheetOpen" title="篩選字表" :ui="{ content: 'rounded-none' }">
      <template #content>
        <div class="fj-m-sheet">
          <header class="fj-m-sheet-head">
            <strong>篩選字表</strong>
            <button type="button" class="fj-m-icon-btn" @click="filterSheetOpen = false">×</button>
          </header>
          <div class="fj-m-sheet-body">
            <label class="fj-m-field-label">
              篩選文字
              <input v-model="filterText" maxlength="100" class="fj-m-search" placeholder="字頭、釋義或方音" />
            </label>
            <label class="fj-m-field-label">
              篩選範圍
              <select
                v-model="scopeDraft" class="fj-m-select"
              >
                <option value="all">全部內容</option>
                <option value="headword">字頭</option>
                <option value="definition">釋義</option>
                <option value="phonetic">方音</option>
                <option value="literal">方音（嚴格原文）</option>
                <option value="key">詞條鍵</option>
              </select>
            </label>
            <label class="fj-m-field-label">
              格狀態
              <select
                v-model="stateDraft" class="fj-m-select"
              >
                <option value="">所有狀態</option>
                <option value="null">未填</option>
                <option value="normal">有值</option>
                <option value="absent">無此詞 (_)</option>
              </select>
            </label>
            <div class="fj-m-sheet-actions">
              <button type="button" class="fj-m-action-btn" @click="emit('resetFilters'); filterSheetOpen = false">
                清除篩選
              </button>
              <button type="button" class="fj-m-action-btn primary" @click="emit('update:searchText', filterText); emit('filters', scopeDraft, stateDraft); filterSheetOpen = false">
                應用
              </button>
            </div>
          </div>
        </div>
      </template>
    </UModal>

    <UModal v-model:open="columnsSheetOpen" title="選擇顯示列" :ui="{ content: 'rounded-none' }">
      <template #content>
        <div class="fj-m-sheet">
          <header class="fj-m-sheet-head">
            <strong>顯示列 ({{ visibleColumns.length }}/{{ columns.length }})</strong>
            <button type="button" class="fj-m-icon-btn" @click="columnsSheetOpen = false">×</button>
          </header>
          <div class="fj-m-col-list">
            <label v-for="col in columns" :key="col.id" class="fj-m-col-item">
              <input
                type="checkbox"
                :checked="visibleColumnIds.includes(col.id)"
                @change="toggleCol(col.id)"
              />
              <span class="fj-m-swatch" :style="swatchStyle(col)" />
              <span class="flex-1 truncate">{{ col.label }}</span>
              <span v-if="isLanguageColumn(col) && !display.hideProgress" class="tabular-nums text-xs">{{ col.filledCount }}</span>
              <span v-if="col.canEdit" class="fj-m-edit-pill">可寫</span>
            </label>
          </div>
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import { rememberSelection, focusEditor, insertAtSelection, senseSymbols, referenceText } from '~/utils/faanjyutInput'
import type {
  EditSession,
  CellAddress,
  WorkspaceCell,
  WorkspaceColumn,
  WorkspaceRow,
} from '~/types/faanjyut-workspace'
import type { workspaceQuery } from '~/utils/faanjyutQuery'
import { isLanguageColumn } from '~/utils/faanjyutGrid'
import { faanJyutCellInputValue } from '~/utils/faanjyutFormat'
import { getColumnSwatchStyle } from '~/utils/faanjyutColor'

type Query = ReturnType<typeof workspaceQuery>
const props = defineProps<{
  favorites: string[]
  task: boolean
  fillColumn: string
  editing: EditSession | null
  selected: CellAddress | null
  syncLabel: string
  matchColumns: Record<string, string[]>
  rowTarget?: string
  error: string
  rows: WorkspaceRow[]
  columns: WorkspaceColumn[]
  display: import('~/types/faanjyut-workspace').WorkspaceDisplay
  visibleColumns: WorkspaceColumn[]
  visibleColumnIds: string[]
  windowStart: number
  totalRows: number
  searchText: string
  scope: Query['scope']
  cellFilter: Query['cellFilter']
  hasActiveFilters: boolean
  loading: boolean
  writeEnabled: boolean
  access: import('~shared/faanjyut-access').SheetAccess['items']
  canCreate: boolean
  draftCount: number
  isDark: boolean
}>()

const emit = defineEmits<{
  'update:searchText': [string]
  filters: [scope: Query['scope'], state: Query['cellFilter']]
  favorite: [id: string]
  symbols: [visible: boolean]
  seekBlank: [direction: -1 | 1]
  resetFilters: []
  jump: [index: number]
  toggleColumn: [id: string]
  select: [address: CellAddress]
  begin: [address: CellAddress]
  input: [value: string]
  finish: []
  advance: []
  skip: []
  survey: [id: string, bottom?: boolean]
  compare: [id: string]
  park: []
  reconnect: []
  openDetail: [lexemeId: string]
  openComments: [address: CellAddress]
  settings: [column: WorkspaceColumn]
  meanings: [id: string]
  openHistory: [address: CellAddress]
  openCreate: []
  openDrafts: []
  openActivity: []
  openRowMenu: [lexemeId: string, event: MouseEvent]
}>()

const viewMode = defineModel<'cards' | 'grid'>('viewMode', { required: true })
const expandedColumns = ref(new Set<string>())
const filterText = ref(props.searchText)
const scopeDraft = ref(props.scope)
const stateDraft = ref(props.cellFilter)
const inputEl = ref<HTMLTextAreaElement>()
const preview = ref<CellAddress | null>(null)
const target = computed(() => props.editing ?? preview.value)
const sheetOpen = computed(() => viewMode.value === 'cards' && !!target.value && !!sheetRow.value && !!sheetCol.value)
const filterSheetOpen = ref(false)
const columnsSheetOpen = ref(false)
const sheetRow = computed(() => props.rows.find(r => r.id === target.value?.lexemeId))
const sheetCol = computed(() => props.columns.find(c => c.id === target.value?.columnId))
const sheetValue = computed(() => props.editing?.value ?? faanJyutCellInputValue(sheetRow.value?.cells[sheetCol.value?.id ?? '']))
const showSheetPhon = ref(false)
const cardScrollEl = ref<HTMLElement>()

const definitionMode = computed(() => sheetCol.value?.sourceColumnLetter === 'CZ')
const symbols = computed(() => senseSymbols(definitionMode.value ? sheetValue.value : sheetRow.value?.definitionRaw || '', definitionMode.value, sheetCol.value))
watch(inputEl, el => focusEditor(el, props.editing), { flush: 'post' })

function isCurrent(row: WorkspaceRow, letter: string) {
  return row.id === props.selected?.lexemeId && props.columns.some(c => c.sourceColumnLetter === letter && c.id === props.selected?.columnId)
}

function openHeader(row: WorkspaceRow, letter: string) {
  const col = props.visibleColumns.find(c => c.sourceColumnLetter === letter)
  if (col) openCellSheet(row, col)
  else emit('openDetail', row.id)
}

const prioritized = computed(() => props.visibleColumns.filter(c => !['K', 'A', 'CZ'].includes(c.sourceColumnLetter || ''))
  .sort((a, b) => Number(props.favorites.includes(b.id)) - Number(props.favorites.includes(a.id)) || Number(b.canEdit) - Number(a.canEdit)))
function columnsFor(id: string) {
  if (props.task) return props.visibleColumns.filter(c => !['K', 'A', 'CZ'].includes(c.sourceColumnLetter || ''))
  const selected = props.selected?.lexemeId === id ? props.selected.columnId : undefined
  const hits = props.matchColumns[id] ?? []
  const rank = (col: WorkspaceColumn) => col.id === selected ? 0 : hits.includes(col.id) ? 1 : 2
  const list = [...prioritized.value].sort((a, b) => rank(a) - rank(b))
  return expandedColumns.value.has(id) ? list : list.slice(0, 12)
}

const sheetTitle = computed(() =>
  sheetCol.value ? `${props.editing ? '編輯' : '查看'}${sheetCol.value.label}` : '編輯格',
)

function swatchStyle(col: WorkspaceColumn) {
  return getColumnSwatchStyle(col, props.isDark)
}

function cellDisplay(cell?: WorkspaceCell) {
  if (!cell || cell.state === 'null') return '未填'
  if (cell.state === 'absent') return '_'
  return cell.raw || '未填'
}

function openCellSheet(row: WorkspaceRow, col: WorkspaceColumn) {
  const address = { lexemeId: row.id, columnId: col.id }
  emit('select', address)
  showSheetPhon.value = false
  if (col.canEdit && props.writeEnabled) emit('begin', address)
  else preview.value = address
}

function openMeanings(id: string) {
  preview.value = null
  emit('meanings', id)
}

function closeSheet() {
  preview.value = null
  if (props.editing) emit('park')
}

function toggleCol(id: string) {
  emit('toggleColumn', id)
}

function cards() {
  return Array.from(cardScrollEl.value?.querySelectorAll<HTMLElement>('[data-row]') ?? [])
}

function reveal(id: string) {
  const container = cardScrollEl.value
  const card = cards().find(item => item.dataset.row === id)
  if (container && card) container.scrollTop += card.getBoundingClientRect().top - container.getBoundingClientRect().top
}

function getAnchor() {
  const top = cardScrollEl.value?.getBoundingClientRect().top ?? 0
  return cards().find(card => card.getBoundingClientRect().bottom > top)?.dataset.row
}

defineExpose({ reveal, getAnchor })
</script>

<style scoped>
.fj-mobile.is-grid { flex: none; }
.fj-mobile .current { outline: 2px solid #155eef; outline-offset: -2px; box-shadow: inset 0 0 0 3px white; }
.fj-mobile {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  background: var(--fj-bg);
  color: var(--fj-ink);
}
.fj-m-topbar {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--fj-border);
  background: var(--fj-surface);
}
.fj-m-search {
  flex: 1;
  min-width: 0;
  height: 44px;
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  padding: 0 10px;
  font-size: 14px;
}
.fj-m-icon-btn {
  min-width: 44px;
  height: 44px;
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  font-size: 13px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  cursor: pointer;
}
.fj-m-icon-btn.active {
  background: var(--jc-accent-surface);
  border-color: var(--jc-accent-surface);
  color: white;
}
.fj-m-subbar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  overflow-x: auto;
  border-bottom: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  flex-shrink: 0;
}
.fj-m-chip {
  min-height: 36px;
  padding: 0 10px;
  border: 1px solid var(--fj-border);
  background: var(--fj-surface);
  color: var(--fj-ink);
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}
.fj-m-chip.active {
  background: var(--jc-accent-surface);
  border-color: var(--jc-accent-surface);
  color: white;
}
.fj-m-chip.warn {
  border-color: var(--jc-accent);
  color: var(--jc-accent);
}
.fj-m-count {
  font-size: 11px;
  color: var(--fj-muted);
  white-space: nowrap;
}
.fj-m-cards {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px;
  display: grid;
  gap: 8px;
  align-content: start;
}
.fj-m-card {
  border: 1px solid var(--fj-border);
  background: var(--fj-surface);
  padding: 10px;
  display: grid;
  gap: 8px;
}
.fj-m-card-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}
.fj-m-headword {
  font-size: 20px;
  font-weight: 700;
  color: var(--fj-ink);
}
.fj-m-pron {
  font-size: 13px;
  color: var(--jc-accent);
  font-weight: 600;
}
.fj-m-key {
  font-size: 11px;
  color: var(--fj-muted);
  margin-left: auto;
}
.fj-m-more {
  min-width: 36px;
  height: 36px;
  border: 1px solid var(--fj-border);
}
.fj-m-def {
  font-size: 13px;
  line-height: 1.5;
  display: grid;
  gap: 3px;
}
.fj-m-dialects {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.fj-m-dialect-chip {
  max-width: 100%;
  display: inline-flex;
  align-items: stretch;
  min-height: 44px;
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  font-size: 12px;
  cursor: pointer;
}
.fj-m-d-label {
  display: inline-flex;
  align-items: center;
  padding: 0 8px;
  font-weight: 700;
  border-right: 1px solid var(--fj-grid-head-border);
}
.fj-m-d-val {
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
}
.fj-m-c-badge {
  background: #0f172a;
  color: #fbbf24;
  font-size: 10px;
  padding: 0 4px;
}
.fj-m-grid-wrap {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.fj-m-pager {
  padding: 8px 0 16px;
  display: flex;
  justify-content: center;
}
.fj-m-load-more {
  min-height: 44px;
  padding: 0 16px;
  border: 1px solid var(--fj-border);
  background: var(--fj-surface);
  color: var(--fj-ink);
  font-size: 13px;
}
.fj-m-empty {
  padding: 24px;
  text-align: center;
  color: var(--fj-muted);
}
.fj-m-sheet {
  background: var(--fj-surface);
  color: var(--fj-ink);
  display: flex;
  flex-direction: column;
  max-height: 85dvh;
}
.fj-m-sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-bottom: 1px solid var(--fj-border);
}
.fj-m-sheet-title {
  display: flex;
  align-items: center;
  gap: 8px;
}
.fj-m-sheet-body {
  padding: 12px;
  display: grid;
  gap: 10px;
  overflow: auto;
}
.fj-m-sheet-input {
  width: 100%;
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  padding: 10px;
  font-size: 16px;
}
.fj-m-sym-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.fj-m-sym-btn {
  min-width: 44px;
  height: 44px;
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  font-size: 15px;
}
.fj-m-phonetics {
  border: 1px solid var(--fj-border);
  padding: 8px;
}
.fj-m-phon-toggle {
  min-height: 36px;
  font-size: 12px;
  font-weight: 600;
  color: var(--jc-accent);
}
.fj-m-phon-pre {
  white-space: pre-wrap;
  font: inherit;
  font-size: 12px;
  margin-top: 6px;
  max-height: 160px;
  overflow: auto;
}
.fj-m-sheet-actions {
  flex-shrink: 0;
  padding-bottom: env(safe-area-inset-bottom);
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
}
.fj-m-action-btn {
  min-height: 44px;
  padding: 0 14px;
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  font-size: 13px;
}
.fj-m-action-btn.primary {
  background: var(--jc-accent-surface);
  border-color: var(--jc-accent-surface);
  color: white;
}
.fj-m-field-label {
  display: grid;
  gap: 4px;
  font-size: 13px;
}
.fj-m-select {
  height: 44px;
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  padding: 0 8px;
}
.fj-m-col-list {
  max-height: 65vh;
  overflow: auto;
}
.fj-m-col-item {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--fj-hairline);
}
.fj-m-swatch {
  width: 12px;
  height: 18px;
  border: 1px solid rgba(15, 23, 42, 0.25);
}
.fj-m-edit-pill {
  font-size: 11px;
  border: 1px solid var(--jc-accent);
  color: var(--jc-accent);
  padding: 0 4px;
}
</style>
