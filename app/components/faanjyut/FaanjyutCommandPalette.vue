<template>
  <UModal :open="open" title="快速跳轉與指令" :ui="{ content: 'rounded-none sm:max-w-xl' }" @update:open="emit('update:open', $event)">
    <template #content>
      <div class="fj-cmd" @keydown.esc.stop="emit('update:open', false)">
        <div class="fj-cmd-search">
          <input
            ref="searchInput"
            v-model="query"
            class="fj-cmd-input"
            placeholder="列名、AC9160、詞條鍵或 #結果行"
            aria-label="搜尋列或指令"
            role="combobox"
            aria-expanded="true"
            aria-controls="fj-commands"
            :aria-activedescendant="items.length ? 'fj-command-' + activeIndex : undefined"
            @keydown="shortcut"
          />
          <span v-if="items.length" class="fj-cmd-meta">{{ activeIndex + 1 }}/{{ items.length }}</span>
          <button
            type="button"
            class="fj-cmd-close"
            aria-label="關閉"
            @click="emit('update:open', false)"
          >
            Esc
          </button>
        </div>
        <div id="fj-commands" class="fj-cmd-list" role="listbox">
          <button
            v-for="(item, idx) in items"
            :key="item.key"
            :id="'fj-command-' + idx"
            role="option"
            :aria-selected="idx === activeIndex"
            type="button"
            class="fj-cmd-item"
            :class="{ active: idx === activeIndex }"
            @pointermove="($event.movementX || $event.movementY) && (activeIndex = idx)"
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
          <p v-if="!items.length" class="fj-cmd-empty">{{ /^[:#]?\d+$/.test(query.trim()) ? '請輸入目前結果內的行號 1–' + totalRows : '沒有符合的列或操作' }}</p>
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { WorkspaceColumn, WorkspacePreset } from '~/types/faanjyut-workspace'
import { resolveFaanjyutColumnMeta } from '~shared/faanjyut-columns'
import { getColumnSwatchStyle } from '~/utils/faanjyutColor'

type Action = { key: string; label: string; action: () => void }
type PaletteItem =
  | (Action & { kind: 'action'; meta?: string; badge?: string; swatch?: Record<string, string> })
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
  actions?: Action[]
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
  coordinate: [text: string]
  loadPreset: [presetId: string]
}>()

const query = ref('')
const activeIndex = ref(0)
const searchInput = ref<HTMLInputElement>()

const visibleSet = computed(() => new Set(props.visibleColumnIds))

const items = computed<PaletteItem[]>(() => {
  const q = query.value.trim()
  const result: PaletteItem[] = []
  for (const item of props.actions ?? []) {
    if (item.label.includes(q)) result.push({ ...item, kind: 'action', badge: '本列' })
  }
  if (/^(?:[a-z]+\d+|>\d+|JC-\S+|\d+)$/i.test(q)) {
    result.push({ kind: 'action', key: 'coordinate', label: q, badge: /^(>|JC-)/i.test(q) ? '詞條鍵' : '匯入時原表', action: () => emit('coordinate', q) })
  }
  const rowMatch = q.match(/^[:#]?(\d+)$/)
  if (rowMatch) {
    const num = Number(rowMatch[1])
    if (num >= 1 && num <= props.totalRows) {
      result.push({
        key: `row:${num}`,
        kind: 'jumpRow',
        row: num,
        label: `跳至第 ${num} 行`,
        meta: `目前結果共 ${props.totalRows.toLocaleString()} 行`,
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
      meta.displayLabel, ...meta.aliases,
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
        meta: [col.sourceColumnLetter, col.fullName]
          .filter(Boolean)
          .join('，'),
        badge: visible ? '已顯示' : '加入並跳至',
        swatch: getColumnSwatchStyle(col, props.isDark),
      })
    }
  }
  if (!lower) return result
  const exact = new Set(props.columns.filter(c => c.sourceColumnLetter?.toLowerCase() === lower || c.label.toLowerCase() === lower).map(c => 'col:' + c.id))
  return result.sort((a, b) => Number(exact.has(b.key)) - Number(exact.has(a.key)))
})

function shortcut(event: KeyboardEvent) {
  if (event.isComposing || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return
  event.preventDefault()
  if (event.key === 'Enter') executeActive()
  else moveActive(event.key === 'ArrowDown' ? 1 : -1)
}

function moveActive(delta: number) {
  if (!items.value.length) return
  activeIndex.value =
    (activeIndex.value + delta + items.value.length) % items.value.length
  void nextTick(() => document.getElementById('fj-command-' + activeIndex.value)?.scrollIntoView({ block: 'nearest' }))
}

function execute(item: PaletteItem) {
  emit('update:open', false)
  if (item.kind === 'action') item.action()
  else if (item.kind === 'jumpRow') emit('jumpRow', item.row)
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
  if (props.open) void nextTick(() => document.getElementById('fj-commands')?.scrollTo(0, 0))
})
</script>

<style scoped>
.fj-cmd {
  width: 100%;
  background: var(--fj-surface);
  color: var(--fj-ink);
  border: 1px solid var(--fj-border);
}
.fj-cmd-search {
  display: flex;
  align-items: center;
  border-bottom: 1px solid var(--fj-border);
  padding: 6px 8px;
  gap: 8px;
}
.fj-cmd-input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--fj-ink);
  font-size: 14px;
  padding: 4px;
}
.fj-cmd-close {
  border: 1px solid var(--fj-border);
  padding: 2px 6px;
  font-size: 11px;
  color: var(--fj-muted);
  cursor: pointer;
}
.fj-cmd-list {
  max-height: min(360px, 60dvh);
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
  border-bottom: 1px solid var(--fj-hairline);
  cursor: pointer;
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
  color: var(--fj-muted);
}
.fj-cmd-badge {
  font-size: 11px;
  padding: 1px 5px;
  border: 1px solid var(--fj-border);
  color: var(--fj-muted);
  flex-shrink: 0;
}
.fj-cmd-empty {
  padding: 20px;
  text-align: center;
  font-size: 13px;
  color: var(--fj-muted);
}
</style>
