<template>
  <UPopover v-model:open="open">
    <button
      type="button"
      class="fj-adv-btn"
      :class="{ active: activeCount > 0 }"
    >
      進階篩選<template v-if="activeCount"> ({{ activeCount }})</template> ▾
    </button>
    <template #content>
      <div class="fj-filter-panel">
        <div class="fp-section">
          <div class="fp-head">
            <span>指定列狀態組合</span>
            <div class="fp-logic">
              <button
                type="button"
                class="fp-mini"
                :class="{ active: localLogic === 'and' }"
                @click="localLogic = 'and'"
              >
                全部滿足 (AND)
              </button>
              <button
                type="button"
                class="fp-mini"
                :class="{ active: localLogic === 'or' }"
                @click="localLogic = 'or'"
              >
                任一滿足 (OR)
              </button>
            </div>
          </div>

          <div
            v-for="(rule, idx) in localRules"
            :key="idx"
            class="fp-rule-row"
          >
            <select v-model="rule.columnId" class="fp-field flex-1" aria-label="目標列">
              <option v-for="col in columns" :key="col.id" :value="col.id">
                {{ col.label }}{{ col.sourceColumnLetter ? ` (${col.sourceColumnLetter})` : '' }}
              </option>
            </select>
            <select v-model="rule.state" class="fp-field w-24" aria-label="格狀態">
              <option value="normal">有值</option>
              <option value="null">未填</option>
              <option value="absent">無此詞 (_)</option>
              <option value="cleared">已清空 (∅)</option>
            </select>
            <button
              type="button"
              class="fp-mini"
              aria-label="移除條件"
              @click="localRules.splice(idx, 1)"
            >
              ×
            </button>
          </div>
          <button
            type="button"
            class="fp-add"
            :disabled="localRules.length >= 10 || !columns.length"
            @click="addRule"
          >
            + 新增列條件
          </button>
        </div>

        <div class="fp-grid2">
          <label>
            詞場分類
            <input
              v-model="themeSearch"
              list="fj-filter-theme-list"
              class="fp-field"
              placeholder="搜尋或輸入大／中／小類…"
            />
            <datalist id="fj-filter-theme-list">
              <option v-for="opt in themeOptions" :key="opt.value" :value="opt.value">
                {{ opt.label }}
              </option>
            </datalist>
              <span v-if="selectedTheme" class="text-xs">第 {{ selectedTheme.level }} 級 <strong>{{ selectedTheme.label }}</strong></span>
              <button v-if="themeFailed" type="button" class="fp-mini" @click="loadThemes">重試載入詞場</button>
          </label>
          <label>
            行標記 (I)
            <input
              v-model="localRowMark"
              class="fp-field"
              placeholder="例如：? 或 !"
              maxlength="40"
            />
          </label>
        </div>

        <div class="fp-grid2">
          <label>
            詞條來源
            <select v-model="localSource" class="fp-field">
              <option value="">全部來源</option>
              <option value="import">原表導入</option>
              <option value="platform">平台新增 (JC-)</option>
            </select>
          </label>
          <label>
            排序方式
            <div class="fp-sort-row">
              <select v-model="localSortBy" class="fp-field flex-1">
                <option value="matrixOrder">原表順序</option>
                <option value="composite">綜合音</option>
                <option value="headword">代表字</option>
                <option value="updatedAt">最近修改</option>
                <option value="completeness">全表方音有讀音列數（不含無此詞）</option>
              </select>
              <select v-model="localSortDir" class="fp-field w-16">
                <option value="asc">升序</option>
                <option value="desc">降序</option>
              </select>
            </div>
          </label>
        </div>

        <div class="fp-checks">
          <label class="fp-check">
            <input v-model="localHasComments" type="checkbox" /> 僅看含未歸檔批註
          </label>
          <label v-if="!literal" class="fp-check">
            <input v-model="localRegex" type="checkbox" /> 正則表達式搜尋
          </label>
        </div>

        <p v-if="validation" role="alert" class="text-error text-sm">{{ validation }}</p>
        <div class="fp-footer">
          <button type="button" class="fp-mini" @click="clearPanel">重置進階條件</button>
          <div class="flex gap-2">
            <button type="button" class="fp-mini" @click="open = false">取消</button>
            <button type="button" class="fp-apply" :disabled="!!validation" @click="applyPanel">套用篩選</button>
          </div>
        </div>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import type {
  ColumnFilterRule,
  WorkspaceColumn,
  WorkspaceSortBy,
  WorkspaceThemeOption,
} from '~/types/faanjyut-workspace'

const props = defineProps<{
  columns: WorkspaceColumn[]
  columnFilters: ColumnFilterRule[]
  columnFilterLogic: 'and' | 'or'
  theme: string
  rowMark: string
  hasComments: boolean
  source: '' | 'platform' | 'import'
  literal?: boolean
  regex: boolean
  sortBy: WorkspaceSortBy
  sortDir: 'asc' | 'desc'
  themeOptions: WorkspaceThemeOption[]
  loadThemeOptions?: () => Promise<WorkspaceThemeOption[]>
}>()

const emit = defineEmits<{
  apply: [
    payload: {
      columnFilters: ColumnFilterRule[]
      columnFilterLogic: 'and' | 'or'
      theme: string
      rowMark: string
      hasComments: boolean
      source: '' | 'platform' | 'import'
      regex: boolean
      sortBy: WorkspaceSortBy
      sortDir: 'asc' | 'desc'
    },
  ]
}>()

const open = ref(false)
const localRules = ref<ColumnFilterRule[]>([])
const localLogic = ref<'and' | 'or'>('and')
const themeSearch = ref('')
const themeFailed = ref(false)
const selectedTheme = computed(() => props.themeOptions.find(opt => opt.value === themeSearch.value.trim()))
async function loadThemes() {
  themeFailed.value = false
  try {
    await props.loadThemeOptions?.()
  } catch {
    themeFailed.value = true
  }
}
const localRowMark = ref('')
const localHasComments = ref(false)
const localSource = ref<'' | 'platform' | 'import'>('')
const localRegex = ref(false)
const localSortBy = ref<WorkspaceSortBy>('matrixOrder')
const localSortDir = ref<'asc' | 'desc'>('asc')

const activeCount = computed(() => {
  let count = props.columnFilters.length
  if (props.theme) count++
  if (props.rowMark) count++
  if (props.hasComments) count++
  if (props.source) count++
  if (props.regex) count++
  if (props.sortBy !== 'matrixOrder' || props.sortDir !== 'asc') count++
  return count
})

watch(open, (isOpen) => {
  if (!isOpen) return
  localRules.value = props.columnFilters.map((r) => ({ ...r }))
  localLogic.value = props.columnFilterLogic
  themeSearch.value = props.theme
  localRowMark.value = props.rowMark
  localHasComments.value = props.hasComments
  localSource.value = props.source
  localRegex.value = props.regex
  localSortBy.value = props.sortBy
  localSortDir.value = props.sortDir
  void loadThemes()
})

function addRule() {
  const defaultCol =
    props.columns.find((c) => c.sourceRole === 'domestic')?.id ??
    props.columns[0]?.id
  if (!defaultCol) return
  localRules.value.push({ columnId: defaultCol, state: 'normal' })
}

function clearPanel() {
  localRules.value = []
  localLogic.value = 'and'
  themeSearch.value = ''
  localRowMark.value = ''
  localHasComments.value = false
  localSource.value = ''
  localRegex.value = false
  localSortBy.value = 'matrixOrder'
  localSortDir.value = 'asc'
  applyPanel()
}

const validation = computed(() => {
  const name = themeSearch.value.trim()
  if (name && !props.themeOptions.some(opt => opt.value === name)) return '請從清單選取完整詞場名稱'
  if (localRules.value.length > 10) return '最多可設 10 個列條件'
  const used = new Map<string, Set<string>>()
  for (const rule of localRules.value) {
    const states = used.get(rule.columnId) ?? new Set<string>()
    if (states.has(rule.state)) return '請移除重複條件'
    if (states.size && localLogic.value === 'and') return '同一格無法同時符合多種狀態，請改選「或」'
    states.add(rule.state)
    used.set(rule.columnId, states)
  }
  return ''
})

function applyPanel() {
  if (validation.value) return
  open.value = false
  emit('apply', {
    columnFilters: localRules.value.map((r) => ({ ...r })),
    columnFilterLogic: localLogic.value,
    theme: themeSearch.value.trim(),
    rowMark: localRowMark.value.trim(),
    hasComments: localHasComments.value,
    source: localSource.value,
    regex: localRegex.value,
    sortBy: localSortBy.value,
    sortDir: localSortDir.value,
  })
}
</script>

<style scoped>
.fj-adv-btn {
  border: 1px solid var(--fj-border);
  background: var(--fj-surface);
  color: var(--fj-ink);
  padding: 0 8px;
  height: 26px;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}
.fj-adv-btn.active {
  border-color: var(--jc-accent);
  color: var(--jc-accent);
  background: var(--jc-accent-soft);
}
.fj-filter-panel {
  width: min(440px, 94vw);
  padding: 12px;
  background: var(--fj-surface);
  color: var(--fj-ink);
  display: grid;
  gap: 10px;
  font-size: 12px;
}
.fp-section {
  display: grid;
  gap: 6px;
}
.fp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-weight: 700;
}
.fp-logic {
  display: flex;
  gap: 4px;
}
.fp-rule-row,
.fp-sort-row {
  display: flex;
  gap: 4px;
  align-items: center;
}
.fp-grid2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.fp-grid2 label {
  display: grid;
  gap: 4px;
  font-weight: 600;
}
.fp-field {
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  height: 28px;
  padding: 2px 6px;
  min-width: 0;
}
.fp-mini,
.fp-add,
.fp-apply {
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  padding: 3px 8px;
  font-size: 11px;
  cursor: pointer;
}
.fp-mini.active,
.fp-apply {
  background: var(--jc-accent-surface);
  border-color: var(--jc-accent-surface);
  color: white;
}
.fp-add {
  justify-self: start;
}
.fp-checks {
  display: flex;
  gap: 14px;
  flex-wrap: wrap;
}
.fp-check {
  display: flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
}
.fp-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 6px;
  border-top: 1px solid var(--fj-hairline);
}
</style>
