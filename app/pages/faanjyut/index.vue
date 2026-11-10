<template>
  <div class="fj-workspace">
    <header class="fj-heading">
      <h1>泛粵字表</h1>
      <span class="fj-count"
        >{{ orderedIds.length.toLocaleString() }} 行 ·
        {{ visibleColumns.length }} 列</span
      >
      <span
        :class="connected ? 'text-green-600' : 'text-amber-600'"
        :title="connected ? '協作連線正常' : '正在重新連線'"
        >●</span
      >
      <UPopover
        ><button class="fj-button">{{ onlineCount }} 人在線</button
        ><template #content
          ><div class="p-3 text-sm">
            <p v-for="person in onlinePeople" :key="person.userId">
              {{ person.name || person.displayName || '協作者' }}
            </p>
          </div></template
        ></UPopover
      >
      <div class="fj-actions">
        <button class="fj-button" @click="openPanel('activity')">
          最近更新</button
        ><button class="fj-button" @click="draftsOpen = true">
          草稿 {{ draftList.length || '' }}</button
        ><button class="fj-button" @click="openPanel('trash')">回收站</button
        ><button
          v-if="
            writeEnabled &&
            creationColumns.some((column) => column.canEdit && column.dialectId)
          "
          class="fj-button"
          @click="createOpen = true"
        >
          新增詞條</button
        ><NuxtLink class="fj-button" to="/faanjyut/import-batches"
          >導入</NuxtLink
        >
      </div>
    </header>
    <button
      v-if="previousView"
      class="fj-button self-start"
      @click="returnToView"
    >
      返回原來的篩選與列
    </button>
    <form class="fj-filterbar" @submit.prevent="applySearch">
      <UPopover mode="hover"
        ><button type="button" class="fj-button" aria-label="圖例">ⓘ</button
        ><template #content
          ><div class="p-3 text-sm">
            <p>空格：未填　灰格：_</p>
            <p>角標：批註　彩框：協作者位置</p>
            <p>Enter 提交　Tab 下一格　Esc 放棄</p>
          </div></template
        ></UPopover
      >
      <select v-model="query.scope" class="fj-field" aria-label="搜尋範圍">
        <option value="all">全部資料</option>
        <option value="headword">字頭</option>
        <option value="definition">釋義</option>
        <option value="phonetic">方音</option>
        <option value="key">詞條鍵</option>
      </select>
      <input
        v-model="searchText"
        class="fj-field fj-search"
        placeholder="篩選"
        aria-label="篩選字表"
        maxlength="100"
        @keydown.esc="resetFilters"
      />
      <input
        v-model="jumpRow"
        type="number"
        min="1"
        :max="orderedIds.length || 1"
        class="fj-field fj-jump"
        placeholder="行號"
        aria-label="跳到行號"
        @keydown.enter.prevent="jump"
      />
      <button class="fj-button fj-primary" type="submit">篩選</button>
      <select
        v-model="query.cellFilter"
        class="fj-field"
        aria-label="格狀態"
        @change="refreshAtAnchor"
      >
        <option value="">所有狀態</option>
        <option value="null">未填</option>
        <option value="normal">有值</option>
        <option value="absent">_</option>
      </select>
      <select
        v-if="query.cellFilter"
        v-model="query.match"
        class="fj-field"
        aria-label="狀態匹配方式"
        @change="refreshAtAnchor"
      >
        <option value="any">所示任一列</option>
        <option value="all">所示全部列</option>
      </select>
      <button
        v-if="query.q || query.cellFilter"
        class="fj-button"
        type="button"
        @click="resetFilters"
      >
        清除</button
      ><button
        class="fj-button"
        type="button"
        :disabled="loading"
        @click="refreshAtAnchor"
      >
        {{ orderChanged ? '順序已更新 · 載入' : '刷新' }}
      </button>
    </form>
    <FaanjyutWorkspaceToolbar
      :columns="columns"
      :model-value="preferences.matrixColumns"
      :frozen-column-ids="preferences.frozenColumnIds"
      :presets="preferences.presets"
      :current-preset-id="preferences.currentPresetId"
      :dirty="presetDirty"
      :is-admin="isAdmin"
      @update:model-value="changeColumns"
      @update:frozen-column-ids="setFrozen"
      @load-preset="loadPreset"
      @create-preset="createPreset"
      @save-preset="savePreset"
      @rename-preset="renamePreset"
      @delete-preset="deletePreset"
      @reset="resetColumns"
    />
    <div v-if="error" role="alert" class="fj-error">
      {{ error }} <button @click="refreshAtAnchor">重試</button
      ><button aria-label="關閉提示" @click="error = ''">×</button>
    </div>
    <div class="fj-work-area">
      <div class="fj-table-area">
        <FaanjyutWorkspaceGrid
          ref="grid"
          :ids="orderedIds"
          :rows="rows"
          :columns="visibleColumns"
          :widths="preferences.widths"
          :frozen-column-ids="preferences.frozenColumnIds"
          :selected="selected"
          :editing="editing"
          :edit-value="editing?.value || ''"
          :pending="pending"
          :drafts="drafts"
          :people="people"
          :locks="locks"
          :session-id="sessionId"
          :acquiring="acquiring"
          :write-enabled="writeEnabled"
          :loading="loading || loadingWindow"
          :theme-options="themeOptions"
          @viewport="loadWindow"
          @select="select"
          @begin="beginCell"
          @input="updateValue"
          @finish="finish"
          @navigate="navigate"
          @undo="undo"
          @copy="copyCell"
          @resize="resizeColumn"
          @toggle-freeze="toggleFreeze"
          @column-settings="showColumnSettings"
          @comments="showComments"
          @row-menu="showRowMenu"
        />
        <footer class="fj-selection-bar">
          <template v-if="selected"
            ><button class="fj-button" @click="openPanel('detail')">
              {{ selectedRow?.sourceKey || '詞條' }}</button
            ><span>{{ selectedColumn?.label }}</span
            ><button
              class="fj-selected-value"
              title="顯示完整內容"
              @click="fullTextOpen = true"
            >
              {{ selectedValue || '空白' }}</button
            ><button class="fj-button" @click="copyValue">複製</button
            ><button class="fj-button" @click="shareCell">連結</button
            ><button class="fj-button" @click="openPanel('comments')">
              批註</button
            ><button class="fj-button" @click="openPanel('history')">
              記錄
            </button></template
          ><span v-else class="fj-count">選中一格開始閱覽</span
          ><span class="fj-count">{{
            loading || loadingWindow
              ? '載入中…'
              : `${windowStart + (rows.length ? 1 : 0)}–${windowStart + rows.length}`
          }}</span>
        </footer>
      </div>
      <FaanjyutWorkspacePanels
        v-model:open="panelOpen"
        :tab="panelTab"
        :write-enabled="writeEnabled"
        :target="selected"
        :columns="columns"
        @navigate="locate"
        @changed="reloadWindow"
        @restore="restoreHistory"
        @restore-row="restoreRow"
        @undo-split="undoSplit"
      />
    </div>
    <FaanjyutColumnSettingsModal
      v-model:open="columnSettingsOpen"
      :column="settingsColumn"
      @saved="refreshAtAnchor"
    />
    <FaanjyutRowOperationsModal
      v-model:open="rowOperationOpen"
      :action="rowAction"
      :lexeme-id="rowTarget"
      :columns="columns"
      @committed="rowsChanged"
    />
    <FaanjyutCreateLexemeModal
      v-model:open="createOpen"
      :columns="creationColumns"
      :default-dialect-id="selectedColumn?.dialectId"
      @saved="created"
    />
    <FaanjyutThemeEditorModal
      v-model:open="themeOpen"
      :restore="themeRestore"
      :lexeme-id="themeRow"
      :columns="columns"
      :session-id="sessionId"
      @saved="reloadWindow"
    />
    <UModal v-model:open="rowMenuOpen"
      ><template #content
        ><div class="fj-dialog">
          <h2>詞條操作</h2>
          <p>{{ rowTargetLabel }}</p>
          <div class="flex flex-wrap gap-2 mt-3">
            <button
              v-for="action in rowActions"
              :key="action.value"
              class="fj-button"
              @click="openRowOperation(action.value)"
            >
              {{ action.label }}
            </button>
          </div>
        </div></template
      ></UModal
    >
    <UModal v-model:open="fullTextOpen"
      ><template #content
        ><div class="fj-dialog">
          <h2>{{ selectedColumn?.label }}</h2>
          <ol
            v-if="selectedColumn?.sourceColumnLetter === 'CZ'"
            class="list-decimal pl-5 space-y-2"
          >
            <li
              v-for="sense in displayedSenses"
              :key="sense.index"
              :value="sense.index"
            >
              {{ sense.text }}
            </li>
          </ol>
          <pre v-else>{{ selectedValue }}</pre>
          <button class="fj-button" @click="copyValue">複製全文</button>
        </div></template
      ></UModal
    >
    <UModal v-model:open="draftsOpen"
      ><template #content
        ><div class="fj-dialog">
          <h2>尚未保存的草稿</h2>
          <p v-if="!draftList.length">沒有草稿</p>
          <article
            v-for="draft in draftList"
            :key="addressKey(draft)"
            class="fj-draft"
          >
            <p>
              {{
                columns.find((c) => c.id === draft.columnId)?.label ||
                draft.columnId
              }}
            </p>
            <pre>{{ draft.value }}</pre>
            <p v-if="draft.error" class="text-red-600">{{ draft.error }}</p>
            <div class="flex gap-2">
              <button class="fj-button" @click="restoreDraft(draft)">
                開啟</button
              ><button class="fj-button" @click="copyText(draft.value)">
                複製</button
              ><button class="fj-button" @click="forgetDraft(draft)">
                捨棄
              </button>
            </div>
          </article>
        </div></template
      ></UModal
    >
    <UModal
      :open="!!conflicts"
      @update:open="
        (v) => {
          if (!v) conflicts = null
        }
      "
      ><template #content
        ><div v-if="conflicts" class="fj-dialog">
          <h2>此格已有修改</h2>
          <p>原值</p>
          <pre>{{ conflicts.baseValue || '空白' }}</pre>
          <p>你的草稿</p>
          <pre>{{ conflicts.value || '空白' }}</pre>
          <p>目前值</p>
          <pre>{{ cellValue(getCell(conflicts)) || '空白' }}</pre>
          <div class="flex gap-2">
            <button class="fj-button" @click="conflicts = null">保留草稿</button
            ><button class="fj-button" @click="replaceConflict">
              以草稿繼續編輯</button
            ><button class="fj-button" @click="discardConflict">
              採用目前值
            </button>
          </div>
        </div></template
      ></UModal
    >
    <UModal
      :open="!!warnings"
      @update:open="
        (v) => {
          if (!v) confirmWarnings(false)
        }
      "
      ><template #content
        ><div v-if="warnings" class="fj-dialog">
          <h2>請檢查義項引用</h2>
          <ul class="list-disc pl-5">
            <li v-for="(warning, index) in warnings.messages" :key="index">
              {{ warningText(warning) }}
            </li>
          </ul>
          <div class="flex gap-2 mt-4">
            <button class="fj-button" @click="confirmWarnings(false)">
              保留草稿，返回檢查</button
            ><button class="fj-button" @click="confirmWarnings(true)">
              保留現有引用並保存
            </button>
          </div>
        </div></template
      ></UModal
    >
  </div>
</template>

<script setup lang="ts">
import type {
  CellAddress,
  CellDraft,
  WorkspaceColumn,
} from '~/types/faanjyut-workspace'
import type { FaanjyutMatrixColumn } from '~/composables/useFaanjyutMatrix'
import { parseFaanjyutSenses } from '~~/shared/faanjyut-senses'
defineOptions({ name: 'faanjyut-matrix' })
definePageMeta({
  layout: 'default',
  middleware: ['auth'],
  name: 'faanjyut-matrix',
})
useHead({
  title: '泛粵字表',
  link: [{ rel: 'stylesheet', href: '/fonts/jyutcollab-headword-rare.css' }],
})
const workspace = useFaanjyutWorkspace()
const {
  columns,
  orderedIds,
  rows,
  windowStart,
  loading,
  loadingWindow,
  error,
  connected,
  orderChanged,
  writeEnabled,
  selected,
  editing,
  acquiring,
  drafts,
  pending,
  conflicts,
  warnings,
  people,
  locks,
  onlineCount,
  draftList,
  preferences,
  visibleColumns,
  query,
  sessionId,
  addressKey,
  cellValue,
  getCell,
  refresh,
  loadWindow,
  changeColumns,
  queuePreferences,
  begin,
  select,
  finish,
  updateValue,
  navigateCell,
  undo,
  confirmWarnings,
  forgetDraft,
  activate,
  deactivate,
} = workspace
const route = useRoute(),
  router = useRouter(),
  { user } = useAuth(),
  toast = useToast()
const grid = ref<{
  scrollToRow: (index: number) => void
  reveal: (address: CellAddress) => void
  getAnchor: () => string | undefined
  viewportWidth: number
}>()
const searchText = ref(''),
  jumpRow = ref<number | string>('')
const panelOpen = ref(false),
  panelTab = ref<'activity' | 'history' | 'comments' | 'detail' | 'trash'>(
    'activity',
  )
const createOpen = ref(false),
  draftsOpen = ref(false),
  fullTextOpen = ref(false),
  columnSettingsOpen = ref(false)
const settingsColumn = ref<WorkspaceColumn | null>(null)
const rowMenuOpen = ref(false),
  rowOperationOpen = ref(false),
  rowTarget = ref('')
type RowAction = 'move' | 'merge' | 'split' | 'delete' | 'restore' | 'undoSplit'
const rowAction = ref<RowAction>('move')
const rowActions: Array<{ value: RowAction; label: string }> = [
  { value: 'move', label: '移動' },
  { value: 'merge', label: '合併' },
  { value: 'split', label: '按義項拆分' },
  { value: 'delete', label: '移至回收站' },
]
const themeOpen = ref(false),
  themeRow = ref('')
const themeRestore = ref<{
  columnId: string
  value: string
  expectedVersion: number
} | null>(null)
const themeOptions = ref<
  Array<{ value: string; label: string; level: number; parentValue?: string }>
>([])
const isAdmin = computed(() => user.value?.role === 'admin')
const onlinePeople = computed(() => [
  ...new Map(people.value.map((person) => [person.userId, person])).values(),
])
const selectedRow = computed(() =>
  rows.value.find((row) => row.id === selected.value?.lexemeId),
)
const selectedColumn = computed(() =>
  columns.value.find((col) => col.id === selected.value?.columnId),
)
const selectedValue = computed(() =>
  selected.value ? cellValue(getCell(selected.value)) : '',
)
const displayedSenses = computed(
  () => parseFaanjyutSenses(editing.value?.value ?? selectedValue.value).senses,
)
const rowTargetLabel = computed(
  () =>
    rows.value.find((row) => row.id === rowTarget.value)?.sourceKey ||
    rowTarget.value,
)
const creationColumns = computed(
  () =>
    columns.value.filter(
      (c) => c.sourceRole === 'domestic' || c.sourceRole === 'external',
    ) as FaanjyutMatrixColumn[],
)
const currentPreset = computed(() =>
  preferences.value.presets.find(
    (p) => p.id === preferences.value.currentPresetId,
  ),
)
const presetDirty = computed(
  () =>
    !!currentPreset.value &&
    (JSON.stringify(currentPreset.value.columnIds) !==
      JSON.stringify(preferences.value.matrixColumns) ||
      JSON.stringify(currentPreset.value.frozenColumnIds) !==
        JSON.stringify(preferences.value.frozenColumnIds)),
)
let initialized = false,
  navigating = false,
  pageActive = false,
  pageGeneration = 0
const previousView = ref<{
  q: string
  scope: typeof query.scope
  cellFilter: typeof query.cellFilter
  columns: string[]
  anchor?: string
} | null>(null)

function reconcileSelection() {
  if (selected.value && !orderedIds.value.includes(selected.value.lexemeId))
    selected.value = null
}

async function refreshAtAnchor() {
  const anchor = grid.value?.getAnchor() || selected.value?.lexemeId
  await refresh(anchor)
  reconcileSelection()
  grid.value?.scrollToRow(
    anchor ? Math.max(0, orderedIds.value.indexOf(anchor)) : 0,
  )
}
async function reloadWindow() {
  await loadWindow(windowStart.value + 60, true)
}
async function applySearch() {
  await finish()
  query.q = searchText.value.trim()
  await router.replace({ query: { ...route.query, q: query.q || undefined } })
  await refresh()
  reconcileSelection()
  grid.value?.scrollToRow(0)
}
async function resetFilters() {
  searchText.value = ''
  query.cellFilter = ''
  query.scope = 'all'
  await applySearch()
}
async function jump() {
  const target = Number(jumpRow.value)
  if (
    !Number.isInteger(target) ||
    target < 1 ||
    target > orderedIds.value.length
  ) {
    toast.add({
      title: `請輸入 1–${orderedIds.value.length} 的行號`,
      color: 'warning',
    })
    return
  }
  await finish()
  await loadWindow(target - 1, true)
  grid.value?.scrollToRow(target - 1)
  const columnId = selected.value?.columnId || visibleColumns.value[0]?.id
  if (columnId)
    await select({ lexemeId: orderedIds.value[target - 1]!, columnId })
}
async function locate(address: CellAddress) {
  await finish()
  if (!columns.value.some((column) => column.id === address.columnId)) {
    toast.add({ title: '此列已移除，草稿仍會保留', color: 'warning' })
    return
  }
  if (
    !previousView.value &&
    (!orderedIds.value.includes(address.lexemeId) ||
      !preferences.value.matrixColumns.includes(address.columnId))
  ) {
    previousView.value = {
      q: query.q,
      scope: query.scope,
      cellFilter: query.cellFilter,
      columns: [...preferences.value.matrixColumns],
      anchor: grid.value?.getAnchor(),
    }
  }
  if (!orderedIds.value.includes(address.lexemeId)) {
    query.q = ''
    searchText.value = ''
    query.cellFilter = ''
    await refresh(address.lexemeId)
  }
  if (!orderedIds.value.includes(address.lexemeId)) {
    await navigateTo(`/faanjyut/lexemes/${address.lexemeId}`)
    return
  }
  if (
    !preferences.value.matrixColumns.includes(address.columnId) &&
    columns.value.some((c) => c.id === address.columnId)
  )
    preferences.value.matrixColumns.push(address.columnId)
  const index = orderedIds.value.indexOf(address.lexemeId)
  await loadWindow(index, true)
  await select(address)
  await nextTick()
  grid.value?.scrollToRow(index)
  grid.value?.reveal(address)
}
async function returnToView() {
  const view = previousView.value
  if (!view) return
  await finish()
  query.q = view.q
  searchText.value = view.q
  query.scope = view.scope
  query.cellFilter = view.cellFilter
  preferences.value.matrixColumns = view.columns
  await refresh(view.anchor)
  reconcileSelection()
  grid.value?.scrollToRow(
    view.anchor ? Math.max(0, orderedIds.value.indexOf(view.anchor)) : 0,
  )
  previousView.value = null
}
async function beginCell(address: CellAddress, replacement?: string) {
  const lock = locks.value[addressKey(address)]
  if (lock && lock.sessionId !== sessionId.value) {
    await select(address)
    toast.add({
      title: `${lock.name || '協作者'}正在編輯此格`,
      color: 'warning',
    })
    return
  }
  const column = columns.value.find((c) => c.id === address.columnId)
  if (
    column &&
    ['DI', 'DJ', 'DK'].includes(column.sourceColumnLetter || '') &&
    column.canEdit &&
    isAdmin.value &&
    writeEnabled.value
  ) {
    await finish()
    await select(address)
    themeRow.value = address.lexemeId
    themeRestore.value = null
    themeOpen.value = true
    return
  }
  await begin(address, replacement)
}
async function navigate(dx: number, dy: number, edit = false) {
  if (!edit) {
    await navigateCell(dx, dy)
    return
  }
  const cols = visibleColumns.value,
    ids = orderedIds.value
  if (!cols.length || !ids.length) return
  let row = Math.max(0, ids.indexOf(selected.value?.lexemeId || ids[0]!))
  let col = Math.max(
    0,
    cols.findIndex((c) => c.id === selected.value?.columnId),
  )
  const direction = dx < 0 ? -1 : 1
  let position = row * cols.length + col + direction
  while (position >= 0 && position < ids.length * cols.length) {
    const candidate = {
      lexemeId: ids[Math.floor(position / cols.length)]!,
      columnId: cols[position % cols.length]!.id,
    }
    const lock = locks.value[addressKey(candidate)]
    if (
      writeEnabled.value &&
      cols[position % cols.length]?.canEdit &&
      (!lock || lock.sessionId === sessionId.value)
    )
      break
    position += direction
  }
  if (position < 0 || position >= ids.length * cols.length) {
    await finish()
    return
  }
  row = Math.floor(position / cols.length)
  col = position % cols.length
  const address = { lexemeId: ids[row]!, columnId: cols[col]!.id }
  await select(address)
  await loadWindow(row)
  if (workspace.sameCell(selected.value, address)) await beginCell(address)
}
function openPanel(tab: typeof panelTab.value) {
  panelTab.value = tab
  panelOpen.value = true
}
async function showComments(address: CellAddress) {
  await select(address)
  openPanel('comments')
}
function showColumnSettings(column: WorkspaceColumn) {
  if (isAdmin.value) {
    settingsColumn.value = column
    columnSettingsOpen.value = true
  }
}
async function showRowMenu(id: string) {
  if (!isAdmin.value || !writeEnabled.value) return
  await finish()
  rowTarget.value = id
  rowMenuOpen.value = true
}
function openRowOperation(action: RowAction) {
  rowAction.value = action
  rowMenuOpen.value = false
  rowOperationOpen.value = true
}
function undoSplit(id: string) {
  rowTarget.value = id
  openRowOperation('undoSplit')
}
function restoreRow(id: string) {
  rowTarget.value = id
  openRowOperation('restore')
}
async function rowsChanged() {
  await refreshAtAnchor()
}
async function created(data: { lexemeId: string; continue?: boolean }) {
  if (data.continue) {
    orderChanged.value = true
    return
  }
  await refresh(data.lexemeId)
  const columnId = visibleColumns.value[0]?.id
  if (columnId) await locate({ lexemeId: data.lexemeId, columnId })
}
function resizeColumn(id: string, width: number) {
  preferences.value.widths[id] = Math.round(width)
  queuePreferences()
}
function setFrozen(ids: string[]) {
  const added = ids.some(
    (id) => !preferences.value.frozenColumnIds.includes(id),
  )
  const required =
    48 +
    ids.reduce(
      (sum, id) =>
        sum +
        (preferences.value.widths[id] ||
          (columns.value.find((c) => c.id === id)?.sourceColumnLetter === 'CZ'
            ? 260
            : columns.value.find((c) => c.id === id)?.sourceColumnLetter === 'K'
              ? 72
              : 108)),
      0,
    ) +
    72
  if (added && required > (grid.value?.viewportWidth || 0)) {
    toast.add({ title: '目前空間不足以凍結這些列', color: 'warning' })
    return
  }
  preferences.value.frozenColumnIds = ids
  queuePreferences()
}
function toggleFreeze(id: string) {
  setFrozen(
    preferences.value.frozenColumnIds.includes(id)
      ? preferences.value.frozenColumnIds.filter((value) => value !== id)
      : [...preferences.value.frozenColumnIds, id],
  )
}
async function loadPreset(id: string) {
  const preset = preferences.value.presets.find((p) => p.id === id)
  if (!preset) return
  await changeColumns([...preset.columnIds])
  preferences.value.frozenColumnIds = [...preset.frozenColumnIds]
  preferences.value.currentPresetId = id
  queuePreferences()
}
function createPreset(name: string) {
  const id = crypto.randomUUID()
  preferences.value.presets.push({
    id,
    name,
    columnIds: [...preferences.value.matrixColumns],
    frozenColumnIds: [...preferences.value.frozenColumnIds],
  })
  preferences.value.currentPresetId = id
  queuePreferences()
}
function savePreset(id: string) {
  const preset = preferences.value.presets.find((p) => p.id === id)
  if (preset) {
    preset.columnIds = [...preferences.value.matrixColumns]
    preset.frozenColumnIds = [...preferences.value.frozenColumnIds]
    queuePreferences()
  }
}
function renamePreset(id: string, name: string) {
  const preset = preferences.value.presets.find((p) => p.id === id)
  if (preset) {
    preset.name = name
    queuePreferences()
  }
}
function deletePreset(id: string) {
  preferences.value.presets = preferences.value.presets.filter(
    (p) => p.id !== id,
  )
  if (preferences.value.currentPresetId === id)
    preferences.value.currentPresetId = null
  queuePreferences()
}
async function resetColumns() {
  await changeColumns(
    columns.value
      .filter(
        (c) =>
          ['K', 'A', 'CZ', 'I'].includes(c.sourceColumnLetter || '') ||
          (c.sourceRole === 'domestic' &&
            (c.canEdit ||
              ['guangzhou', 'hongkong'].includes(c.dialectId || ''))),
      )
      .map((c) => c.id),
  )
}
async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast.add({ title: '已複製', color: 'success' })
  } catch {
    toast.add({ title: '請在全文視窗選取文字複製', color: 'warning' })
  }
}
function copyValue() {
  void copyText(selectedValue.value)
}
async function copyCell(address: CellAddress) {
  const index = orderedIds.value.indexOf(address.lexemeId)
  if (index < 0) return
  await loadWindow(index)
  await copyText(cellValue(getCell(address)))
}
function shareCell() {
  if (!selected.value) return
  const url = new URL('/faanjyut', location.origin)
  url.searchParams.set('lexeme', selected.value.lexemeId)
  url.searchParams.set('column', selected.value.columnId)
  void copyText(url.href)
}
async function restoreDraft(draft: CellDraft) {
  draftsOpen.value = false
  await locate(draft)
  await begin(draft, undefined, true)
}
async function replaceConflict() {
  const draft = conflicts.value
  if (!draft) return
  conflicts.value = null
  await locate(draft)
  await begin(draft, draft.value)
}
function discardConflict() {
  if (conflicts.value) forgetDraft(conflicts.value)
  conflicts.value = null
}
async function restoreHistory(payload: {
  target: CellAddress
  value: string
  expectedVersion: number
}) {
  await locate(payload.target)
  const column = columns.value.find(
    (item) => item.id === payload.target.columnId,
  )
  if (['DI', 'DJ', 'DK'].includes(column?.sourceColumnLetter || '')) {
    if (!isAdmin.value || !writeEnabled.value) return
    themeRow.value = payload.target.lexemeId
    themeRestore.value = {
      columnId: payload.target.columnId,
      value: payload.value,
      expectedVersion: payload.expectedVersion,
    }
    themeOpen.value = true
    return
  }
  await begin(payload.target)
  if (!editing.value) return
  if (
    payload.expectedVersion !== undefined &&
    editing.value.baseVersion !== payload.expectedVersion
  ) {
    await finish(true)
    toast.add({ title: '此格已有後續修改，請重新比較記錄。', color: 'warning' })
    return
  }
  updateValue(payload.value)
  await finish()
}
function warningText(value: unknown) {
  return typeof value === 'string'
    ? value
    : (value as { message?: string }).message || JSON.stringify(value)
}
async function routeTarget() {
  if (navigating) return
  const lexemeId =
    typeof route.query.lexeme === 'string' ? route.query.lexeme : ''
  const columnId =
    typeof route.query.column === 'string' ? route.query.column : ''
  if (lexemeId && columnId) {
    navigating = true
    try {
      await locate({ lexemeId, columnId })
    } finally {
      navigating = false
    }
  }
}
async function start() {
  pageActive = true
  const generation = ++pageGeneration
  if (!initialized) {
    initialized = true
    query.q = typeof route.query.q === 'string' ? route.query.q : ''
    searchText.value = query.q
    await refresh()
    try {
      themeOptions.value = (
        await $fetch<{ data: { options: typeof themeOptions.value } }>(
          '/api/faanjyut/themes',
        )
      ).data.options
    } catch {}
  }
  if (!pageActive || generation !== pageGeneration) return
  await activate()
  await routeTarget()
}
onMounted(start)
onActivated(() => {
  if (initialized && !pageActive) void start()
})
function leavePage() {
  pageActive = false
  ++pageGeneration
  void deactivate()
}
onDeactivated(leavePage)
onBeforeUnmount(leavePage)
onBeforeRouteLeave(() => {
  void finish()
})
watch(() => [route.query.lexeme, route.query.column], routeTarget)
</script>

<style scoped>
.fj-workspace {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--ui-text);
}
.fj-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.fj-heading h1 {
  font-size: 19px;
  font-weight: 700;
  margin-right: 6px;
}
.fj-actions {
  display: flex;
  gap: 4px;
  margin-left: auto;
  flex-wrap: wrap;
}
.fj-count {
  font-size: 11px;
  color: var(--ui-text-muted);
  white-space: nowrap;
}
.fj-filterbar {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  background: var(--ui-bg);
}
.fj-field {
  border: 1px solid var(--ui-border);
  border-radius: 3px;
  background: var(--ui-bg);
  padding: 4px 7px;
  height: 30px;
  font-size: 13px;
  min-width: 0;
}
.fj-search {
  width: 200px;
  flex: 1;
  max-width: 380px;
}
.fj-jump {
  width: 80px;
}
.fj-button {
  border: 1px solid var(--ui-border);
  border-radius: 3px;
  padding: 4px 8px;
  font-size: 12px;
  background: var(--ui-bg);
  white-space: nowrap;
  cursor: pointer;
}
.fj-button:hover {
  background: var(--ui-bg-elevated);
}
.fj-button:disabled {
  opacity: 0.5;
}
.fj-primary {
  color: var(--jc-accent);
  border-color: var(--jc-accent);
}
.fj-work-area {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.fj-table-area {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
}
.fj-selection-bar {
  display: flex;
  gap: 5px;
  align-items: center;
  min-height: 31px;
  font-size: 12px;
  overflow: hidden;
}
.fj-selected-value {
  min-width: 0;
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: left;
}
.fj-selection-bar > .fj-count:last-child {
  margin-left: auto;
}
.fj-error {
  display: flex;
  gap: 12px;
  color: #d14141;
  font-size: 13px;
}
.fj-error button {
  text-decoration: underline;
}
.fj-dialog {
  padding: 20px;
  max-height: 80vh;
  overflow: auto;
}
.fj-dialog h2 {
  font-weight: 600;
  font-size: 17px;
  margin-bottom: 12px;
}
.fj-dialog pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
  max-height: 36vh;
  overflow: auto;
  padding: 8px 0;
}
.fj-draft {
  padding: 12px 0;
  border-bottom: 1px solid var(--ui-border);
}
@media (max-width: 700px) {
  .fj-actions {
    margin-left: 0;
  }
  .fj-heading h1 {
    font-size: 17px;
  }
  .fj-selection-bar .fj-button {
    padding: 3px;
  }
  .fj-search {
    width: 120px;
  }
}
</style>
