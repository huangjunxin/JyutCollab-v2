<template>
  <div class="workspace-toolbar">
    <div class="presets">
      <UPopover
        v-for="preset in presets"
        :key="preset.id"
        :open="confirmId === preset.id"
        @update:open="confirmId = $event ? preset.id : null"
      >
        <button
          type="button"
          class="preset"
          :class="{ active: preset.id === currentPresetId }"
        >
          {{ preset.name
          }}<span v-if="preset.id === currentPresetId && dirty"> *</span>
        </button>
        <template #content>
          <div class="popover">
            <p>載入「{{ preset.name }}」？</p>
            <div class="dialog-actions">
              <button type="button" class="tool" @click="confirmId = null">取消</button>
              <button type="button" class="primary" @click="load(preset)">載入</button>
            </div>
          </div>
        </template>
      </UPopover>
      <UPopover
        :open="nameOpen && nameAction === 'create'"
        @update:open="$event ? openName('create') : (nameOpen = false)"
      >
        <button type="button" class="tool">新增</button>
        <template #content>
          <div class="popover">
            <label>
              預設名稱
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
      <template v-if="currentPresetId">
        <button
          type="button"
          class="tool"
          :disabled="!dirty"
          @click="emit('savePreset', currentPresetId)"
        >
          儲存
        </button>
        <UPopover
          :open="nameOpen && nameAction === 'rename'"
          @update:open="$event ? openName('rename') : (nameOpen = false)"
        >
          <button type="button" class="tool">重新命名</button>
          <template #content>
            <div class="popover">
              <label>
                預設名稱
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
              <p>刪除「{{ currentPreset?.name }}」？</p>
              <div class="dialog-actions">
                <button type="button" class="tool" @click="deleteOpen = false">取消</button>
                <button type="button" class="primary" @click="removePreset">刪除</button>
              </div>
            </div>
          </template>
        </UPopover>
      </template>
    </div>
    <div ref="pickerRoot" class="picker-root" @keydown.esc.stop="closePicker(true)">
      <button
        ref="pickerTrigger"
        type="button"
        class="tool picker-button"
        :aria-expanded="pickerOpen"
        aria-haspopup="dialog"
        @click="pickerOpen = !pickerOpen"
      >
        顯示列 {{ modelValue.length }} ▾
      </button>
      <div v-if="pickerOpen" class="picker" role="dialog" aria-label="選擇顯示列">
        <input
          v-model="query"
          class="field"
          placeholder="搜尋方言列"
          aria-label="搜尋方言列"
        />
        <label class="editable-filter">
          <input v-model="editableOnly" type="checkbox" /> 只看我可編輯
        </label>
        <div class="column-list">
          <div
            v-for="column in filteredColumns"
            :key="column.id"
            class="column-row"
          >
            <label class="column-label">
              <input
                type="checkbox"
                :checked="draft.includes(column.id)"
                @change="toggle(column.id)"
              />
              <span>{{ column.label }}</span>
            </label>
            <button
              type="button"
              class="icon-button"
              :disabled="!canMove(column.id, -1)"
              aria-label="向前移"
              title="向前移"
              @click="move(column.id, -1)"
            >
              ↑
            </button>
            <button
              type="button"
              class="icon-button"
              :disabled="!canMove(column.id, 1)"
              aria-label="向後移"
              title="向後移"
              @click="move(column.id, 1)"
            >
              ↓
            </button>
            <button
              type="button"
              class="icon-button"
              :disabled="!draft.includes(column.id)"
              :aria-label="
                draftFrozen.includes(column.id) ? '取消凍結' : '凍結'
              "
              :title="
                !draft.includes(column.id)
                  ? '請先勾選顯示此列'
                  : draftFrozen.includes(column.id)
                    ? '取消凍結'
                    : '凍結'
              "
              @click="toggleFrozen(column.id)"
            >
              {{ draftFrozen.includes(column.id) ? '◆' : '◇' }}
            </button>
          </div>
          <p v-if="filteredColumns.length === 0" class="empty">沒有符合的列</p>
        </div>
        <div class="picker-actions">
          <button
            type="button"
            class="tool"
            @click="selectAll"
          >
            全選
          </button>
          <button type="button" class="tool" @click="clearAll">清空</button>
          <button type="button" class="tool" @click="reset">預設</button>
          <button type="button" class="tool" @click="closePicker(true)">取消</button>
          <button type="button" class="primary" @click="apply">套用</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type {
  WorkspaceColumn,
  WorkspacePreset,
} from '~/types/faanjyut-workspace'

const props = defineProps<{
  columns: WorkspaceColumn[]
  modelValue: string[]
  frozenColumnIds: string[]
  presets: WorkspacePreset[]
  currentPresetId: string | null
  dirty: boolean
  isAdmin: boolean
}>()

const emit = defineEmits<{
  apply: [columns: string[], frozen: string[]]
  loadPreset: [string]
  createPreset: [string]
  savePreset: [string]
  renamePreset: [string, string]
  deletePreset: [string]
  reset: []
}>()

const pickerRoot = ref<HTMLElement | null>(null)
const pickerTrigger = ref<HTMLButtonElement | null>(null)
const pickerOpen = ref(false)
const query = ref('')
const editableOnly = ref(false)
const draft = ref<string[]>([])
const draftFrozen = ref<string[]>([])
const displayOrder = ref<string[]>([])
const nameOpen = ref(false)
const deleteOpen = ref(false)
const confirmId = ref<string | null>(null)
const nameAction = ref<'create' | 'rename'>('create')
const name = ref('')

const currentPreset = computed(() =>
  props.presets.find((p) => p.id === props.currentPresetId),
)

const filteredColumns = computed(() => {
  const order = new Map(displayOrder.value.map((id, index) => [id, index]))
  const q = query.value.trim().toLocaleLowerCase()
  return props.columns
    .filter(
      (c) =>
        (!editableOnly.value || c.canEdit) &&
        (!q ||
          [
            c.label,
            c.shortLabel,
            c.fullName,
            c.languageCode,
            c.sourceColumnLetter,
          ].some((value) => value?.toLocaleLowerCase().includes(q))),
    )
    .sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity))
})

const visibleSelectedIds = computed(() =>
  filteredColumns.value.map((c) => c.id).filter((id) => draft.value.includes(id)),
)

watch(pickerOpen, (open) => {
  if (open) {
    draft.value = [...props.modelValue]
    draftFrozen.value = props.frozenColumnIds.filter((id) =>
      props.modelValue.includes(id),
    )
    const selectedSet = new Set(props.modelValue)
    displayOrder.value = [
      ...props.modelValue,
      ...props.columns.map((c) => c.id).filter((id) => !selectedSet.has(id)),
    ]
  }
})

function closePicker(restoreFocus = false) {
  pickerOpen.value = false
  if (restoreFocus) {
    void nextTick(() => pickerTrigger.value?.focus())
  }
}

function toggle(id: string) {
  if (draft.value.includes(id)) {
    draft.value = draft.value.filter((value) => value !== id)
    draftFrozen.value = draftFrozen.value.filter((value) => value !== id)
  } else {
    draft.value = [...draft.value, id]
  }
}

function canMove(id: string, direction: -1 | 1): boolean {
  const index = visibleSelectedIds.value.indexOf(id)
  if (index < 0) return false
  const nextIndex = index + direction
  return nextIndex >= 0 && nextIndex < visibleSelectedIds.value.length
}

function move(id: string, direction: -1 | 1) {
  const visible = visibleSelectedIds.value
  const visIdx = visible.indexOf(id)
  const targetId = visible[visIdx + direction]
  if (visIdx < 0 || !targetId) return

  const i = draft.value.indexOf(id)
  const j = draft.value.indexOf(targetId)
  if (i < 0 || j < 0) return
  ;[draft.value[i], draft.value[j]] = [draft.value[j]!, draft.value[i]!]

  const nextOrder = displayOrder.value.filter((colId) => colId !== id)
  const targetOrderIdx = nextOrder.indexOf(targetId)
  if (targetOrderIdx >= 0) {
    nextOrder.splice(direction < 0 ? targetOrderIdx : targetOrderIdx + 1, 0, id)
    displayOrder.value = nextOrder
  }
}

function toggleFrozen(id: string) {
  if (!draft.value.includes(id)) return
  draftFrozen.value = draftFrozen.value.includes(id)
    ? draftFrozen.value.filter((value) => value !== id)
    : [...draftFrozen.value, id]
}

function selectAll() {
  draft.value = props.columns.map((c) => c.id)
}

function clearAll() {
  draft.value = []
  draftFrozen.value = []
}

function apply() {
  emit(
    'apply',
    [...draft.value],
    draftFrozen.value.filter((id) => draft.value.includes(id)),
  )
  pickerOpen.value = false
}

function reset() {
  emit('reset')
  pickerOpen.value = false
}

function load(preset: WorkspacePreset) {
  emit('loadPreset', preset.id)
  confirmId.value = null
}

function openName(action: 'create' | 'rename') {
  nameAction.value = action
  let n = 1
  while (props.presets.some((p) => p.name === `預設${n}`)) n++
  name.value =
    action === 'create' ? `預設${n}` : (currentPreset.value?.name ?? '')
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
.workspace-toolbar,
.presets,
.picker-actions,
.dialog-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.workspace-toolbar {
  justify-content: space-between;
}
.preset,
.tool,
.primary,
.icon-button {
  border: 1px solid var(--ui-border);
  padding: 0.35rem 0.65rem;
  background: var(--ui-bg);
  color: var(--ui-text);
  font-size: 0.8rem;
  cursor: pointer;
}
.preset.active,
.primary {
  background: var(--jc-accent-surface);
  color: white;
  border-color: var(--jc-accent-surface);
}
button:focus-visible,
.field:focus-visible {
  outline: 2px solid var(--jc-accent);
  outline-offset: 1px;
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
  z-index: 60;
  width: 340px;
  max-width: 90vw;
  background: var(--ui-bg);
  border: 1px solid var(--ui-border);
  padding: 0.75rem;
  box-shadow: var(--jc-shadow-hard-lg);
}
.field {
  width: 100%;
  border: 1px solid var(--ui-border);
  background: var(--ui-bg);
  color: inherit;
  padding: 0.4rem;
}
.editable-filter {
  display: block;
  font-size: 0.8rem;
  margin: 0.5rem 0;
}
.column-list {
  max-height: 300px;
  overflow: auto;
}
.column-row {
  display: flex;
  align-items: center;
  gap: 0.2rem;
  padding: 0.15rem 0;
}
.column-label {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 0.8rem;
}
.column-label span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.icon-button {
  padding: 0.15rem 0.35rem;
}
.picker-actions {
  margin-top: 0.5rem;
}
.picker-actions .primary {
  margin-left: auto;
}
.popover {
  background: var(--ui-bg);
  padding: 0.75rem;
  display: grid;
  gap: 0.75rem;
  min-width: 220px;
}
.popover label {
  display: grid;
  gap: 0.35rem;
}
.dialog-actions {
  justify-content: flex-end;
}
.empty {
  font-size: 0.8rem;
  padding: 0.5rem;
}
</style>
