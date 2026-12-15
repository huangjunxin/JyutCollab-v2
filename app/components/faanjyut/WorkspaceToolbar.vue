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
        v-for="preset in quickPresets"
        :key="preset.id"
        type="button"
        class="preset"
        :class="{ active: preset.id === currentPresetId }"
        @click="emit('loadPreset', preset.id)"
      >
        {{ preset.name }}<span v-if="preset.id === currentPresetId && dirty"> *</span>
      </button>

      <UPopover v-if="presets.length > quickPresets.length">
        <button type="button" class="tool">全部視圖（{{ presets.length }}）</button>
        <template #content="{ close }">
          <div class="popover">
            <input v-model="presetSearch" class="field" type="search" placeholder="搜尋視圖" aria-label="搜尋視圖" />
            <div class="max-h-64 overflow-auto flex flex-col">
              <button v-for="preset in filteredPresets" :key="preset.id" type="button" class="tool text-left"
                @click="emit('loadPreset', preset.id); close()">{{ preset.name }}</button>
              <p v-if="!filteredPresets.length">沒有符合的視圖</p>
            </div>
          </div>
        </template>
      </UPopover>
      <UPopover
        :open="nameOpen && nameAction === 'create'"
        @update:open="$event ? openName('create') : (nameOpen = false)"
      >
        <button type="button" class="tool" :disabled="presets.length >= 100" title="最多 100 個個人視圖">+ 視圖</button>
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
                我可編輯（{{ editableCount }}）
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
                    <span>{{ group.roleLabel }} <strong class="ml-1">{{ group.subGroup }}</strong></span>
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
                  <span v-if="col.filledCount !== undefined" class="cov-text" :title="'全表有值 ' + col.filledCount + ' / ' + totalRows">
                    {{ coveragePercent(col.filledCount) }}
                  </span>
                </div>
              </div>
              <p v-if="!groupedTree.length" class="empty">沒有符合的列</p>
            </div>

            <div class="selected-pane">
              <div class="selected-head">
                <span>已選列順序（拖曳或方向鍵）</span>
                <span class="group-count">已選 {{ draft.length }}/250 <span class="ml-2">凍結</span> {{ draftFrozen.length }}/50</span>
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
                  <button type="button" class="drag-grip" :aria-label="'移動' + col.label"
                  @keydown.left.prevent="shiftColumn(col.id, -1)" @keydown.right.prevent="shiftColumn(col.id, 1)"
                  @keydown.up.prevent="shiftColumn(col.id, -1)" @keydown.down.prevent="shiftColumn(col.id, 1)"
                  @click="moving = moving === col.id ? '' : col.id">⋮⋮</button>
                <select v-if="moving === col.id" aria-label="移到哪一列之前" class="max-w-28" @change="moveBefore(col.id, ($event.target as HTMLSelectElement).value)">
                  <option value="" disabled selected>移至列前</option>
                  <option v-for="target in selectedColumnObjects" :key="target.id" :disabled="target.id === col.id" :value="target.id">{{ target.label }}</option>
                </select>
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
            <span v-if="selectionError" role="alert" class="text-error text-xs">{{ selectionError }}</span>
            <button type="button" class="tool" @click="selectAllFiltered">全選篩選結果</button>
            <button type="button" class="tool" @click="clearAll">清空</button>
            <button type="button" class="tool" @click="reset">恢復預設</button>
            <button type="button" class="tool" @click="closePicker(true)">取消</button>
            <button type="button" class="primary" :disabled="!!selectionError" @click="apply">套用</button>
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
import { builtinViews, reorderBefore } from '~/utils/faanjyutView'
import { getColumnSwatchStyle } from '~/utils/faanjyutColor'

const props = defineProps<{
  freezeError: (ids: string[], frozen: string[]) => string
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
const editableCount = computed(() => props.columns.filter(column => column.canEdit).length)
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

const presetSearch = ref('')
const filteredPresets = computed(() => props.presets.filter(p => p.name.toLowerCase().includes(presetSearch.value.trim().toLowerCase())))
const quickPresets = computed(() => {
  const others = props.presets.filter(p => p.id !== props.currentPresetId)
  return currentUserPreset.value ? [currentUserPreset.value, ...others.slice(0, 2)] : others.slice(0, 3)
})
const builtinPresets = computed(() => builtinViews(props.columns))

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
        meta.subGroup, meta.displayLabel, ...meta.aliases,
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
  const pct = Math.round((filledCount / props.totalRows) * 100)
  return `${filledCount}/${props.totalRows}（${pct}%）`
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

const moving = ref('')
function moveBefore(id: string, target: string) {
  draft.value = reorderBefore(draft.value, id, target)
  moving.value = ''
}
function shiftColumn(id: string, step: number) {
  const target = draft.value[draft.value.indexOf(id) + step]
  if (!target) return
  if (step < 0) moveBefore(id, target)
  else moveBefore(target, id)
}

function moveToTop(id: string) {
  draft.value = [id, ...draft.value.filter((v) => v !== id)]
}

function dropSelected(targetId: string) {
  const sourceId = dragSourceId.value
  dragSourceId.value = null
  dragOverId.value = null
  if (!sourceId || sourceId === targetId) return
  draft.value = reorderBefore(draft.value, sourceId, targetId)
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

const selectionError = computed(() => {
  if (!draft.value.length) return '請至少選一列'
  if (draft.value.length > 250) return '最多選取 250 列'
  if (draftFrozen.value.length > 50) return '最多凍結 50 列'
  return props.freezeError(draft.value, draftFrozen.value)
})

function apply() {
  if (selectionError.value) return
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
  border-bottom: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  flex-shrink: 0;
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
.presets {
  flex: 1;
  min-width: 0;
  flex-wrap: nowrap;
  overflow-x: auto;
  scrollbar-width: thin;
}
.right-controls { flex-shrink: 0; }
.preset,
.tool,
.primary,
.icon-button,
.pill {
  border: 1px solid var(--fj-border);
  padding: 2px 7px;
  height: 24px;
  background: var(--fj-surface);
  color: var(--fj-ink);
  font-size: 11px;
  line-height: 18px;
  cursor: pointer;
  white-space: nowrap;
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
  position: fixed;
  right: 8px;
  top: min(22vh, 150px);
  max-height: calc(78dvh - 10px);
  overflow: auto;
  margin-top: 2px;
  z-index: 65;
  width: min(640px, 94vw);
  background: var(--fj-surface);
  color: var(--fj-ink);
  border: 1px solid var(--fj-border);
  padding: 8px;
  box-shadow: var(--fj-editor-shadow);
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
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  padding: 4px 7px;
  font-size: 12px;
}
.picker-panes {
  display: grid;
  grid-template-columns: 1.25fr 1fr;
  gap: 8px;
  height: clamp(130px, 78dvh - 180px, 360px);
}
@media (max-width: 600px) {
  .picker-panes {
    grid-template-columns: 1fr;
    height: 360px;
  }
}
.tree-pane,
.selected-pane {
  border: 1px solid var(--fj-border);
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: auto;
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
  background: var(--fj-surface-soft);
  border-bottom: 1px solid var(--fj-border);
}
.group-check {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}
.group-count {
  font-size: 10px;
  color: var(--fj-muted);
}
.tree-col-row,
.selected-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 6px;
  border-bottom: 1px solid var(--fj-hairline);
  font-size: 12px;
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
  color: var(--fj-muted);
}
.edit-tag {
  font-size: 10px;
  padding: 0 3px;
  border: 1px solid var(--jc-accent);
  color: var(--jc-accent);
}
.cov-text {
  font-size: 10px;
  color: var(--fj-muted);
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
  color: var(--fj-muted);
  font-size: 11px;
}
.icon-button {
  padding: 0 4px;
  height: 20px;
  line-height: 18px;
}
.picker-actions {
  position: sticky;
  bottom: 0;
  background: var(--fj-surface);
  margin-top: 8px;
}
.picker-actions .primary {
  margin-left: auto;
}
.popover {
  background: var(--fj-surface);
  color: var(--fj-ink);
  padding: 10px;
  display: grid;
  gap: 8px;
  min-width: 220px;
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
  color: var(--fj-muted);
  padding: 12px;
  text-align: center;
}
</style>
