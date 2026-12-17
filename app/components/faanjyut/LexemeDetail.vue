<script setup lang="ts">
import { normalizeDefinition, parseFaanjyutSenses } from '~shared/faanjyut-senses'
import type { WorkspaceColumn } from '~/types/faanjyut-workspace'
import {
  faanJyutActionLabel,
  faanJyutCellDisplayText,
  faanJyutDisplayValue,
  faanJyutFieldLabel,
  faanJyutHistoryActorLabel,
  faanJyutTargetTypeLabel,
  formatFaanJyutDateTime,
  resolveFaanJyutFieldPath,
} from '~/utils/faanjyutFormat'
import {
  FAANJYUT_MATRIX_RETURN_STATE_KEY,
  getFaanjyutMatrixReturnPath,
} from '~/utils/faanjyutMatrixNavigation'

const props = defineProps<{ id: string; embedded?: boolean }>()
const emit = defineEmits<{ follow: [id: string] }>()

const TABS = [
  { id: 'pronunciations', label: '域內外讀音' },
  { id: 'external', label: '域外材料' },
  { id: 'links', label: '關係' },
  { id: 'comments', label: '批註' },
  { id: 'history', label: '歷史' },
] as const
type DetailTab = (typeof TABS)[number]['id']
const VALID_TABS = new Set<string>(TABS.map((t) => t.id))

function resolveTab(raw: unknown): DetailTab {
  return typeof raw === 'string' && VALID_TABS.has(raw)
    ? (raw as DetailTab)
    : 'pronunciations'
}

const route = useRoute()
const router = useRouter()
const { isAdmin } = useAuth()
const { data, loading, errorMessage, writeEnabled, access, fetchLexeme } =
  useFaanjyutLexemeDetail()
const matrixReturnPath = ref('/faanjyut')
const lexemeId = computed(() => props.id)
const header = computed(() => data.value?.header)
const repCharDisplay = computed(
  () =>
    header.value?.representativeChar?.display ??
    header.value?.representativeChar?.raw ??
    '—',
)
const compositePronunciation = computed(
  () => header.value?.compositePronunciation,
)
const publication = computed(() =>
  header.value?.publicationStatus === 'published'
    ? '已發佈'
    : header.value?.publicationStatus === 'draft'
      ? '草稿'
      : header.value?.publicationStatus || '—',
)

watch(lexemeId, (id) => {
  void fetchLexeme(id)
})

onMounted(() => {
  matrixReturnPath.value =
    getFaanjyutMatrixReturnPath(window.history.state) ?? '/faanjyut'
  void fetchLexeme(lexemeId.value)
})

function returnToMatrix() {
  const state = window.history.state as Record<string, unknown> | null
  if (
    getFaanjyutMatrixReturnPath({ back: state?.back }) ===
    matrixReturnPath.value
  ) {
    router.back()
  } else {
    void navigateTo(matrixReturnPath.value)
  }
}

function follow(id: string) {
  if (props.embedded) return emit('follow', id)
  void router.push({
    path: `/faanjyut/lexemes/${id}`,
    state: { [FAANJYUT_MATRIX_RETURN_STATE_KEY]: matrixReturnPath.value },
  })
}

if (!props.embedded) useHead(() => ({ title: `泛粵字表「${repCharDisplay.value}」詞條詳情` }))

const tab = ref<DetailTab>(resolveTab(props.embedded ? null : route.query.tab))
watch(
  () => props.embedded ? null : route.query.tab,
  (next) => {
    tab.value = resolveTab(next)
  },
)

const commentColumnId = computed(() =>
  !props.embedded && typeof route.query.column === 'string' && route.query.column.trim()
    ? route.query.column.trim()
    : null,
)
const commentsOpen = ref(true)
const senses = computed(() =>
  parseFaanjyutSenses(header.value?.definitionRaw ?? ''),
)

const mappedColumns = computed<WorkspaceColumn[]>(() =>
  (data.value?.pronunciations ?? []).map((p) => ({
    id: p.columnId,
    label: p.label,
    shortLabel: p.shortLabel ?? undefined,
    sourceRole: p.sourceRole ?? 'domestic',
    dialectId: p.dialectId ?? undefined,
    languageCode: p.languageCode ?? undefined,
    canEdit: false,
  })),
)

const activeCommentColumnLabel = computed(() => {
  if (!commentColumnId.value) return null
  return (
    data.value?.pronunciations.find((p) => p.columnId === commentColumnId.value)
      ?.label ?? commentColumnId.value
  )
})

/** 格級／域外用戶批註：未指定列時補充顯示非 lexeme 級的平台用戶批註；指定列時保留詞條/其他用戶批註 */
const extraUserComments = computed(() =>
  (data.value?.comments ?? []).filter((comment) => {
    if (comment.source !== 'user_comment') return false
    return commentColumnId.value
      ? comment.targetType !== 'cell'
      : comment.targetType !== 'lexeme'
  }),
)

const originalComments = computed(() =>
  (data.value?.comments ?? []).filter(
    (comment) => comment.source !== 'user_comment',
  ),
)

const shownPronunciations = computed(() =>
  (data.value?.pronunciations ?? []).filter(
    (p) => p.cell.state !== 'null',
  ),
)

function clearCommentColumn() {
  void router.replace({
    query: { ...route.query, tab: 'comments', column: undefined },
  })
}

function onTabKeydown(event: KeyboardEvent, index: number) {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
  event.preventDefault()
  const delta = event.key === 'ArrowRight' ? 1 : -1
  const next = TABS[(index + delta + TABS.length) % TABS.length]!
  tab.value = next.id
  const buttons = (event.currentTarget as HTMLElement)
    ?.closest('[role="tablist"]')
    ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
  buttons?.[TABS.indexOf(next)]?.focus()
}
</script>

<template>
  <div class="detail-page">
    <header class="headline">
      <button v-if="!embedded" type="button" class="back" @click="returnToMatrix">← 返回字表</button>
      <template v-if="data && header">
        <span class="headword jc-headword-rare-font">{{ repCharDisplay }}</span>
        <span class="key">{{ header.sourceKey }}</span>
        <span class="key">{{ publication }}</span>
      </template>
    </header>
    <p v-if="loading">加載中…</p>
    <div v-else-if="errorMessage" class="error">
      {{ errorMessage }}
      <button type="button" class="link" @click="fetchLexeme(lexemeId)">重試</button>
    </div>
    <template v-else-if="data && header">
      <div
        v-if="header.mergedInto || header.splitRevertedInto"
        class="row-notice"
      >
        {{ header.mergedInto ? '此詞條已合併。' : '此拆分已恢復。' }}
        <button class="link" @click="follow(header.mergedInto || header.splitRevertedInto || '')">查看目標詞條</button>
      </div>
      <section class="summary">
        <div class="summary-fields">
          <div>
            <span class="label">綜合音</span>{{
              compositePronunciation?.display ||
              compositePronunciation?.raw ||
              '—'
            }}
          </div>
          <div>
            <span class="label">候選字</span>{{ header.commonCharCandidates || '—' }}
          </div>
          <div class="trace-line">
            <span class="label">來源追溯</span>
            <span class="trace-meta">
              {{ data.importTrace.sourceWorkbook || '平台新增' }}
              <template v-if="data.importTrace.sourceSheet">
                <span class="ml-2">{{ data.importTrace.sourceSheet }}</span>
                <template v-if="data.importTrace.sourceRow">第 {{ data.importTrace.sourceRow }} 行</template>
              </template>
              <template v-if="data.importTrace.importBatchId">

                <NuxtLink
                  v-if="isAdmin && !embedded"
                  :to="`/faanjyut/import-batches/${encodeURIComponent(data.importTrace.importBatchId)}`"
                  class="link"
                >{{ data.importTrace.importBatchId }}</NuxtLink>
                <span v-else>{{ data.importTrace.importBatchId }}</span>
              </template>
            </span>
          </div>
        </div>
        <div class="definition">
          <div class="definition-heading"><span class="label">釋義</span></div>
          <div v-if="senses.senses.length > 1" class="definition-text">
            <div v-for="sense in senses.senses" :key="sense.index">
              <span class="label">{{ sense.index }}.</span>{{ sense.text }}
            </div>
          </div>
          <div v-else class="definition-text">
            {{ senses.senses[0]?.text || normalizeDefinition(header.definitionRaw || '') || '—' }}
          </div>
          <div v-if="senses.warnings.length" class="error">
            {{ senses.warnings.join('；') }}
          </div>
        </div>
      </section>
      <nav class="tabs" role="tablist" aria-label="詞條資料">
        <button
          v-for="(item, index) in TABS"
          :id="`tab-${item.id}`"
          :key="item.id"
          type="button"
          role="tab"
          :aria-selected="tab === item.id"
          :aria-controls="`panel-${item.id}`"
          :tabindex="tab === item.id ? 0 : -1"
          :class="{ active: tab === item.id }"
          @click="tab = item.id"
          @keydown="onTabKeydown($event, index)"
        >
          {{ item.label }}
        </button>
      </nav>
      <section
        v-if="tab === 'pronunciations'"
        id="panel-pronunciations"
        role="tabpanel"
        aria-labelledby="tab-pronunciations"
        class="tab-content"
      >
        <dl class="pronunciation-grid">
          <div v-for="p in shownPronunciations" :key="p.columnId" class="pronunciation-item">
            <dt>{{ p.label }} <small v-if="p.sourceRole === 'external'">域外</small></dt>
            <dd class="value">{{ faanJyutCellDisplayText(p.cell) }}</dd>
          </div>
        </dl>
        <p v-if="!shownPronunciations.length" class="empty">沒有方音記錄</p>
      </section>
      <section
        v-else-if="tab === 'external'"
        id="panel-external"
        role="tabpanel"
        aria-labelledby="tab-external"
        class="tab-content"
      >
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>語言</th>
                <th>材料</th>
                <th>釋義及來源</th>
              </tr>
            </thead>
            <tbody>
              <template
                v-for="group in data.externalMaterials"
                :key="group.languageCode"
              >
                <tr v-for="item in group.items" :key="item.id">
                  <td>{{ group.languageLabel }}</td>
                  <td>
                    {{
                      [item.scriptForm, item.phonetic, item.raw]
                        .filter(
                          (value, index, all) =>
                            value && all.indexOf(value) === index,
                        )
                        .join('、') || '—'
                    }}
                  </td>
                  <td>
                    {{
                      [item.gloss, item.sourceType, item.sourceDetail, item.note]
                        .filter(Boolean)
                        .join('、') || '—'
                    }}
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
        <p v-if="!data.externalMaterials.length" class="empty">沒有域外材料</p>
      </section>
      <section
        v-else-if="tab === 'links'"
        id="panel-links"
        role="tabpanel"
        aria-labelledby="tab-links"
        class="tab-content"
      >
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>類型</th>
                <th>目標</th>
                <th>原文</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="link in data.links" :key="link.id">
                <td>{{ link.type || '—' }}</td>
                <td>
                  <button
                    v-if="link.targetLexeme"
                    @click="follow(link.targetLexeme.id)"
                    class="link"
                  >{{
                    link.targetLexeme.representativeChar?.display ||
                    link.targetLexeme.sourceKey
                  }}</button>
                  <span v-else>{{
                    link.targetKey || link.targetRaw || '—'
                  }}</span>
                </td>
                <td>{{ link.rawValue || link.rawSource || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="!data.links.length" class="empty">沒有關係記錄</p>
      </section>
      <section
        v-else-if="tab === 'comments'"
        id="panel-comments"
        role="tabpanel"
        aria-labelledby="tab-comments"
        class="tab-content"
      >
        <div v-if="commentColumnId" class="column-scope-bar">
          <span>正在查看格批註：{{ activeCommentColumnLabel }}</span>
          <button type="button" class="link" @click="clearCommentColumn">
            切換至詞條批註
          </button>
        </div>
        <FaanjyutWorkspacePanels v-if="access" standalone :access="access"
          :open="commentsOpen"
          tab="comments"
          :target="{ lexemeId, columnId: commentColumnId }"
          :columns="mappedColumns"
          :write-enabled="writeEnabled"
          @update:open="commentsOpen = $event"
          @changed="fetchLexeme(lexemeId)"
        />
        <button
          v-if="!commentsOpen"
          type="button"
          class="link"
          @click="commentsOpen = true"
        >
          打開批註
        </button>

        <template v-if="extraUserComments.length">
          <h2 class="section-subtitle">
            {{ commentColumnId ? '其他用戶批註' : '格級與域外用戶批註' }}
          </h2>
          <article
            v-for="comment in extraUserComments"
            :key="comment.id"
            class="record"
          >
            <div class="record-meta">
              <span>{{ comment.author || '協作者' }}</span>
              <span class="ml-2">{{ faanJyutTargetTypeLabel(comment.targetType) }}</span>
              <span v-if="comment.sourceColumn" class="ml-2">{{ comment.sourceColumn }}</span>
              <span v-if="comment.sourceCell">（{{ comment.sourceCell }}）</span>
              <span v-if="comment.cellValue !== null" class="ml-2">值：{{ comment.cellValue }}</span>
              <span v-if="comment.originalTimestamp">
                <time class="ml-2">{{ formatFaanJyutDateTime(comment.originalTimestamp) }}</time>
              </span>
            </div>
            <div>{{ comment.content }}</div>
          </article>
        </template>

        <template v-if="originalComments.length">
          <h2 class="section-subtitle">原表批註</h2>
          <article
            v-for="comment in originalComments"
            :key="comment.id"
            class="record"
          >
            <div class="record-meta">
              {{ comment.author || '原表用戶' }}
              {{ formatFaanJyutDateTime(comment.originalTimestamp) }}
              <span v-if="comment.sourceColumn" class="ml-2">{{ comment.sourceColumn }}</span>
              <span v-if="comment.sourceCell">（{{ comment.sourceCell }}）</span>
              <span v-if="comment.cellValue !== null" class="ml-2">值：{{ comment.cellValue }}</span>
              <span v-if="comment.threadedPlaceholder" class="badge">串接占位</span>
            </div>
            <div>{{ comment.content }}</div>
          </article>
        </template>
      </section>
      <section
        v-else
        id="panel-history"
        role="tabpanel"
        aria-labelledby="tab-history"
        class="tab-content"
      >
        <article v-for="item in data.editHistory" :key="item.id" class="record">
          <div class="record-meta">
            {{ faanJyutHistoryActorLabel(item.userId) }}
            {{ formatFaanJyutDateTime(item.createdAt) }}
            {{ faanJyutActionLabel(item.action) }}
            <span v-if="item.isReverted" class="badge">已恢復</span>
          </div>
          <div v-if="item.comment" class="record-meta">備註：{{ item.comment }}</div>
          <div v-for="field in item.changedFields" :key="field">
            <span class="field-tag">{{ faanJyutFieldLabel(field) }}：</span>
            {{
              faanJyutDisplayValue(
                resolveFaanJyutFieldPath(item.beforeSnapshot, field),
              )
            }}
            →
            {{
              faanJyutDisplayValue(
                resolveFaanJyutFieldPath(item.afterSnapshot, field),
              )
            }}
          </div>
        </article>
        <p v-if="!data.editHistory.length" class="empty">沒有編輯歷史</p>
      </section>
    </template>
  </div>
</template>
<style scoped>
.detail-page {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  font-size: 14px;
  color: var(--ui-text);
}
.back,
.link {
  color: var(--jc-accent);
  cursor: pointer;
}
.back {
  white-space: nowrap;
}
.link {
  margin-left: 0.4rem;
}
.back:focus-visible,
.link:focus-visible,
.tabs button:focus-visible {
  outline: 2px solid var(--jc-accent);
  outline-offset: 2px;
}
.headline {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-height: 38px;
  flex-shrink: 0;
  border-bottom: 1px solid var(--ui-border);
}
.headword {
  font-size: 1.5rem;
  font-weight: 700;
}
.key,
.label,
.record-meta,
.trace-meta {
  color: var(--ui-text-muted);
}
.summary {
  display: grid;
  grid-template-columns: minmax(220px, 1.2fr) minmax(0, 3.8fr);
  gap: 0.75rem;
  padding: 0.4rem 0;
  flex-shrink: 0;
}
.summary-fields {
  display: grid;
  align-content: start;
  gap: 0.25rem;
}
.trace-line {
  font-size: 0.85rem;
  overflow-wrap: anywhere;
}
.label {
  display: inline-block;
  min-width: 4.5rem;
}
.definition-heading {
  display: flex;
  align-items: center;
}
.definition-text {
  white-space: pre-wrap;
  line-height: 1.4;
  max-height: 7rem;
  overflow-y: auto;
}
.tabs {
  display: flex;
  gap: 1rem;
  overflow-x: auto;
  border-bottom: 1px solid var(--ui-border);
  flex-shrink: 0;
}
.tabs button {
  padding: 0.35rem 0.1rem;
  white-space: nowrap;
  cursor: pointer;
}
.tabs .active {
  color: var(--jc-accent);
  border-bottom: 2px solid var(--jc-accent);
  font-weight: 600;
}
.tab-content {
  flex: 1;
  min-height: 0;
  overflow: auto;
}
.table-wrap {
  width: 100%;
  overflow-x: auto;
}
.pronunciation-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  column-gap: 1rem;
}
.pronunciation-item {
  display: grid;
  grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
  gap: 0.4rem;
  align-items: center;
  min-height: 28px;
  border-bottom: 1px solid var(--ui-border);
}
.pronunciation-item dt,
.pronunciation-item dd {
  min-width: 0;
  overflow-wrap: anywhere;
}
.pronunciation-item dt {
  color: var(--ui-text-muted);
}
.tab-content :deep(.panel) {
  position: static;
  width: 100%;
  max-width: none;
  height: auto;
  overflow: visible;
  border-left: 0;
  box-shadow: none;
  padding: 0.5rem 0;
}
.column-scope-bar {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.4rem 0;
  font-size: 0.85rem;
  color: var(--ui-text-muted);
}
.section-subtitle {
  margin-top: 1rem;
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--ui-text-muted);
}
.badge {
  display: inline-block;
  margin-left: 0.4rem;
  padding: 0 0.35rem;
  border: 1px solid var(--ui-border);
  font-size: 0.75rem;
}
.field-tag {
  color: var(--ui-text-muted);
}
table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
}
th,
td {
  padding: 0.45rem 0.6rem;
  border-bottom: 1px solid var(--ui-border);
  vertical-align: top;
}
th {
  color: var(--ui-text-muted);
}
.value {
  white-space: pre-wrap;
}
.record {
  padding: 0.65rem 0;
  border-bottom: 1px solid var(--ui-border);
  white-space: pre-wrap;
}
.record-meta {
  margin-bottom: 0.25rem;
  font-size: 0.85rem;
}
.empty {
  color: var(--ui-text-muted);
  padding: 1rem 0;
}
.error {
  color: #dc2626;
}
:global(.dark) .error {
  color: #f87171;
}
.row-notice {
  padding: 0.6rem;
  border: 1px solid #d97706;
  background: var(--ui-bg-elevated);
}
:global(.dark) .row-notice {
  border-color: #fbbf24;
}
@media (max-width: 640px) {
  .summary {
    grid-template-columns: 1fr;
  }
  .summary-fields {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
  }
  .pronunciation-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (min-width: 641px) and (max-width: 849px) {
  .pronunciation-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (min-width: 850px) and (max-width: 1099px) {
  .pronunciation-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@media (min-width: 1600px) {
  .pronunciation-grid {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}
</style>
