<template>
  <div class="workspace-toolbar">
    <div class="presets">
      <button
        v-for="preset in builtinPresets"
        :key="preset.id"
        type="button"
        class="preset builtin"
        :class="{ active: preset.id === currentPresetId }"
        @click="emit('loadPreset', preset.id, preset)"
      >
        {{ preset.name }}
      </button>

      <button
        v-for="preset in presets"
        :key="preset.id"
        type="button"
        class="preset"
        :class="{ active: preset.id === currentPresetId }"
        @click="emit('loadPreset', preset.id)"
      >
        {{ preset.name }}<span v-if="preset.id === currentPresetId && dirty"> *</span>
      </button>

      <UPopover
        :open="nameOpen && nameAction === 'create'"
        @update:open="$event ? openName('create') : (nameOpen = false)"
      >
        <button type="button" class="tool">+ 視圖</button>
        <template #content>
          <div class="popover">
            <label>
              視圖名稱
              <input
                v-model.trim="name"
                class="field"
                maxlength="80"
                @keydown.enter.prevent="submitName"
              />
            </label>
            <div class="dialog-actions">
              <button type="button" class="tool" @click="nameOpen = false">取消</button>
              <button type="button" class="primary" :disabled="!name" @click="submitName">
                建立
              </button>
            </div>
          </div>
        </template>
      </UPopover>

      <template v-if="currentUserPreset">
        <button
          type="button"
          class="tool"
          :disabled="!dirty"
          @click="emit('savePreset', currentUserPreset.id)"
        >
          儲存視圖
        </button>
        <UPopover
          :open="nameOpen && nameAction === 'rename'"
          @update:open="$event ? openName('rename') : (nameOpen = false)"
        >
          <button type="button" class="tool">重命名</button>
          <template #content>
            <div class="popover">
              <label>
                視圖名稱
                <input
                  v-model.trim="name"
                  class="field"
                  maxlength="80"
                  @keydown.enter.prevent="submitName"
                />
              </label>
              <div class="dialog-actions">
                <button type="button" class="tool" @click="nameOpen = false">取消</button>
                <button type="button" class="primary" :disabled="!name" @click="submitName">
                  儲存
                </button>
              </div>
            </div>
          </template>
        </UPopover>
        <UPopover v-model:open="deleteOpen">
          <button type="button" class="tool">刪除</button>
          <template #content>
            <div class="popover">
              <p>刪除視圖「{{ currentUserPreset.name }}」？</p>
              <div class="dialog-actions">
                <button type="button" class="tool" @click="deleteOpen = false">取消</button>
                <button type="button" class="primary" @click="removePreset">刪除</button>
              </div>
            </div>
          </template>
        </UPopover>
      </template>
    </div>

    <div class="right-controls">
      <select
        :value="density"
        class="tool select-tool"
        aria-label="行高密度"
        title="行高密度"
        @change="emit('update:density', ($event.target as HTMLSelectElement).value as WorkspaceDensity)"
      >
        <option value="ultra">超高密 32px</option>
        <option value="compact">緊湊 38px</option>
        <option value="standard">標準 44px</option>
        <option value="comfortable">舒展 68px</option>
      </select>

      <button
        type="button"
        class="tool"
        :class="{ activeTool: showGroupHeaders }"
        title="顯示／隱藏分組表頭"
        @click="emit('update:showGroupHeaders', !showGroupHeaders)"
      >
        片區表頭
      </button>

      <button
        type="button"
        class="tool"
        title="快速跳轉列或行 (Ctrl+K)"
        @click="emit('openCommandPalette')"
      >
        跳列 Ctrl+K
      </button>

      <div ref="pickerRoot" class="picker-root" @keydown.esc.stop="closePicker(true)">
        <button
          ref="pickerTrigger"
          type="button"
          class="tool picker-button"
          :aria-expanded="pickerOpen"
          aria-haspopup="dialog"
          @click="pickerOpen = !pickerOpen"
        >
          列管理 {{ modelValue.length }}/{{ columns.length }} ▾
        </button>

        <div v-if="pickerOpen" class="picker" role="dialog" aria-label="列與片區管理">
          <div class="picker-head">
            <input
              v-model="query"
              class="field search-field"
              placeholder="搜尋方言、片區、語系或列字母…"
              aria-label="搜尋列"
            />
            <div class="quick-pills">
              <button
                v-for="pill in roleFilters"
                :key="pill.value"
                type="button"
                class="pill"
                :class="{ active: roleFilter === pill.value }"
                @click="roleFilter = pill.value"
              >
                {{ pill.label }}
              </button>
              <button
                type="button"
                class="pill"
                :class="{ active: editableOnly }"
                @click="editableOnly = !editableOnly"
              >
                我可編輯
              </button>
            </div>
          </div>

          <div class="picker-panes">
            <div class="tree-pane">
              <div
                v-for="group in groupedTree"
                :key="group.key"
                class="tree-group"
              >
                <div class="tree-group-header">
                  <label class="group-check">
                    <input
                      type="checkbox"
                      :checked="isGroupAllChecked(group.columnIds)"
                      :indeterminate="isGroupPartialChecked(group.columnIds)"
                      @change="toggleGroup(group.columnIds)"
                    />
                    <span>{{ group.roleLabel }} · {{ group.subGroup }}</span>
                  </label>
                  <span class="group-count">{{ group.columns.length }}</span>
                </div>
                <div
                  v-for="col in group.columns"
                  :key="col.id"
                  class="tree-col-row"
                >
                  <label class="column-label">
                    <input
                      type="checkbox"
                      :checked="draftSet.has(col.id)"
                      @change="toggle(col.id)"
                    />
                    <span
                      class="col-swatch"
                      :style="swatchStyle(col)"
                    />
                    <span class="truncate">{{ col.label }}</span>
                    <span v-if="col.sourceColumnLetter" class="col-letter">{{ col.sourceColumnLetter }}</span>
                    <span v-if="col.canEdit" class="edit-tag">可寫</span>
                  </label>
                  <span v-if="col.filledCount !== undefined" class="cov-text">
                    {{ coveragePercent(col.filledCount) }}
                  </span>
                </div>
              </div>
              <p v-if="!groupedTree.length" class="empty">沒有符合的列</p>
            </div>

            <div class="selected-pane">
              <div class="selected-head">
                <span>已選列順序（拖曳排序）</span>
                <span class="group-count">{{ draft.length }}</span>
              </div>
              <div class="selected-list">
                <div
                  v-for="col in selectedColumnObjects"
                  :key="col.id"
                  class="selected-row"
                  :class="{ dragOver: dragOverId === col.id }"
                  draggable="true"
                  @dragstart="dragSourceId = col.id"
                  @dragover.prevent="dragOverId = col.id"
                  @dragleave="() => { if (dragOverId === col.id) dragOverId = null }"
                  @drop.prevent="dropSelected(col.id)"
                  @dragend="dragSourceId = null; dragOverId = null"
                >
                  <span class="drag-grip">⋮⋮</span>
                  <span class="col-swatch" :style="swatchStyle(col)" />
                  <span class="selected-name truncate">{{ col.label }}</span>
                  <button
                    type="button"
                    class="icon-button"
                    :title="draftFrozen.includes(col.id) ? '取消凍結' : '凍結此列'"
                    @click="toggleFrozen(col.id)"
                  >
                    {{ draftFrozen.includes(col.id) ? '◆' : '◇' }}
                  </button>
                  <button
                    type="button"
                    class="icon-button"
                    title="移至最前"
                    @click="moveToTop(col.id)"
                  >
                    ⤒
                  </button>
                  <button
                    type="button"
                    class="icon-button"
                    title="移除"
                    @click="toggle(col.id)"
                  >
                    ×
                  </button>
                </div>
                <p v-if="!selectedColumnObjects.length" class="empty">尚未選擇任何列</p>
              </div>
            </div>
          </div>

          <div class="picker-actions">
            <button type="button" class="tool" @click="selectAllFiltered">全選篩選結果</button>
            <button type="button" class="tool" @click="clearAll">清空</button>
            <button type="button" class="tool" @click="reset">恢復預設</button>
            <button type="button" class="tool" @click="closePicker(true)">取消</button>
            <button type="button" class="primary" @click="apply">套用</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type {
  WorkspaceColumn,
  WorkspaceDensity,
  WorkspacePreset,
} from '~/types/faanjyut-workspace'
import { resolveFaanjyutColumnMeta } from '~shared/faanjyut-groups'
import { getColumnSwatchStyle } from '~/utils/faanjyutColor'

const props = defineProps<{
  columns: WorkspaceColumn[]
  modelValue: string[]
  frozenColumnIds: string[]
  presets: WorkspacePreset[]
  currentPresetId: string | null
  dirty: boolean
  isAdmin: boolean
  density: WorkspaceDensity
  showGroupHeaders: boolean
  totalRows: number
  isDark: boolean
}>()

const emit = defineEmits<{
  apply: [columns: string[], frozen: string[]]
  loadPreset: [id: string, builtin?: WorkspacePreset]
  createPreset: [string]
  savePreset: [string]
  renamePreset: [string, string]
  deletePreset: [string]
  reset: []
  'update:density': [WorkspaceDensity]
  'update:showGroupHeaders': [boolean]
  openCommandPalette: []
}>()

const pickerRoot = ref<HTMLElement | null>(null)
const pickerTrigger = ref<HTMLButtonElement | null>(null)
const pickerOpen = ref(false)
const query = ref('')
const editableOnly = ref(false)
const roleFilter = ref<'all' | 'visible' | 'meta' | 'domestic' | 'external'>('all')
const draft = ref<string[]>([])
const draftFrozen = ref<string[]>([])
const nameOpen = ref(false)
const deleteOpen = ref(false)
const nameAction = ref<'create' | 'rename'>('create')
const name = ref('')
const dragSourceId = ref<string | null>(null)
const dragOverId = ref<string | null>(null)

const roleFilters = [
  { value: 'all', label: '全部' },
  { value: 'visible', label: '已顯示' },
  { value: 'meta', label: '元數據' },
  { value: 'domestic', label: '域內' },
  { value: 'external', label: '域外' },
] as const

const columnById = computed(
  () => new Map(props.columns.map((c) => [c.id, c])),
)

const draftSet = computed(() => new Set(draft.value))

const currentUserPreset = computed(() =>
  props.presets.find((p) => p.id === props.currentPresetId),
)

const builtinPresets = computed<WorkspacePreset[]>(() => {
  const cols = props.columns
  if (!cols.length) return []
  const coreIds = ['CZ', 'K', 'A', 'I'].flatMap((l) =>
    cols.filter((c) => c.sourceColumnLetter === l).map((c) => c.id),
  )
  const freezeCore = ['CZ', 'K', 'A'].flatMap((l) =>
    cols.filter((c) => c.sourceColumnLetter === l).map((c) => c.id),
  )
  const myEditable = cols
    .filter(
      (c) =>
        c.sourceRole === 'domestic' &&
        (c.canEdit || ['guangzhou', 'hongkong'].includes(c.dialectId || '')),
    )
    .map((c) => c.id)

  const guangfuWuyi = cols
    .filter((c) => {
      const m = resolveFaanjyutColumnMeta(c)
      return (
        m.roleGroup === 'domestic' &&
        (m.subGroup === '廣府／珠三角' || m.subGroup === '江門五邑')
      )
    })
    .map((c) => c.id)

  const metaAll = cols
    .filter((c) => resolveFaanjyutColumnMeta(c).roleGroup === 'meta')
    .map((c) => c.id)

  const domesticAll = cols
    .filter((c) => c.sourceRole === 'domestic')
    .map((c) => c.id)

  return [
    {
      id: 'builtin:editable',
      name: '核心＋我可編輯',
      columnIds: [...new Set([...coreIds, ...myEditable])],
      frozenColumnIds: freezeCore,
      builtin: true,
    },
    {
      id: 'builtin:guangfu_wuyi',
      name: '廣府＋五邑對照',
      columnIds: [...new Set([...coreIds, ...guangfuWuyi])],
      frozenColumnIds: freezeCore,
      builtin: true,
    },
    {
      id: 'builtin:metadata',
      name: '元數據與詞場',
      columnIds: [...new Set([...coreIds, ...metaAll])],
      frozenColumnIds: freezeCore,
      builtin: true,
    },
    {
      id: 'builtin:domestic',
      name: '全域內方言',
      columnIds: [...new Set([...coreIds, ...domesticAll])],
      frozenColumnIds: freezeCore,
      builtin: true,
    },
  ]
})

const groupedTree = computed(() => {
  const q = query.value.trim().toLowerCase()
  const groups = new Map<
    string,
    {
      key: string
      roleLabel: string
      subGroup: string
      order: number
      columns: WorkspaceColumn[]
      columnIds: string[]
    }
  >()
  const roleLabelMap = {
    meta: '元數據',
    domestic: '域內',
    external: '域外',
  } as const

  for (const col of props.columns) {
    const meta = resolveFaanjyutColumnMeta(col)
    if (editableOnly.value && !col.canEdit) continue
    if (roleFilter.value === 'visible' && !draftSet.value.has(col.id)) continue
    if (
      (roleFilter.value === 'meta' ||
        roleFilter.value === 'domestic' ||
        roleFilter.value === 'external') &&
      meta.roleGroup !== roleFilter.value
    ) {
      continue
    }
    if (q) {
      const hit = [
        col.label,
        col.rawLabel,
        col.shortLabel,
        col.fullName,
        col.languageCode,
        col.sourceColumnLetter,
        meta.subGroup,
      ].some((v) => v?.toLowerCase().includes(q))
      if (!hit) continue
    }
    const key = `${meta.roleGroup}:${meta.subGroup}`
    let g = groups.get(key)
    if (!g) {
      g = {
        key,
        roleLabel: roleLabelMap[meta.roleGroup],
        subGroup: meta.subGroup,
        order: meta.groupOrder,
        columns: [],
        columnIds: [],
      }
      groups.set(key, g)
    }
    g.columns.push(col)
    g.columnIds.push(col.id)
  }

  return [...groups.values()].sort((a, b) => a.order - b.order)
})

const selectedColumnObjects = computed(() =>
  draft.value
    .map((id) => columnById.value.get(id))
    .filter((c): c is WorkspaceColumn => !!c),
)

watch(pickerOpen, (open) => {
  if (open) {
    draft.value = [...props.modelValue]
    draftFrozen.value = props.frozenColumnIds.filter((id) =>
      props.modelValue.includes(id),
    )
  }
})

function swatchStyle(col: WorkspaceColumn) {
  return getColumnSwatchStyle(col, props.isDark)
}

function coveragePercent(filledCount: number): string {
  if (!props.totalRows) return ''
  const pct = Math.min(100, Math.round((filledCount / props.totalRows) * 100))
  return `${pct}%`
}

function isGroupAllChecked(ids: string[]) {
  return ids.length > 0 && ids.every((id) => draftSet.value.has(id))
}

function isGroupPartialChecked(ids: string[]) {
  const count = ids.filter((id) => draftSet.value.has(id)).length
  return count > 0 && count < ids.length
}

function toggleGroup(ids: string[]) {
  if (isGroupAllChecked(ids)) {
    const rm = new Set(ids)
    draft.value = draft.value.filter((id) => !rm.has(id))
    draftFrozen.value = draftFrozen.value.filter((id) => !rm.has(id))
  } else {
    const added = ids.filter((id) => !draftSet.value.has(id))
    draft.value = [...draft.value, ...added]
  }
}

function closePicker(restoreFocus = false) {
  pickerOpen.value = false
  if (restoreFocus) {
    void nextTick(() => pickerTrigger.value?.focus())
  }
}

function toggle(id: string) {
  if (draftSet.value.has(id)) {
    draft.value = draft.value.filter((value) => value !== id)
    draftFrozen.value = draftFrozen.value.filter((value) => value !== id)
  } else {
    draft.value = [...draft.value, id]
  }
}

function toggleFrozen(id: string) {
  if (!draftSet.value.has(id)) return
  draftFrozen.value = draftFrozen.value.includes(id)
    ? draftFrozen.value.filter((value) => value !== id)
    : [...draftFrozen.value, id]
}

function moveToTop(id: string) {
  draft.value = [id, ...draft.value.filter((v) => v !== id)]
}

function dropSelected(targetId: string) {
  const sourceId = dragSourceId.value
  dragSourceId.value = null
  dragOverId.value = null
  if (!sourceId || sourceId === targetId) return
  const next = draft.value.filter((v) => v !== sourceId)
  const idx = next.indexOf(targetId)
  if (idx >= 0) next.splice(idx, 0, sourceId)
  draft.value = next
}

function selectAllFiltered() {
  const filteredIds = groupedTree.value.flatMap((g) => g.columnIds)
  const merged = [...draft.value]
  for (const id of filteredIds) {
    if (!draftSet.value.has(id)) merged.push(id)
  }
  draft.value = merged
}

function clearAll() {
  draft.value = []
  draftFrozen.value = []
}

function apply() {
  emit(
    'apply',
    [...draft.value],
    draftFrozen.value.filter((id) => draftSet.value.has(id)),
  )
  pickerOpen.value = false
}

function reset() {
  emit('reset')
  pickerOpen.value = false
}

function openName(action: 'create' | 'rename') {
  nameAction.value = action
  let n = 1
  while (props.presets.some((p) => p.name === `視圖${n}`)) n++
  name.value =
    action === 'create' ? `視圖${n}` : (currentUserPreset.value?.name ?? '')
  nameOpen.value = true
}

function submitName() {
  if (!name.value) return
  if (nameAction.value === 'create') emit('createPreset', name.value)
  else if (props.currentPresetId) {
    emit('renamePreset', props.currentPresetId, name.value)
  }
  nameOpen.value = false
}

function removePreset() {
  if (props.currentPresetId) emit('deletePreset', props.currentPresetId)
  deleteOpen.value = false
}

function outside(event: MouseEvent) {
  if (pickerOpen.value && !pickerRoot.value?.contains(event.target as Node)) {
    pickerOpen.value = false
  }
}

onMounted(() => document.addEventListener('click', outside))
onBeforeUnmount(() => document.removeEventListener('click', outside))
</script>

<style scoped>
.workspace-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 3px 8px;
  border-bottom: 1px solid var(--jc-border);
  background: var(--jc-canvas-soft);
  flex-shrink: 0;
  flex-wrap: wrap;
}
:global(.dark) .workspace-toolbar {
  border-bottom-color: var(--jc-dark-border);
  background: var(--jc-dark-bg);
}
.presets,
.right-controls,
.picker-actions,
.dialog-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}
.preset,
.tool,
.primary,
.icon-button,
.pill {
  border: 1px solid var(--jc-border);
  padding: 2px 7px;
  height: 24px;
  background: var(--jc-canvas);
  color: var(--jc-ink);
  font-size: 11px;
  line-height: 18px;
  cursor: pointer;
  white-space: nowrap;
}
:global(.dark) .preset,
:global(.dark) .tool,
:global(.dark) .icon-button,
:global(.dark) .pill {
  border-color: var(--jc-dark-border);
  background: var(--jc-dark-surface);
  color: #e2e8f0;
}
.preset.builtin {
  border-style: dashed;
}
.preset.active,
.primary,
.pill.active,
.tool.activeTool {
  background: var(--jc-accent-surface);
  color: white;
  border-color: var(--jc-accent-surface);
  border-style: solid;
}
.select-tool {
  padding: 0 4px;
}
button:focus-visible,
.field:focus-visible,
.select-tool:focus-visible {
  outline: 2px solid var(--jc-accent);
  outline-offset: -1px;
}
button:disabled {
  opacity: 0.4;
  cursor: default;
}
.picker-root {
  position: relative;
}
.picker {
  position: absolute;
  right: 0;
  top: 100%;
  margin-top: 2px;
  z-index: 65;
  width: min(640px, 94vw);
  background: var(--jc-canvas);
  color: var(--jc-ink);
  border: 1px solid var(--jc-border);
  padding: 8px;
  box-shadow: var(--jc-shadow-hard-lg);
}
:global(.dark) .picker {
  background: var(--jc-dark-surface);
  color: #f8fafc;
  border-color: var(--jc-dark-border);
  box-shadow: var(--jc-shadow-hard-lg-dark);
}
.picker-head {
  display: grid;
  gap: 6px;
  margin-bottom: 6px;
}
.quick-pills {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}
.field {
  width: 100%;
  border: 1px solid var(--jc-border);
  background: var(--jc-canvas);
  color: inherit;
  padding: 4px 7px;
  font-size: 12px;
}
:global(.dark) .field {
  border-color: var(--jc-dark-border);
  background: var(--jc-dark-bg);
}
.picker-panes {
  display: grid;
  grid-template-columns: 1.25fr 1fr;
  gap: 8px;
  height: 320px;
}
@media (max-width: 600px) {
  .picker-panes {
    grid-template-columns: 1fr;
    height: 360px;
  }
}
.tree-pane,
.selected-pane {
  border: 1px solid var(--jc-border);
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: auto;
}
:global(.dark) .tree-pane,
:global(.dark) .selected-pane {
  border-color: var(--jc-dark-border);
}
.tree-group-header,
.selected-head {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 6px;
  font-size: 11px;
  font-weight: 700;
  background: var(--jc-canvas-soft);
  border-bottom: 1px solid var(--jc-border);
}
:global(.dark) .tree-group-header,
:global(.dark) .selected-head {
  background: var(--jc-dark-bg);
  border-bottom-color: var(--jc-dark-border);
}
.group-check {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}
.group-count {
  font-size: 10px;
  color: var(--jc-muted);
}
.tree-col-row,
.selected-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 6px;
  border-bottom: 1px solid var(--jc-hairline);
  font-size: 12px;
}
:global(.dark) .tree-col-row,
:global(.dark) .selected-row {
  border-bottom-color: rgba(51, 65, 85, 0.45);
}
.selected-row.dragOver {
  border-top: 2px solid var(--jc-accent);
}
.column-label {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}
.col-swatch {
  width: 10px;
  height: 14px;
  border: 1px solid rgba(15, 23, 42, 0.25);
  flex-shrink: 0;
}
.col-letter {
  font-family: var(--jc-font-mono);
  font-size: 10px;
  color: var(--jc-muted);
}
.edit-tag {
  font-size: 10px;
  padding: 0 3px;
  border: 1px solid var(--jc-accent);
  color: var(--jc-accent);
}
.cov-text {
  font-size: 10px;
  color: var(--jc-muted);
  font-variant-numeric: tabular-nums;
}
.selected-list {
  flex: 1;
  overflow: auto;
}
.selected-name {
  flex: 1;
  min-width: 0;
}
.drag-grip {
  cursor: grab;
  color: var(--jc-muted);
  font-size: 11px;
}
.icon-button {
  padding: 0 4px;
  height: 20px;
  line-height: 18px;
}
.picker-actions {
  margin-top: 8px;
}
.picker-actions .primary {
  margin-left: auto;
}
.popover {
  background: var(--jc-canvas);
  padding: 10px;
  display: grid;
  gap: 8px;
  min-width: 220px;
}
:global(.dark) .popover {
  background: var(--jc-dark-surface);
}
.popover label {
  display: grid;
  gap: 4px;
  font-size: 12px;
}
.dialog-actions {
  justify-content: flex-end;
}
.empty {
  font-size: 12px;
  color: var(--jc-muted);
  padding: 12px;
  text-align: center;
}
</style>
