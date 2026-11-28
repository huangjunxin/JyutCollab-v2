<template>
  <UModal :open="open" title="快速跳轉與指令" @update:open="emit('update:open', $event)">
    <template #content>
      <div class="fj-cmd" @keydown.esc.stop="emit('update:open', false)">
        <div class="fj-cmd-search">
          <input
            ref="searchInput"
            v-model="query"
            class="fj-cmd-input"
            placeholder="輸入方言名、片區、列字母或輸入 :行號 跳轉…"
            aria-label="搜尋列或指令"
            @keydown.down.prevent="moveActive(1)"
            @keydown.up.prevent="moveActive(-1)"
            @keydown.enter.prevent="executeActive"
          />
          <button
            type="button"
            class="fj-cmd-close"
            aria-label="關閉"
            @click="emit('update:open', false)"
          >
            Esc
          </button>
        </div>
        <div class="fj-cmd-list">
          <button
            v-for="(item, idx) in items"
            :key="item.key"
            type="button"
            class="fj-cmd-item"
            :class="{ active: idx === activeIndex }"
            @mouseenter="activeIndex = idx"
            @click="execute(item)"
          >
            <span
              v-if="item.swatch"
              class="fj-cmd-swatch"
              :style="item.swatch"
            />
            <span class="fj-cmd-label">{{ item.label }}</span>
            <span v-if="item.meta" class="fj-cmd-meta">{{ item.meta }}</span>
            <span v-if="item.badge" class="fj-cmd-badge">{{ item.badge }}</span>
          </button>
          <p v-if="!items.length" class="fj-cmd-empty">沒有符合的列或操作</p>
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { WorkspaceColumn, WorkspacePreset } from '~/types/faanjyut-workspace'
import { resolveFaanjyutColumnMeta } from '~shared/faanjyut-groups'
import { getColumnSwatchStyle } from '~/utils/faanjyutColor'

type PaletteItem =
  | {
      key: string
      kind: 'jumpRow'
      row: number
      label: string
      meta?: string
      badge?: string
      swatch?: Record<string, string>
    }
  | {
      key: string
      kind: 'column'
      columnId: string
      visible: boolean
      label: string
      meta: string
      badge: string
      swatch: Record<string, string>
    }
  | {
      key: string
      kind: 'preset'
      presetId: string
      label: string
      meta: string
      badge: string
      swatch?: Record<string, string>
    }

const props = defineProps<{
  open: boolean
  columns: WorkspaceColumn[]
  visibleColumnIds: string[]
  presets: WorkspacePreset[]
  totalRows: number
  isDark: boolean
}>()

const emit = defineEmits<{
  'update:open': [boolean]
  jumpColumn: [columnId: string]
  jumpRow: [row: number]
  loadPreset: [presetId: string]
}>()

const query = ref('')
const activeIndex = ref(0)
const searchInput = ref<HTMLInputElement>()

const visibleSet = computed(() => new Set(props.visibleColumnIds))

const items = computed<PaletteItem[]>(() => {
  const q = query.value.trim()
  const result: PaletteItem[] = []
  const rowMatch = q.match(/^[:#]?(\d+)$/)
  if (rowMatch) {
    const num = Number(rowMatch[1])
    if (num >= 1 && num <= props.totalRows) {
      result.push({
        key: `row:${num}`,
        kind: 'jumpRow',
        row: num,
        label: `跳至第 ${num} 行`,
        meta: `共 ${props.totalRows.toLocaleString()} 行`,
        badge: '行跳轉',
      })
    }
  }
  const lower = q.toLowerCase()
  for (const preset of props.presets) {
    if (!lower || preset.name.toLowerCase().includes(lower)) {
      result.push({
        key: `preset:${preset.id}`,
        kind: 'preset',
        presetId: preset.id,
        label: `切換視圖：${preset.name}`,
        meta: `${preset.columnIds.length} 列`,
        badge: '視圖',
      })
    }
  }
  for (const col of props.columns) {
    const meta = resolveFaanjyutColumnMeta(col)
    const searchable = [
      col.label,
      col.rawLabel,
      col.shortLabel,
      col.fullName,
      col.sourceColumnLetter,
      col.languageCode,
      col.dialectId,
      meta.subGroup,
    ]
    if (
      !lower ||
      searchable.some((v) => v?.toLowerCase().includes(lower))
    ) {
      const visible = visibleSet.value.has(col.id)
      result.push({
        key: `col:${col.id}`,
        kind: 'column',
        columnId: col.id,
        visible,
        label: col.label,
        meta: [meta.subGroup, col.sourceColumnLetter, col.fullName]
          .filter(Boolean)
          .join(' · '),
        badge: visible ? '已顯示' : '加入並跳至',
        swatch: getColumnSwatchStyle(col, props.isDark),
      })
    }
  }
  return result.slice(0, 40)
})

function moveActive(delta: number) {
  if (!items.value.length) return
  activeIndex.value =
    (activeIndex.value + delta + items.value.length) % items.value.length
}

function execute(item: PaletteItem) {
  emit('update:open', false)
  if (item.kind === 'jumpRow') emit('jumpRow', item.row)
  else if (item.kind === 'column') emit('jumpColumn', item.columnId)
  else if (item.kind === 'preset') emit('loadPreset', item.presetId)
}

function executeActive() {
  const item = items.value[activeIndex.value]
  if (item) execute(item)
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      query.value = ''
      activeIndex.value = 0
      void nextTick(() => searchInput.value?.focus())
    }
  },
)

watch(items, () => {
  activeIndex.value = 0
})
</script>

<style scoped>
.fj-cmd {
  width: min(560px, 94vw);
  background: var(--jc-canvas);
  color: var(--jc-ink);
  border: 1px solid var(--jc-border);
}
:global(.dark) .fj-cmd {
  background: var(--jc-dark-surface);
  color: #f8fafc;
  border-color: var(--jc-dark-border);
}
.fj-cmd-search {
  display: flex;
  align-items: center;
  border-bottom: 1px solid var(--jc-border);
  padding: 6px 8px;
  gap: 8px;
}
:global(.dark) .fj-cmd-search {
  border-bottom-color: var(--jc-dark-border);
}
.fj-cmd-input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  font-size: 14px;
  padding: 4px;
}
.fj-cmd-close {
  border: 1px solid var(--jc-border);
  padding: 2px 6px;
  font-size: 11px;
  color: var(--jc-muted);
  cursor: pointer;
}
.fj-cmd-list {
  max-height: 360px;
  overflow: auto;
}
.fj-cmd-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  text-align: left;
  font-size: 13px;
  border-bottom: 1px solid var(--jc-hairline);
  cursor: pointer;
}
:global(.dark) .fj-cmd-item {
  border-bottom-color: rgba(51, 65, 85, 0.5);
}
.fj-cmd-item.active {
  background: var(--jc-accent-soft);
}
.fj-cmd-swatch {
  width: 12px;
  height: 16px;
  border: 1px solid rgba(15, 23, 42, 0.25);
  flex-shrink: 0;
}
.fj-cmd-label {
  font-weight: 600;
  white-space: nowrap;
}
.fj-cmd-meta {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--jc-muted);
}
.fj-cmd-badge {
  font-size: 11px;
  padding: 1px 5px;
  border: 1px solid var(--jc-border);
  color: var(--jc-muted);
  flex-shrink: 0;
}
.fj-cmd-empty {
  padding: 20px;
  text-align: center;
  font-size: 13px;
  color: var(--jc-muted);
}
</style>
