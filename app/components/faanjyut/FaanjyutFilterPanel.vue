<template>
  <section v-if="open" class="fj-filter-panel" aria-label="高級篩選" @keydown.esc.stop="open = false">
        <FaanjyutFilterGroup :group="group" :columns="columns" :selected="selected" />
        <details>
          <summary class="cursor-pointer mb-1">詞場、行標記、來源和排序</summary>
        <div class="fp-grid2">
          <label>
            詞場分類
            <input
              v-model="themeSearch"
              list="fj-filter-theme-list"
              class="fp-field"
              placeholder="搜索或輸入大／中／小類…"
            />
            <datalist id="fj-filter-theme-list">
              <option v-for="opt in themeOptions" :key="opt.value" :value="opt.value">
                {{ opt.label }}
              </option>
            </datalist>
              <span v-if="selectedTheme" class="text-xs">第 {{ selectedTheme.level }} 級 <strong>{{ selectedTheme.label }}</strong></span>
              <button v-if="themeFailed" type="button" class="fp-mini" @click="loadThemes">重試加載詞場</button>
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
            <input v-model="localRegex" type="checkbox" /> 普通篩選使用正則表達式
          </label>
        </div>

        </details>
        <p v-if="validation" role="alert" class="text-error text-sm">{{ validation }}</p>
        <div class="fp-footer">
          <button type="button" class="fp-mini" @click="clearPanel">重置高級條件</button>
          <div class="flex gap-2">
            <button type="button" class="fp-mini" @click="open = false">取消</button>
            <button type="button" class="fp-apply" :disabled="!!validation" @click="applyPanel">應用篩選</button>
          </div>
        </div>
  </section>
</template>

<script setup lang="ts">
import { filterError, condition, type FilterGroup } from '~shared/faanjyut-filter'
import type {
  ColumnFilterRule,
  WorkspaceColumn,
  WorkspaceSortBy,
  WorkspaceThemeOption,
} from '~/types/faanjyut-workspace'

const props = defineProps<{
  selected?: string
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
const group = ref<FilterGroup>({ rules: [], logic: 'and' })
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

function toggle() {
  open.value = !open.value
  if (!open.value) return
  group.value = { rules: JSON.parse(JSON.stringify(props.columnFilters)), logic: props.columnFilterLogic }
  themeSearch.value = props.theme
  localRowMark.value = props.rowMark
  localHasComments.value = props.hasComments
  localSource.value = props.source
  localRegex.value = props.regex
  localSortBy.value = props.sortBy
  localSortDir.value = props.sortDir
  void loadThemes()
}
function addColumn(id: string) {
  if (!open.value) toggle()
  group.value.rules.push(condition(id))
}
defineExpose({ toggle, addColumn })

function clearPanel() {
  group.value = { rules: [], logic: 'and' }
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
  if (name && !props.themeOptions.some(opt => opt.value === name)) return '請從列表中選擇詞場'
  return filterError(group.value.rules)
})

function applyPanel() {
  if (validation.value) return
  open.value = false
  emit('apply', {
    columnFilters: JSON.parse(JSON.stringify(group.value.rules)),
    columnFilterLogic: group.value.logic,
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
.fj-filter-panel {
  flex-shrink: 0;
  overflow: auto;
  max-height: 42vh;
  border-bottom: 1px solid var(--fj-border);
  padding: 12px;
  background: var(--fj-surface);
  color: var(--fj-ink);
  display: grid;
  gap: 10px;
  font-size: 12px;
}
.fp-sort-row {
  display: flex;
  gap: 4px;
  align-items: center;
}
.fp-grid2 {
  margin: 6px 0;
  grid-template-columns: repeat(2, minmax(0,1fr));
  display: grid;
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
