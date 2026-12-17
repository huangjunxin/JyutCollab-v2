<template>
  <aside v-bind="$attrs" v-show="open" class="panel" :class="{ standalone }" aria-label="協作側邊欄">
    <header class="panel-header">
      <div v-if="!standalone" class="panel-tabs" role="tablist" @keydown="moveTab">
        <button
          v-for="item in visibleTabs"
          :key="item.id"
          type="button"
          role="tab"
          :id="`fj-tab-${item.id}`"
          aria-controls="fj-panel-body"
          class="panel-tab"
          :class="{ active: tab === item.id }"
          :aria-selected="tab === item.id"
          :tabindex="tab === item.id ? 0 : -1"
          @click="emit('update:tab', item.id)"
        >
          {{ item.id === 'phonetics' ? columnGuide : item.label }}
        </button>
      </div>
      <button
        type="button"
        class="close"
        aria-label="關閉"
        @click="emit('update:open', false)"
      >
        ×
      </button>
    </header>

    <div v-if="targetLexemeLabel || targetColumn" class="context-strip">
      <span v-if="tab !== 'detail' && targetLexemeLabel" class="ctx-lexeme jc-headword-rare-font">
        {{ targetLexemeLabel }}
      </span>
      <span
        v-if="targetColumn"
        class="ctx-col"
        :style="targetColSwatch"
      >
        {{ targetColumn.label }}
      </span>
      <button v-if="!standalone && ((tab === 'comments' && target) || (tab === 'phonetics' && targetColumn))" type="button"
        class="link ml-auto shrink-0" :aria-pressed="pinned" @click="emit('pin')">
        {{ pinned ? '解除固定' : tab === 'phonetics' ? '固定此列' : '固定討論' }}
      </button>
    </div>

    <div :id="standalone ? undefined : 'fj-panel-body'" class="panel-body" :role="standalone ? undefined : 'tabpanel'" :aria-labelledby="standalone ? undefined : `fj-tab-${tab}`" tabindex="0">
      <p v-if="loading" class="muted">加載中…</p>
      <p v-if="error" class="error">
        {{ error }} <button type="button" class="link" @click="load">重試</button>
      </p>

      <template v-if="!loading">
        <template v-if="tab === 'detail'">
          <button v-if="backTarget" class="link mb-2" @click="goBack">← 返回{{ backTarget.label }}</button>
          <p v-if="!target?.lexemeId" class="muted">選擇詞條查看詳情</p>
          <template v-else-if="detail">
            <div class="detail-head">
              <span class="detail-title jc-headword-rare-font">
                {{ detail.header.representativeChar?.display || detail.header.compositePronunciation?.display || detail.header.compositePronunciation?.raw || detail.header.sourceKey }}
              </span>
              <span v-if="detail.header.representativeChar?.display || detail.header.compositePronunciation?.display || detail.header.compositePronunciation?.raw" class="meta">{{ detail.header.sourceKey }}</span>
              <span v-if="detail.header.representativeChar?.display" class="meta">{{ detail.header.compositePronunciation?.display || detail.header.compositePronunciation?.raw }}</span>
            </div>
            <FaanjyutCellText definition :text="detail.header.definitionRaw || '—'" />
            <div v-if="detail.header.pos" class="grammar">
              <span class="meta">語法</span>
              <span>{{ detail.header.pos }}</span>
            </div>
            <button v-if="!standalone && writeEnabled && canEditMeanings" class="link" type="button"
              @click="emit('meanings', detail.header.id)">編輯釋義與語法</button>

            <div v-if="detail.links.length" class="sub-block">
              <div class="sub-title">關聯詞條</div>
              <div class="link-chips">
                <template v-for="link in detail.links" :key="link.id">
                  <button v-if="link.toLexemeId" type="button" class="link-chip" @click="follow(link.toLexemeId)">
                    <small class="mr-2">{{ link.type || '關聯' }}</small>{{ link.targetRaw || link.targetKey || link.toLexemeId }}
                  </button>
                  <div v-else class="flex gap-2 items-center flex-wrap">
                    <span>{{ link.targetRaw || link.targetKey || '未解析' }}</span>
                    <button v-if="link.targetKey || link.targetRaw" class="link" @click="emit('copy', link.targetKey || link.targetRaw || '')">複製目標</button>
                    <button v-if="writeEnabled && access.comment" class="link" @click="askLink(link.targetRaw || link.targetKey || '未解析')">在本詞條提問</button>
                  </div>
                </template>
              </div>
            </div>
            <div v-if="detail.externalMaterials.length" class="sub-block">
              <div class="sub-title">域外材料（{{ detail.externalMaterials.length }}）</div>
              <div v-for="ext in external" :key="ext.languageCode" class="ext-row">
                <button v-if="ext.columnId" class="link ext-lang" @click="jumpColumn(ext.columnId)">{{ ext.languageLabel }}</button>
                <span v-else class="ext-lang">{{ ext.languageLabel }}</span>
                <span>{{ ext.items.map((item) => item.scriptForm || item.raw).filter(Boolean).join('；') }}</span>
              </div>
              <button v-if="detail.externalMaterials.length > 8" class="link" @click="allExternal = !allExternal">
                {{ allExternal ? '收起' : '顯示其餘 ' + (detail.externalMaterials.length - 8) + ' 組' }}
              </button>
            </div>
            <div v-for="group in readingGroups" :key="group.name" class="sub-block">
              <div class="sub-title">{{ group.name }}（{{ group.rows.length }}）</div>
              <table>
                <tbody>
                  <tr v-for="item in group.rows" :key="item.columnId" class="pron-row">
                    <th>
                      <button class="link" @click="jumpColumn(item.columnId)">
                        <span class="pron-swatch" :style="pronSwatchStyle(item.style)" />
                        {{ item.label }}
                      </button>
                    </th>
                    <td>{{ faanJyutCellDisplayText(item.cell, '') }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <button class="link block mt-3" @click="detailStack = [detail.header.id]">查看完整詳情</button>
          </template>
        </template>

        <template v-else-if="tab === 'phonetics'">
          <p v-if="!targetColumn" class="muted">選擇一列查看列說明</p>
          <template v-else>
            <div v-if="targetColumn.fullName && targetColumn.fullName !== targetColumn.label" class="detail-title">{{ targetColumn.fullName }}</div>
            <div class="meta mb-2">
              <span v-if="targetColumn.sourceColumnLetter">原表列 {{ targetColumn.sourceColumnLetter }}</span>
              <span v-if="targetColumn.fullNameNote" class="block">{{ targetColumn.fullNameNote }}</span>
            </div>
            <button v-if="!standalone && writeEnabled && (access.columns || (access.notation && targetColumn.canEdit && columnGuide === '音系'))" type="button" class="link"
              @click="emit('settings', targetColumn)">編輯{{ columnGuide }}</button>
            <pre v-if="targetColumn.sourceMeta?.note" class="phonetics-note">{{ targetColumn.sourceMeta.note }}</pre>
            <p v-else class="muted">暫無{{ columnGuide }}</p>
          </template>
        </template>

        <template v-else-if="tab === 'trash'">
          <article v-for="row in trash" :key="row.id" class="record">
            <div>
              <strong>{{ row.representativeChar?.display || row.sourceKey || row.id }}</strong>
              <FaanjyutCellText definition :text="row.definitionRaw || '—'" />
            </div>
            <div v-if="row.archive" class="meta">
              <span class="mr-2">{{ row.archive.reason }}</span>{{ row.archive.userDisplay || '未記錄操作人' }}
              <span v-if="row.archive.createdAt" class="ml-2">{{ formatFaanJyutDateTime(row.archive.createdAt) }}</span>
              <span v-if="!row.archive.canRestore" class="block">不可單獨恢復</span>
            </div>
            <button
              v-if="canRestoreRow && row.archive?.canRestore !== false"
              type="button"
              class="link"
              @click="emit('restoreRow', row.id)"
            >
              恢復詞條
            </button>
          </article>
          <button
            v-if="trash.length < trashIds.length"
            type="button"
            class="link mt-2"
            :disabled="loadingMoreTrash"
            @click="loadMoreTrash"
          >
            {{
              loadingMoreTrash
                ? '加載中…'
                : `加載更多（${trash.length} / ${trashIds.length}）`
            }}
          </button>
          <p v-if="!trash.length" class="muted">回收站沒有詞條</p>
        </template>
      </template>
      <div v-show="tab === 'comments' && !!target?.lexemeId">
        <DiscussionPanel ref="discussion" :target-label="targetLexemeLabel"
          :active="open && tab === 'comments' && !!target?.lexemeId"
          :target="target || { lexemeId: '' }" :columns="columns"
          :write-enabled="writeEnabled && access.comment && (!target?.columnId || !!targetColumn)" :moderate="writeEnabled && access.moderate"
          :standalone="standalone" :session-id="sessionId" :comment-event="commentEvent"
          @posted="(id, column, comment) => emit('posted', id, column, comment)"
          @changed="(id, column) => emit('changed', id, column)" @navigate="emit('navigate', $event)"
        />
      </div>
      <p v-if="tab === 'comments' && !target?.lexemeId" class="muted">選擇詞條或格查看批註</p>
      <HistoryPanel
        v-if="open && tab === 'history' && target?.lexemeId" ref="historyPanel" :can-split="access.split" @detail="id => detailStack = [id]"
        :target="target" :columns="columns" :write-enabled="writeEnabled"
        @navigate="emit('navigate', $event)" @restore="emit('restore', $event)" @undo-split="emit('undoSplit', $event)"
      />
      <p v-else-if="tab === 'history'" class="muted">選擇格查看歷史</p>
      <ActivityPanel
        v-if="open && tab === 'activity'" :column-id="target?.columnId" :columns="columns"
        @navigate="emit('navigate', $event)"
      />
    </div>
  </aside>
  <UModal :open="!!detailStack.length" title="詞條詳情" :ui="{ content: 'max-w-5xl', body: 'min-h-0' }"
    @update:open="value => { if (!value) detailStack = [] }">
    <template #body>
      <button v-if="detailStack.length > 1" class="mb-2 text-primary" @click="detailStack.pop()">← 返回上一詞條</button>
      <div v-if="detailStack.length" class="h-[72dvh]">
        <LazyFaanjyutLexemeDetail :key="detailStack.at(-1)" :id="detailStack.at(-1)!" embedded
          @follow="id => detailStack.push(id)" />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { WorkspaceColumn, WorkspaceRow } from '~/types/faanjyut-workspace'
import type { FaanJyutLexemeDetail } from '~/types/faanjyut'
import {
  extractFaanJyutError,
  faanJyutCellDisplayText,
  formatFaanJyutDateTime,
} from '~/utils/faanjyutFormat'
import { getColumnSwatchStyle } from '~/utils/faanjyutColor'
import ActivityPanel from './ActivityPanel.vue'
import HistoryPanel from './HistoryPanel.vue'
import DiscussionPanel from './DiscussionPanel.vue'

type PanelTab = 'activity' | 'history' | 'comments' | 'detail' | 'phonetics' | 'trash'
type Target = { lexemeId: string; columnId?: string | null }
const TRASH_PAGE_SIZE = 50

defineOptions({ inheritAttrs: false })
const props = defineProps<{
  standalone?: boolean
  open: boolean
  heading?: string
  tab: PanelTab
  target?: Target | null
  pinned?: boolean
  targetLexemeLabel?: string
  access: import('~shared/faanjyut-access').SheetAccess['items']
  columns: WorkspaceColumn[]
  writeEnabled?: boolean
  sessionId?: string
  commentEvent?: { seq: number; lexemeId: string; columnId?: string; commentId?: string } | null
  isDark?: boolean
}>()

const emit = defineEmits<{
  copy: [value: string]
  settings: [column: WorkspaceColumn]
  meanings: [id: string]
  pin: []
  askLink: []
  'update:open': [boolean]
  'update:tab': [PanelTab]
  navigate: [{ lexemeId: string; columnId: string }]
  posted: [lexemeId: string, columnId: string | undefined, commentId: string]
  changed: [lexemeId: string, columnId?: string]
  restore: [
    {
      target: { lexemeId: string; columnId: string }
      value: string
      expectedVersion: number
    },
  ]
  restoreRow: [string]
  undoSplit: [string]
}>()

const discussion = ref<InstanceType<typeof DiscussionPanel>>()
async function askLink(text: string) {
  emit('askLink')
  await nextTick()
  discussion.value?.ask(text)
}
const canRestoreRow = computed(
  () => props.writeEnabled && props.access.restore,
)
const visibleTabs: Array<{ id: PanelTab; label: string }> = [
  { id: 'detail', label: '詳情' },
  { id: 'comments', label: '批註' },
  { id: 'history', label: '歷史' },
  { id: 'activity', label: '修改' },
  { id: 'phonetics', label: '列說明' },
  { id: 'trash', label: '回收站' },
]

const targetColumn = computed(() =>
  props.columns.find((c) => c.id === (props.tab === 'phonetics' && props.heading || props.target?.columnId)),
)

const columnGuide = computed(() => ['domestic', 'external'].includes(targetColumn.value?.sourceRole || '') ? '音系' : '列說明')
const targetColSwatch = computed(() =>
  targetColumn.value
    ? getColumnSwatchStyle(targetColumn.value, !!props.isDark)
    : {},
)


const historyPanel = ref<InstanceType<typeof HistoryPanel>>()
const loading = ref(false)
const error = ref('')
const trash = ref<WorkspaceRow[]>([])
const trashIds = ref<string[]>([])
const loadingMoreTrash = ref(false)
const detail = ref<FaanJyutLexemeDetail | null>(null)
const detailStack = ref<string[]>([])
const allExternal = ref(false)
const backTarget = ref<{ label: string; lexemeId: string; columnId: string } | null>(null)
const canEditMeanings = computed(() => props.columns.some(c =>
  c.canEdit && (c.sourceColumnLetter === 'CZ' || c.sourceColumnLetter === 'DD'),
))
const external = computed(() => {
  const groups = detail.value?.externalMaterials || []
  const byLanguage = new Map(props.columns.filter((column) => column.sourceRole === 'external')
    .map((column) => [column.languageCode, column.id]))
  return (allExternal.value ? groups : groups.slice(0, 8))
    .map((group) => ({ ...group, columnId: byLanguage.get(group.languageCode) }))
})
const readingGroups = computed(() => {
  const filled = detail.value?.pronunciations.filter(item => item.cell.state !== 'null') ?? []
  return [
    { name: '域內讀音', rows: filled.filter(item => item.sourceRole === 'domestic') },
    { name: '域外讀音', rows: filled.filter(item => item.sourceRole === 'external') },
  ].filter(group => group.rows.length)
})
function jumpColumn(columnId: string) {
  if (detail.value) emit('navigate', { lexemeId: detail.value.header.id, columnId })
}
function follow(lexemeId: string) {
  const columnId = props.target?.columnId || props.columns[0]?.id
  if (!columnId || !detail.value) return
  const { header } = detail.value
  backTarget.value = { label: header.representativeChar?.display || header.sourceKey || header.id, lexemeId: header.id, columnId }
  emit('navigate', { lexemeId, columnId })
}
function goBack() {
  if (!backTarget.value) return
  const { lexemeId, columnId } = backTarget.value
  backTarget.value = null
  emit('navigate', { lexemeId, columnId })
}

function moveTab(event: KeyboardEvent) {
  const list = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('[role=tab]'))
  const i = list.indexOf(event.target as HTMLButtonElement)
  const n = list.length
  const index = { ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n, Home: 0, End: n - 1 }[event.key]
  if (index === undefined) return
  event.preventDefault()
  list[index]?.click()
  list[index]?.focus()
}

function pronSwatchStyle(style: Record<string, unknown> | null) {
  if (!style) return {}
  return getColumnSwatchStyle(
    { id: '', label: '', sourceRole: 'domestic', canEdit: false, style: style as any },
    !!props.isDark,
  )
}

let request = 0
async function load() {
  const current = ++request
  error.value = ''
  loading.value = false
  if (!props.open) return
  if (props.tab === 'history') return historyPanel.value?.reload()
  if (props.tab !== 'detail' && props.tab !== 'trash') return
  loading.value = true
  try {
    if (props.tab === 'detail') {
      allExternal.value = false
      detail.value = null
      if (!props.target?.lexemeId) return
      const response = await $fetch<{ data: FaanJyutLexemeDetail }>(
        `/api/faanjyut/lexemes/${encodeURIComponent(props.target.lexemeId)}`,
      )
      if (current === request) detail.value = response.data
    } else {
      trash.value = []
      trashIds.value = []
      loadingMoreTrash.value = false
      const response = await $fetch<{ data: { orderedIds: string[] } }>(
        '/api/faanjyut/workspace', { query: { trash: true, view: 'rows' } },
      )
      if (current !== request) return
      trashIds.value = response.data.orderedIds
      await loadMoreTrash()
    }
  } catch (cause) {
    if (current === request) error.value = extractFaanJyutError(cause, '加載失敗')
  } finally {
    if (current === request) loading.value = false
  }
}
watch(() => {
  if (!props.open) return ''
  return props.tab === 'detail' ? 'detail:' + props.target?.lexemeId : props.tab
}, () => void load(), { immediate: true })

async function loadMoreTrash() {
  if (loadingMoreTrash.value || trash.value.length >= trashIds.value.length) return
  const current = request
  const nextIds = trashIds.value.slice(
    trash.value.length,
    trash.value.length + TRASH_PAGE_SIZE,
  )
  if (!nextIds.length) return
  loadingMoreTrash.value = true
  try {
    const batch = await $fetch<{ data: { rows: WorkspaceRow[] } }>(
      '/api/faanjyut/window',
      {
        method: 'POST',
        body: { ids: nextIds, columnIds: [], trash: true },
      },
    )
    if (current === request) {
      trash.value = [...trash.value, ...batch.data.rows]
    }
  } catch (e: unknown) {
    if (current === request) error.value = extractFaanJyutError(e, '加載失敗')
  } finally {
    if (current === request) loadingMoreTrash.value = false
  }
}

defineExpose({ reload: load, showComment: (id: string) => discussion.value?.showComment(id) })
</script>

<style scoped>
.panel :deep(.focused), .panel :deep(button:focus-visible) { outline: 2px solid var(--jc-accent); outline-offset: -2px; }
.panel {
  width: 360px;
  max-width: 100vw;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--fj-surface);
  color: var(--fj-ink);
  border-left: 1px solid var(--fj-border);
  font-size: 13px;
  flex-shrink: 0;
}
.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid var(--fj-border);
  padding: 0 6px;
  height: 34px;
  flex-shrink: 0;
}
.panel-tabs {
  display: flex;
  align-items: stretch;
  height: 100%;
  overflow-x: auto;
}
.panel-tab {
  padding: 0 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--fj-muted);
  border-bottom: 2px solid transparent;
  cursor: pointer;
  white-space: nowrap;
}
.panel-tab.active {
  color: var(--jc-accent);
  border-bottom-color: var(--jc-accent);
}
.close {
  font-size: 18px;
  padding: 0 6px;
  cursor: pointer;
}
.context-strip {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-bottom: 1px solid var(--fj-hairline);
  background: var(--fj-surface-soft);
  flex-shrink: 0;
}
.ctx-lexeme {
  font-weight: 700;
  font-size: 14px;
}
.ctx-col {
  padding: 1px 6px;
  font-size: 11px;
  font-weight: 600;
  border: 1px solid rgba(15, 23, 42, 0.22);
}
.panel-body {
  overflow-wrap: anywhere;
  overscroll-behavior: contain;
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 10px;
}
.panel :deep(.filter-strip) {
  flex-wrap: wrap;
  align-items: center;
  display: flex;
  gap: 4px;
  margin-bottom: 8px;
}
.panel :deep(.mini-pill) {
  color: var(--fj-ink);
  background: var(--fj-surface);
  border: 1px solid var(--fj-border);
  padding: 2px 7px;
  font-size: 11px;
  cursor: pointer;
}
.panel :deep(.mini-pill[aria-pressed=true]) {
  background: var(--jc-accent-surface);
  border-color: var(--jc-accent-surface);
  color: white;
}
.detail-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  flex-wrap: wrap;
}
.detail-title {
  font-size: 20px;
  font-weight: 700;
}
.grammar {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  margin: 6px 0;
}
.sub-block {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--fj-hairline);
}
.sub-title {
  font-size: 11px;
  font-weight: 700;
  color: var(--fj-muted);
  margin-bottom: 6px;
}
.link-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.link-chip {
  border: 1px solid var(--fj-border);
  padding: 2px 6px;
  font-size: 11px;
  cursor: pointer;
}
.link-chip:hover:not(:disabled) {
  border-color: var(--jc-accent);
  color: var(--jc-accent);
}
.ext-row {
  display: flex;
  gap: 8px;
  padding: 3px 0;
  font-size: 12px;
  border-bottom: 1px solid var(--fj-hairline);
}
.ext-lang {
  font-weight: 600;
  min-width: 64px;
  color: var(--fj-muted);
}
.pron-row:hover {
  background: var(--jc-accent-soft);
}
.pron-swatch {
  display: inline-block;
  width: 8px;
  height: 11px;
  margin-right: 5px;
  vertical-align: -1px;
  border: 1px solid rgba(15, 23, 42, 0.25);
}
.phonetics-note {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
  line-height: 1.55;
}
.panel :deep(.link) {
  color: var(--jc-accent);
  cursor: pointer;
}
.panel :deep(.link + .link) {
  margin-left: 0.6rem;
}
.panel :deep(.muted),
.panel :deep(.meta) {
  color: var(--fj-muted);
  font-size: 11px;
}
.panel :deep(.error) {
  color: var(--fj-danger);
}
.panel :deep(.record) {
  padding: 8px 0;
  border-bottom: 1px solid var(--fj-hairline);
  overflow-wrap: anywhere;
}
table {
  width: 100%;
  border-collapse: collapse;
}
th,
td {
  text-align: left;
  border-bottom: 1px solid var(--fj-hairline);
  padding: 4px;
  font-size: 12px;
}
th {
  width: 44%;
  font-weight: 600;
}
@media (max-width: 1023px) {
  .panel {
    position: fixed;
    top: 65px;
    right: 0;
    bottom: 0;
    z-index: 45;
    width: min(360px, 100vw);
    height: auto;
    box-shadow: var(--fj-editor-shadow);
  }
}
@media (max-width: 639px) {
  .panel {
    top: 57px;
  }
}
@container fj-work (max-width: 940px) {
  .panel:not(.standalone) {
    position: absolute;
    inset: 0 0 0 auto;
    z-index: 45;
    width: min(360px, 100%);
    box-shadow: var(--fj-editor-shadow);
  }
}
.panel.standalone {
  position: static;
  width: 100%;
  height: auto;
  box-shadow: none;
  border: 0;
}
.panel.standalone .panel-header { justify-content: flex-end }
.panel :deep(.link:disabled) { opacity: .55; cursor: default }

</style>
