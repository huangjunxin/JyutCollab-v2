<script setup lang="ts">
import { parseFaanjyutSenses } from '~shared/faanjyut-senses'
import {
  faanJyutActionLabel,
  faanJyutDisplayValue,
  formatFaanJyutDateTime,
  resolveFaanJyutFieldPath,
} from '~/utils/faanjyutFormat'
import {
  FAANJYUT_MATRIX_RETURN_STATE_KEY,
  getFaanjyutMatrixReturnPath,
} from '~/utils/faanjyutMatrixNavigation'

definePageMeta({ layout: 'default', middleware: ['auth'] })
const route = useRoute()
const router = useRouter()
const { data, loading, errorMessage, fetchLexeme } = useFaanjyutLexemeDetail()
const matrixReturnPath = ref('/faanjyut')
const lexemeId = computed(() => String(route.params.id ?? ''))
const header = computed(() => data.value?.header)
const repCharDisplay = computed(
  () =>
    header.value?.representativeChar?.display ??
    header.value?.representativeChar?.raw ??
    '·',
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
watch(lexemeId, (id) => fetchLexeme(id))
onMounted(() => {
  matrixReturnPath.value =
    getFaanjyutMatrixReturnPath(window.history.state) ?? '/faanjyut'
  fetchLexeme(lexemeId.value)
})
function returnToMatrix() {
  const state = window.history.state as Record<string, unknown> | null
  if (
    getFaanjyutMatrixReturnPath({ back: state?.back }) ===
    matrixReturnPath.value
  )
    router.back()
  else void navigateTo(matrixReturnPath.value)
}
function lexemeDetailTarget(id: string) {
  return {
    path: `/faanjyut/lexemes/${id}`,
    state: { [FAANJYUT_MATRIX_RETURN_STATE_KEY]: matrixReturnPath.value },
  }
}
useHead(() => ({ title: `${repCharDisplay.value} · 詞條詳情 · 泛粵字表` }))
const tab = ref<
  'pronunciations' | 'external' | 'links' | 'comments' | 'history'
>(route.query.tab === 'comments' ? 'comments' : 'pronunciations')
const commentColumnId = computed(() =>
  typeof route.query.column === 'string' ? route.query.column : null,
)
const commentsOpen = ref(true)
const showEmpty = ref(false)
const senses = computed(() =>
  parseFaanjyutSenses(header.value?.definitionRaw ?? ''),
)
const originalComments = computed(() =>
  (data.value?.comments ?? []).filter(
    (comment) => comment.source !== 'user_comment',
  ),
)
const shownPronunciations = computed(() =>
  (data.value?.pronunciations ?? []).filter(
    (p) => showEmpty.value || p.cell.state !== 'null',
  ),
)
function cellValue(cell: { state: string; raw?: string | null }) {
  if (cell.state === 'absent') return '_'
  if (cell.state === 'cleared') return '∅'
  return cell.raw || '—'
}
</script>

<template>
  <div class="detail-page">
    <header class="headline">
      <button type="button" class="back" @click="returnToMatrix">← 返回矩陣</button>
      <template v-if="data && header">
        <span class="headword jc-headword-rare-font">{{ repCharDisplay }}</span>
        <span class="key">{{ header.sourceKey }}</span>
        <span class="key">{{ publication }}</span>
      </template>
    </header>
    <p v-if="loading">載入中…</p>
    <div v-else-if="errorMessage" class="error">
      {{ errorMessage }}
      <button class="link" @click="fetchLexeme(lexemeId)">重試</button>
    </div>
    <template v-else-if="data && header">
      <div
        v-if="header.mergedInto || header.splitRevertedInto"
        class="row-notice"
      >
        {{ header.mergedInto ? '此詞條已合併。' : '此拆分已還原。' }}
        <NuxtLink
          :to="
            lexemeDetailTarget(
              header.mergedInto || header.splitRevertedInto || '',
            )
          "
          class="link"
          >查看目標詞條</NuxtLink
        >
      </div>
      <section class="summary">
        <div class="summary-fields">
          <div>
            <span class="label">綜合音</span
            >{{
              compositePronunciation?.display ||
              compositePronunciation?.raw ||
              '—'
            }}
          </div>
          <div>
            <span class="label">候選字</span
            >{{ header.commonCharCandidates || '—' }}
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
            {{ senses.senses[0]?.text || header.definitionRaw || '—' }}
          </div>
          <div v-if="senses.warnings.length" class="error">
            {{ senses.warnings.join('；') }}
          </div>
        </div>
      </section>
      <nav class="tabs" aria-label="詞條資料">
        <button
          v-for="item in [
            { id: 'pronunciations', label: '方音' },
            { id: 'external', label: '域外材料' },
            { id: 'links', label: '關係' },
            { id: 'comments', label: '批註' },
            { id: 'history', label: '歷史' },
          ]"
          :key="item.id"
          :class="{ active: tab === item.id }"
          @click="tab = item.id as typeof tab"
        >
          {{ item.label }}
        </button>
      </nav>
      <section v-if="tab === 'pronunciations'" class="tab-content">
        <label class="show-empty"
          ><input v-model="showEmpty" type="checkbox" /> 顯示空白列</label
        >
        <dl class="pronunciation-grid">
          <div v-for="p in shownPronunciations" :key="p.columnId" class="pronunciation-item">
            <dt>{{ p.label }}</dt>
            <dd class="value">{{ cellValue(p.cell) }}</dd>
          </div>
        </dl>
        <p v-if="!shownPronunciations.length" class="empty">沒有方音記錄</p>
      </section>
      <section v-else-if="tab === 'external'" class="tab-content">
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
              ><tr v-for="item in group.items" :key="item.id">
                <td>{{ group.languageLabel }}</td>
                <td>
                  {{
                    [item.scriptForm, item.phonetic, item.raw]
                      .filter(
                        (value, index, all) =>
                          value && all.indexOf(value) === index,
                      )
                      .join(' · ') || '—'
                  }}
                </td>
                <td>
                  {{
                    [item.gloss, item.sourceType, item.sourceDetail, item.note]
                      .filter(Boolean)
                      .join(' · ') || '—'
                  }}
                </td>
              </tr></template
            >
          </tbody>
        </table>
        <p v-if="!data.externalMaterials.length" class="empty">沒有域外材料</p>
      </section>
      <section v-else-if="tab === 'links'" class="tab-content">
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
                <NuxtLink
                  v-if="link.targetLexeme"
                  :to="lexemeDetailTarget(link.targetLexeme.id)"
                  class="link"
                  >{{
                    link.targetLexeme.representativeChar?.display ||
                    link.targetLexeme.sourceKey
                  }}</NuxtLink
                ><span v-else>{{
                  link.targetKey || link.targetRaw || '—'
                }}</span>
              </td>
              <td>{{ link.rawValue || link.rawSource || '—' }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="!data.links.length" class="empty">沒有關係記錄</p>
      </section>
      <section v-else-if="tab === 'comments'" class="tab-content">
        <FaanjyutWorkspacePanels
          :open="commentsOpen"
          tab="comments"
          :target="{ lexemeId, columnId: commentColumnId }"
          :columns="[]"
          @update:open="commentsOpen = $event"
        /><button
          v-if="!commentsOpen"
          class="link"
          @click="commentsOpen = true"
        >
          開啟批註
        </button>
        <h2 v-if="originalComments.length" class="record-meta">原表批註</h2>
        <article
          v-for="comment in originalComments"
          :key="comment.id"
          class="record"
        >
          <div class="record-meta">
            {{ comment.author || '原表用戶' }} ·
            {{ formatFaanJyutDateTime(comment.originalTimestamp) }}
            <span v-if="comment.sourceCell">· {{ comment.sourceCell }}</span>
          </div>
          <div>{{ comment.content }}</div>
        </article>
      </section>
      <section v-else class="tab-content">
        <article v-for="item in data.editHistory" :key="item.id" class="record">
          <div class="record-meta">
            {{ item.userId }} · {{ formatFaanJyutDateTime(item.createdAt) }} ·
            {{ faanJyutActionLabel(item.action) }}
          </div>
          <div v-for="field in item.changedFields" :key="field">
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
.record-meta {
  color: var(--ui-text-muted);
}
.summary {
  display: grid;
  grid-template-columns: minmax(200px, 1fr) minmax(0, 4fr);
  gap: 0.75rem;
  padding: 0.4rem 0;
  flex-shrink: 0;
}
.summary-fields {
  display: grid;
  align-content: start;
  gap: 0.2rem;
}
.label {
  display: inline-block;
  min-width: 4rem;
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
.field {
  border: 1px solid var(--ui-border);
  background: transparent;
  padding: 0.3rem;
  max-width: 100%;
}
textarea.field {
  width: 100%;
}
.tabs {
  display: flex;
  gap: 1rem;
  overflow: auto;
  border-bottom: 1px solid var(--ui-border);
  flex-shrink: 0;
}
.tabs button {
  padding: 0.35rem 0.1rem;
  white-space: nowrap;
}
.tabs .active {
  color: var(--jc-accent);
  border-bottom: 2px solid var(--jc-accent);
  font-weight: 600;
}
.show-empty {
  display: block;
  padding: 0.3rem 0;
}
.tab-content {
  flex: 1;
  min-height: 0;
  overflow: auto;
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
  width: 100%;
  max-width: none;
  height: auto;
  overflow: visible;
  border-left: 0;
  padding: 0.5rem 0;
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
.record pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.record-meta {
  margin-bottom: 0.25rem;
}
.empty {
  color: var(--ui-text-muted);
  padding: 1rem 0;
}
.error {
  color: var(--ui-error);
}
.row-notice {
  padding: 0.6rem;
  border: 1px solid var(--ui-warning);
  background: var(--ui-bg-elevated);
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
