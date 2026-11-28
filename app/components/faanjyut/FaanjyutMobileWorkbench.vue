<template>
  <div class="fj-mobile">
    <div class="fj-m-topbar">
      <form class="fj-m-search-form" @submit.prevent="emit('search')">
        <input
          :value="searchText"
          class="fj-m-search"
          placeholder="搜尋字頭、釋義或方音…"
          aria-label="搜尋泛粵字表"
          @input="emit('update:searchText', ($event.target as HTMLInputElement).value)"
        />
        <button type="submit" class="fj-m-icon-btn fj-m-primary" aria-label="搜尋">
          搜
        </button>
      </form>
      <button
        type="button"
        class="fj-m-icon-btn"
        :class="{ active: hasActiveFilters }"
        aria-label="篩選"
        @click="filterSheetOpen = true"
      >
        篩
      </button>
      <button
        type="button"
        class="fj-m-icon-btn"
        aria-label="列管理"
        @click="columnsSheetOpen = true"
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
      <span class="fj-m-count">{{ totalRows.toLocaleString() }} 行 · {{ visibleColumns.length }} 列</span>
      <button
        v-if="draftCount > 0"
        type="button"
        class="fj-m-chip warn"
        @click="emit('openDrafts')"
      >
        草稿 {{ draftCount }}
      </button>
      <button type="button" class="fj-m-chip" @click="emit('openActivity')">
        最近修改
      </button>
    </div>

    <div v-if="viewMode === 'cards'" ref="cardScrollEl" class="fj-m-cards" @scroll.passive="onCardsScroll">
      <article v-for="(row, idx) in rows" :key="row.id" class="fj-m-card">
        <header class="fj-m-card-head">
          <button
            type="button"
            class="fj-m-headword jc-headword-rare-font"
            @click="emit('openDetail', row.id)"
          >
            {{ row.representativeChar?.display || row.representativeChar?.raw || '·' }}
          </button>
          <span class="fj-m-pron">
            {{ row.compositePronunciation?.display || row.compositePronunciation?.raw || '' }}
          </span>
          <span class="fj-m-key">#{{ windowStart + idx + 1 }} · {{ row.sourceKey }}</span>
          <button
            v-if="isAdmin && writeEnabled"
            type="button"
            class="fj-m-more"
            aria-label="詞條操作"
            @click="emit('openRowMenu', row.id)"
          >
            ⋯
          </button>
        </header>

        <div class="fj-m-def" @click="toggleExpandRow(row.id)">
          <template v-if="sensesFor(row).length > 1">
            <div
              v-for="s in expandedRows.has(row.id) ? sensesFor(row) : sensesFor(row).slice(0, 2)"
              :key="s.index"
              class="fj-m-sense"
            >
              <span class="fj-m-sense-idx">{{ s.index }}.</span> {{ s.text }}
            </div>
            <span v-if="!expandedRows.has(row.id) && sensesFor(row).length > 2" class="fj-m-more-senses">
              +{{ sensesFor(row).length - 2 }} 義項（點按展開）
            </span>
          </template>
          <template v-else>{{ row.definitionRaw || '—' }}</template>
        </div>

        <div class="fj-m-dialects">
          <button
            v-for="col in cardColumns"
            :key="col.id"
            type="button"
            class="fj-m-dialect-chip"
            @click="openCellSheet(row, col)"
          >
            <span class="fj-m-d-label" :style="swatchStyle(col)">{{ col.label }}</span>
            <span class="fj-m-d-val">
              {{ cellDisplay(row.cells[col.id]) }}
              <span v-if="row.cells[col.id]?.commentCount" class="fj-m-c-badge">
                {{ row.cells[col.id]?.commentCount }}
              </span>
            </span>
          </button>
        </div>
      </article>

      <div v-if="!rows.length" class="fj-m-empty">
        {{ loading ? '載入中…' : '沒有符合條件的詞條' }}
      </div>

      <div v-if="totalRows > windowStart + rows.length" class="fj-m-pager">
        <button type="button" class="fj-m-load-more" @click="emit('loadNextWindow')">
          載入下一批詞條（目前 {{ windowStart + 1 }}–{{ windowStart + rows.length }} / {{ totalRows }}）
        </button>
      </div>
    </div>

    <div v-else class="fj-m-grid-wrap">
      <slot name="grid" />
    </div>

    <UModal v-model:open="sheetOpen" :title="sheetTitle">
      <template #content>
        <div v-if="sheetRow && sheetCol" class="fj-m-sheet">
          <header class="fj-m-sheet-head">
            <div class="fj-m-sheet-title">
              <span class="jc-headword-rare-font text-lg font-bold">
                {{ sheetRow.representativeChar?.display || sheetRow.sourceKey }}
              </span>
              <span class="fj-m-d-label" :style="swatchStyle(sheetCol)">{{ sheetCol.label }}</span>
            </div>
            <button type="button" class="fj-m-icon-btn" aria-label="關閉" @click="closeSheet(true)">
              ×
            </button>
          </header>

          <div class="fj-m-sheet-body">
            <textarea
              v-model="sheetValue"
              class="fj-m-sheet-input"
              rows="4"
              :readonly="!writeEnabled || !sheetCol.canEdit"
              placeholder="輸入方音或釋義…"
            />

            <div v-if="writeEnabled && sheetCol.canEdit" class="fj-m-sym-row">
              <button
                v-for="sym in ['①', '②', '③', '④', '*', '\'', '/', ';', '～', '｜']"
                :key="sym"
                type="button"
                class="fj-m-sym-btn"
                @click="sheetValue += sym"
              >
                {{ sym }}
              </button>
            </div>

            <div v-if="sheetCol.sourceMeta?.note" class="fj-m-phonetics">
              <button type="button" class="fj-m-phon-toggle" @click="showSheetPhon = !showSheetPhon">
                {{ showSheetPhon ? '▾ 收合本點音系備註' : '▸ 展開本點音系備註' }}
              </button>
              <pre v-if="showSheetPhon" class="fj-m-phon-pre">{{ sheetCol.sourceMeta.note }}</pre>
            </div>

            <div class="fj-m-sheet-actions">
              <button
                v-if="writeEnabled && sheetCol.canEdit"
                type="button"
                class="fj-m-action-btn"
                @click="saveSheetValue('_')"
              >
                無此詞 _
              </button>
              <button
                v-if="writeEnabled && sheetCol.canEdit"
                type="button"
                class="fj-m-action-btn"
                @click="saveSheetValue('')"
              >
                清空
              </button>
              <button
                type="button"
                class="fj-m-action-btn"
                @click="emit('openComments', { lexemeId: sheetRow.id, columnId: sheetCol.id }); sheetOpen = false"
              >
                批註
              </button>
              <button
                type="button"
                class="fj-m-action-btn"
                @click="emit('openHistory', { lexemeId: sheetRow.id, columnId: sheetCol.id }); sheetOpen = false"
              >
                歷史
              </button>
              <button
                v-if="writeEnabled && sheetCol.canEdit"
                type="button"
                class="fj-m-action-btn primary"
                @click="saveSheetValue(sheetValue)"
              >
                儲存
              </button>
            </div>
          </div>
        </div>
      </template>
    </UModal>

    <UModal v-model:open="filterSheetOpen" title="篩選字表">
      <template #content>
        <div class="fj-m-sheet">
          <header class="fj-m-sheet-head">
            <strong>篩選字表</strong>
            <button type="button" class="fj-m-icon-btn" @click="filterSheetOpen = false">×</button>
          </header>
          <div class="fj-m-sheet-body">
            <label class="fj-m-field-label">
              搜尋範圍
              <select
                :value="scope"
                class="fj-m-select"
                @change="emit('update:scope', ($event.target as HTMLSelectElement).value)"
              >
                <option value="all">全部資料</option>
                <option value="headword">字頭</option>
                <option value="definition">釋義</option>
                <option value="phonetic">方音</option>
                <option value="key">詞條鍵</option>
              </select>
            </label>
            <label class="fj-m-field-label">
              格狀態
              <select
                :value="cellFilter"
                class="fj-m-select"
                @change="emit('update:cellFilter', ($event.target as HTMLSelectElement).value)"
              >
                <option value="">所有狀態</option>
                <option value="null">未填</option>
                <option value="normal">有值</option>
                <option value="absent">無此詞 (_)</option>
                <option value="cleared">已清空 (∅)</option>
              </select>
            </label>
            <div class="fj-m-sheet-actions">
              <button type="button" class="fj-m-action-btn" @click="emit('resetFilters'); filterSheetOpen = false">
                清除篩選
              </button>
              <button type="button" class="fj-m-action-btn primary" @click="emit('search'); filterSheetOpen = false">
                套用
              </button>
            </div>
          </div>
        </div>
      </template>
    </UModal>

    <UModal v-model:open="columnsSheetOpen" title="選擇顯示列">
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
              <span v-if="col.canEdit" class="fj-m-edit-pill">可寫</span>
            </label>
          </div>
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import type {
  CellAddress,
  WorkspaceCell,
  WorkspaceColumn,
  WorkspaceRow,
} from '~/types/faanjyut-workspace'
import { parseFaanjyutSenses } from '~shared/faanjyut-senses'
import { faanJyutCellInputValue } from '~/utils/faanjyutFormat'
import { getColumnSwatchStyle } from '~/utils/faanjyutColor'

const props = defineProps<{
  rows: WorkspaceRow[]
  columns: WorkspaceColumn[]
  visibleColumns: WorkspaceColumn[]
  visibleColumnIds: string[]
  windowStart: number
  totalRows: number
  searchText: string
  scope: string
  cellFilter: string
  hasActiveFilters: boolean
  loading: boolean
  writeEnabled: boolean
  isAdmin: boolean
  canCreate: boolean
  draftCount: number
  isDark: boolean
}>()

const emit = defineEmits<{
  'update:searchText': [string]
  'update:scope': [string]
  'update:cellFilter': [string]
  search: []
  resetFilters: []
  viewport: [index: number]
  loadNextWindow: []
  toggleColumn: [id: string]
  saveCell: [address: CellAddress, value: string]
  openDetail: [lexemeId: string]
  openComments: [address: CellAddress]
  openHistory: [address: CellAddress]
  openCreate: []
  openDrafts: []
  openActivity: []
  openRowMenu: [lexemeId: string]
}>()

const viewMode = ref<'cards' | 'grid'>('cards')
const expandedRows = ref(new Set<string>())
const sheetOpen = ref(false)
const filterSheetOpen = ref(false)
const columnsSheetOpen = ref(false)
const sheetRow = ref<WorkspaceRow | null>(null)
const sheetCol = ref<WorkspaceColumn | null>(null)
const sheetValue = ref('')
const showSheetPhon = ref(false)
const cardScrollEl = ref<HTMLElement>()

const cardColumns = computed(() =>
  props.visibleColumns.filter((c) => c.sourceColumnLetter !== 'CZ').slice(0, 12),
)

const sheetTitle = computed(() =>
  sheetCol.value ? `${sheetCol.value.label} · 編輯` : '編輯格',
)

function swatchStyle(col: WorkspaceColumn) {
  return getColumnSwatchStyle(col, props.isDark)
}

function sensesFor(row: WorkspaceRow) {
  return row.definitionRaw ? parseFaanjyutSenses(row.definitionRaw).senses : []
}

function cellDisplay(cell?: WorkspaceCell) {
  if (!cell || cell.state === 'null') return '未填'
  if (cell.state === 'absent') return '—'
  if (cell.state === 'cleared') return '∅'
  return cell.raw || '未填'
}

function toggleExpandRow(id: string) {
  const next = new Set(expandedRows.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expandedRows.value = next
}

function openCellSheet(row: WorkspaceRow, col: WorkspaceColumn) {
  sheetRow.value = row
  sheetCol.value = col
  sheetValue.value = faanJyutCellInputValue(row.cells[col.id])
  showSheetPhon.value = false
  sheetOpen.value = true
}

function closeSheet(cancel = false) {
  if (cancel) sheetOpen.value = false
}

function saveSheetValue(val: string) {
  if (!sheetRow.value || !sheetCol.value) return
  emit('saveCell', { lexemeId: sheetRow.value.id, columnId: sheetCol.value.id }, val)
  sheetOpen.value = false
}

function toggleCol(id: string) {
  emit('toggleColumn', id)
}

function onCardsScroll() {
  const el = cardScrollEl.value
  if (!el) return
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 180 && props.rows.length > 0) {
    emit('viewport', props.windowStart + props.rows.length - 1)
  }
}
</script>

<style scoped>
.fj-mobile {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--jc-paper);
}
:global(.dark) .fj-mobile {
  background: var(--jc-dark-bg);
}
.fj-m-topbar {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--jc-border);
  background: var(--jc-canvas);
}
:global(.dark) .fj-m-topbar {
  border-bottom-color: var(--jc-dark-border);
  background: var(--jc-dark-surface);
}
.fj-m-search-form {
  display: flex;
  flex: 1;
  min-width: 0;
  gap: 4px;
}
.fj-m-search {
  flex: 1;
  min-width: 0;
  height: 44px;
  border: 1px solid var(--jc-border);
  background: var(--jc-canvas-soft);
  padding: 0 10px;
  font-size: 14px;
}
:global(.dark) .fj-m-search {
  border-color: var(--jc-dark-border);
  background: var(--jc-dark-bg);
}
.fj-m-icon-btn {
  min-width: 44px;
  height: 44px;
  border: 1px solid var(--jc-border);
  background: var(--jc-canvas);
  color: var(--jc-ink);
  font-size: 13px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  cursor: pointer;
}
:global(.dark) .fj-m-icon-btn {
  border-color: var(--jc-dark-border);
  background: var(--jc-dark-bg);
  color: #f8fafc;
}
.fj-m-icon-btn.active,
.fj-m-primary {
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
  border-bottom: 1px solid var(--jc-border);
  background: var(--jc-canvas-soft);
  flex-shrink: 0;
}
:global(.dark) .fj-m-subbar {
  border-bottom-color: var(--jc-dark-border);
  background: var(--jc-dark-bg);
}
.fj-m-chip {
  min-height: 36px;
  padding: 0 10px;
  border: 1px solid var(--jc-border);
  background: var(--jc-canvas);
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
:global(.dark) .fj-m-chip {
  border-color: var(--jc-dark-border);
  background: var(--jc-dark-surface);
}
.fj-m-count {
  font-size: 11px;
  color: var(--jc-muted);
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
  border: 1px solid var(--jc-border);
  background: var(--jc-canvas);
  padding: 10px;
  display: grid;
  gap: 8px;
}
:global(.dark) .fj-m-card {
  border-color: var(--jc-dark-border);
  background: var(--jc-dark-surface);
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
  color: var(--jc-ink-strong);
}
:global(.dark) .fj-m-headword {
  color: #ffffff;
}
.fj-m-pron {
  font-size: 13px;
  color: var(--jc-accent);
  font-weight: 600;
}
.fj-m-key {
  font-size: 11px;
  color: var(--jc-muted);
  margin-left: auto;
}
.fj-m-more {
  min-width: 36px;
  height: 36px;
  border: 1px solid var(--jc-border);
}
.fj-m-def {
  font-size: 13px;
  line-height: 1.5;
  display: grid;
  gap: 3px;
}
.fj-m-sense-idx {
  font-weight: 700;
  color: var(--jc-accent);
}
.fj-m-more-senses {
  font-size: 11px;
  color: var(--jc-muted);
}
.fj-m-dialects {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.fj-m-dialect-chip {
  display: inline-flex;
  align-items: stretch;
  min-height: 44px;
  border: 1px solid var(--jc-border);
  background: var(--jc-canvas-soft);
  font-size: 12px;
  cursor: pointer;
}
:global(.dark) .fj-m-dialect-chip {
  border-color: var(--jc-dark-border);
  background: var(--jc-dark-bg);
}
.fj-m-d-label {
  display: inline-flex;
  align-items: center;
  padding: 0 8px;
  font-weight: 700;
  border-right: 1px solid rgba(15, 23, 42, 0.16);
}
.fj-m-d-val {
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
  border: 1px solid var(--jc-border);
  background: var(--jc-canvas);
  font-size: 13px;
}
.fj-m-empty {
  padding: 24px;
  text-align: center;
  color: var(--jc-muted);
}
.fj-m-sheet {
  background: var(--jc-canvas);
  color: var(--jc-ink);
  display: flex;
  flex-direction: column;
  max-height: 85vh;
}
:global(.dark) .fj-m-sheet {
  background: var(--jc-dark-surface);
  color: #f8fafc;
}
.fj-m-sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-bottom: 1px solid var(--jc-border);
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
  border: 1px solid var(--jc-border);
  background: var(--jc-canvas-soft);
  padding: 10px;
  font-size: 16px;
}
:global(.dark) .fj-m-sheet-input {
  border-color: var(--jc-dark-border);
  background: var(--jc-dark-bg);
}
.fj-m-sym-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.fj-m-sym-btn {
  min-width: 44px;
  height: 44px;
  border: 1px solid var(--jc-border);
  font-size: 15px;
}
.fj-m-phonetics {
  border: 1px solid var(--jc-border);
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
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
}
.fj-m-action-btn {
  min-height: 44px;
  padding: 0 14px;
  border: 1px solid var(--jc-border);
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
  border: 1px solid var(--jc-border);
  background: var(--jc-canvas-soft);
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
  border-bottom: 1px solid var(--jc-hairline);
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
