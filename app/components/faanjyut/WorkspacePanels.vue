<template>
  <aside v-if="open" class="panel" aria-label="協作側欄">
    <header>
      <strong>{{ titles[tab] }}</strong>
      <button
        type="button"
        class="close"
        aria-label="關閉"
        @click="emit('update:open', false)"
      >
        ×
      </button>
    </header>
    <p v-if="loading" class="muted">載入中…</p>
    <p v-if="error" class="error">
      {{ error }} <button type="button" class="link" @click="load">重試</button>
    </p>
    <template v-if="!loading">
      <template v-if="tab === 'detail' && detail">
        <div class="detail-title">
          {{
            detail.header.representativeChar?.display || detail.header.sourceKey
          }}
        </div>
        <p class="definition">{{ detail.header.definitionRaw || '—' }}</p>
        <table>
          <tbody>
            <tr
              v-for="p in detail.pronunciations.filter(
                (p) => p.cell.state !== 'null',
              )"
              :key="p.columnId"
            >
              <th>{{ p.label }}</th>
              <td>{{ faanJyutCellDisplayText(p.cell) }}</td>
            </tr>
          </tbody>
        </table>
        <NuxtLink
          :to="`/faanjyut/lexemes/${encodeURIComponent(detail.header.id)}`"
          class="link"
        >完整詳情</NuxtLink>
      </template>

      <template v-else-if="tab === 'comments'">
        <p v-if="!target?.lexemeId" class="muted">選擇詞條或格查看批註</p>
        <template v-else>
          <article
            v-for="comment in comments"
            :key="comment.id"
            class="record"
            :class="{ reply: comment.replyTo }"
          >
            <div v-if="comment.replyTo" class="reply-ref">
              回覆 {{ parentCommentSummary(comment.replyTo) }}
            </div>
            <div class="meta">
              {{ comment.authorDisplay || comment.authorId || '原表用戶' }} ·
              {{
                formatFaanJyutDateTime(
                  comment.legacyMeta?.originalTimestamp || comment.createdAt,
                )
              }}
            </div>
            <p>{{ comment.content }}</p>
            <span v-if="comment.isResolved" class="meta">已解決</span>
            <button type="button" class="link" @click="replyTo = comment.id">
              回覆
            </button>
            <button
              v-if="user?.role === 'admin' || comment.authorId === user?.id"
              type="button"
              class="link"
              @click="setCommentStatus(comment)"
            >
              {{ comment.isResolved ? '重新開啟' : '標記已解決' }}
            </button>
          </article>
          <button
            v-if="hasMoreComments"
            type="button"
            class="link mt-2"
            :disabled="loadingMoreComments"
            @click="loadMoreComments"
          >
            {{ loadingMoreComments ? '載入中…' : '載入更多批註' }}
          </button>
          <p v-if="!comments.length" class="muted">沒有批註</p>
          <form class="comment-form" @submit.prevent="submitComment">
            <div v-if="replyTo" class="meta">
              回覆 {{ parentCommentSummary(replyTo) }}
              <button type="button" class="link" @click="replyTo = null">
                取消
              </button>
            </div>
            <textarea
              v-model.trim="commentBody"
              rows="3"
              placeholder="寫下批註"
              aria-label="批註內容"
            />
            <UButton
              type="submit"
              size="sm"
              :loading="submitting"
              :disabled="!commentBody"
            >發表</UButton>
          </form>
        </template>
      </template>

      <template v-else-if="tab === 'history'">
        <p v-if="!target?.lexemeId || !target?.columnId" class="muted">
          選擇格查看歷史
        </p>
        <template v-else>
          <article
            v-for="item in rowHistory"
            :key="`${item.action}:${item.targetId}:${item.createdAt}`"
            class="record"
          >
            <div class="meta">{{ formatFaanJyutDateTime(item.createdAt) }}</div>
            <div>
              {{ rowActionLabel(item.action) }}
              <span v-if="item.undoneAt"> · 已還原</span>
            </div>
            <button
              v-if="canRestoreRow && item === latestSplit"
              type="button"
              class="link"
              @click="emit('undoSplit', item.sourceId)"
            >
              還原拆分
            </button>
          </article>
          <article v-for="item in history" :key="item.id" class="record">
            <div class="meta">
              {{ faanJyutHistoryActorLabel(item.userId) }} ·
              {{ formatFaanJyutDateTime(item.createdAt) }}
            </div>
            <div>
              {{ faanJyutDisplayValue(item.previousValue, '空白') }} →
              {{ faanJyutDisplayValue(item.value, '空白') }}
            </div>
            <template v-if="canRestoreCell">
              <div v-if="confirmRestoreId === item.id" class="confirm-row">
                <span class="meta">還原為「{{ faanJyutDisplayValue(item.value, '空白') }}」？</span>
                <button type="button" class="link" @click="confirmRestore(item)">
                  確認還原
                </button>
                <button type="button" class="link" @click="confirmRestoreId = null">
                  取消
                </button>
              </div>
              <button
                v-else
                type="button"
                class="link"
                @click="confirmRestoreId = item.id"
              >
                還原此值
              </button>
            </template>
          </article>
          <p v-if="!history.length && !rowHistory.length" class="muted">
            沒有歷史記錄
          </p>
        </template>
      </template>

      <template v-else-if="tab === 'activity'">
        <article
          v-for="item in activity"
          :key="`${item.lexemeId}:${item.columnId}:${item.version}`"
          class="record"
        >
          <div class="meta">
            {{ item.userDisplay || faanJyutHistoryActorLabel(item.userId) }} ·
            {{ formatFaanJyutDateTime(item.createdAt) }}
          </div>
          <button
            type="button"
            class="link text-left"
            @click="
              emit('navigate', {
                lexemeId: item.lexemeId,
                columnId: item.columnId,
              })
            "
          >
            {{ activityLexemeLabel(item.lexemeId) }} ·
            {{ columnLabel(item.columnId) }} ·
            {{ faanJyutDisplayValue(item.value, '空白') }}
          </button>
        </article>
        <p v-if="!activity.length" class="muted">沒有近期修改</p>
      </template>

      <template v-else-if="tab === 'trash'">
        <article v-for="row in trash" :key="row.id" class="record">
          <div>
            {{ row.representativeChar?.display || row.sourceKey || row.id }} ·
            {{ row.definitionRaw || '—' }}
          </div>
          <button
            v-if="canRestoreRow"
            type="button"
            class="link"
            @click="emit('restoreRow', row.id)"
          >
            還原詞條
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
              ? '載入中…'
              : `載入更多（${trash.length} / ${trashIds.length}）`
          }}
        </button>
        <p v-if="!trash.length" class="muted">回收站沒有詞條</p>
      </template>
    </template>
  </aside>
</template>

<script setup lang="ts">
import type { WorkspaceColumn, WorkspaceRow } from '~/types/faanjyut-workspace'
import type { FaanJyutLexemeDetail } from '~/types/faanjyut'
import {
  extractFaanJyutError,
  faanJyutCellDisplayText,
  faanJyutDisplayValue,
  faanJyutHistoryActorLabel,
  formatFaanJyutDateTime,
} from '~/utils/faanjyutFormat'

type PanelTab = 'activity' | 'history' | 'comments' | 'detail' | 'trash'
type Target = { lexemeId: string; columnId?: string | null }
interface Comment {
  id: string
  content: string
  authorId: string
  authorDisplay: string
  replyTo: string | null
  isResolved: boolean
  createdAt: string
  legacyMeta?: { originalTimestamp?: string }
}
interface History {
  id: string
  value: string
  previousValue: string
  version: number
  userId: string
  createdAt: string
}
interface Activity {
  lexemeId: string
  columnId: string
  value: unknown
  version: number
  userId: string
  userDisplay?: string
  createdAt: string
}
interface RowHistory {
  action: string
  sourceId: string
  targetId: string
  createdAt: string
  undoneAt?: string
}

const COMMENTS_PAGE_SIZE = 200
const TRASH_PAGE_SIZE = 50

const props = defineProps<{
  open: boolean
  tab: PanelTab
  target?: Target | null
  columns: WorkspaceColumn[]
  writeEnabled?: boolean
  commentEvent?: { seq: number; lexemeId: string; columnId?: string } | null
}>()

const emit = defineEmits<{
  'update:open': [boolean]
  navigate: [{ lexemeId: string; columnId: string }]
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

const { user } = useAuth()
const canRestoreRow = computed(
  () => props.writeEnabled && user.value?.role === 'admin',
)
const canRestoreCell = computed(
  () =>
    props.writeEnabled &&
    props.columns.some(
      (column) => column.id === props.target?.columnId && column.canEdit,
    ),
)

const titles: Record<PanelTab, string> = {
  activity: '最近修改',
  history: '編輯歷史',
  comments: '批註',
  detail: '詞條詳情',
  trash: '回收站',
}

const loading = ref(false)
const submitting = ref(false)
const loadingMoreComments = ref(false)
const loadingMoreTrash = ref(false)
const error = ref('')
const commentBody = ref('')
const replyTo = ref<string | null>(null)
const confirmRestoreId = ref<string | null>(null)
const comments = ref<Comment[]>([])
const hasMoreComments = ref(false)
const history = ref<History[]>([])
const rowHistory = ref<RowHistory[]>([])
const activity = ref<Activity[]>([])
const activityLabels = ref<Record<string, string>>({})
const trash = ref<WorkspaceRow[]>([])
const trashIds = ref<string[]>([])
const detail = ref<FaanJyutLexemeDetail | null>(null)

const latestSplit = computed(() =>
  rowHistory.value.find((item) => item.action === 'split' && !item.undoneAt),
)
const commentById = computed(
  () => new Map(comments.value.map((c) => [c.id, c])),
)

let request = 0

function resetData() {
  comments.value = []
  hasMoreComments.value = false
  history.value = []
  rowHistory.value = []
  activity.value = []
  activityLabels.value = {}
  trash.value = []
  trashIds.value = []
  detail.value = null
  confirmRestoreId.value = null
}

function parentCommentSummary(parentId: string): string {
  const parent = commentById.value.get(parentId)
  if (!parent) return '既有批註'
  const author = parent.authorDisplay || parent.authorId || '原表用戶'
  const snippet =
    parent.content.length > 24
      ? `${parent.content.slice(0, 24)}…`
      : parent.content
  return `${author}：「${snippet}」`
}

function activityLexemeLabel(lexemeId: string): string {
  return activityLabels.value[lexemeId] || lexemeId
}

async function load() {
  if (!props.open) return
  const current = ++request
  resetData()
  loading.value = true
  error.value = ''
  try {
    const query = {
      lexemeId: props.target?.lexemeId,
      columnId: props.target?.columnId || undefined,
    }
    if (props.tab === 'comments' && query.lexemeId) {
      const r = await $fetch<{ data: { comments: Comment[] } }>(
        '/api/faanjyut/comments',
        { query: { ...query, limit: COMMENTS_PAGE_SIZE, skip: 0 } },
      )
      if (current === request) {
        comments.value = r.data.comments
        hasMoreComments.value = r.data.comments.length === COMMENTS_PAGE_SIZE
      }
    } else if (props.tab === 'history' && query.lexemeId && query.columnId) {
      const [r, rows] = await Promise.all([
        $fetch<{ data: { history: History[] } }>('/api/faanjyut/history', {
          query,
        }),
        $fetch<{ data: { history: RowHistory[] } }>(
          '/api/faanjyut/row-history',
          { query: { lexemeId: query.lexemeId } },
        ),
      ])
      if (current === request) {
        history.value = r.data.history
        rowHistory.value = rows.data.history
      }
    } else if (props.tab === 'activity') {
      const r = await $fetch<{ data: { activity: Activity[] } }>(
        '/api/faanjyut/activity',
      )
      if (current !== request) return
      activity.value = r.data.activity
      const ids = [...new Set(r.data.activity.map((item) => item.lexemeId))].slice(
        0,
        120,
      )
      if (ids.length) {
        try {
          const w = await $fetch<{ data: { rows: WorkspaceRow[] } }>(
            '/api/faanjyut/window',
            { method: 'POST', body: { ids, columnIds: [] } },
          )
          if (current === request) {
            activityLabels.value = Object.fromEntries(
              w.data.rows.map((row) => [
                row.id,
                row.representativeChar?.display ||
                  row.representativeChar?.raw ||
                  row.sourceKey ||
                  row.id,
              ]),
            )
          }
        } catch {}
      }
    } else if (props.tab === 'detail' && query.lexemeId) {
      const r = await $fetch<{ data: FaanJyutLexemeDetail }>(
        `/api/faanjyut/lexemes/${encodeURIComponent(query.lexemeId)}`,
      )
      if (current === request) detail.value = r.data
    } else if (props.tab === 'trash') {
      const r = await $fetch<{ data: { orderedIds: string[] } }>(
        '/api/faanjyut/workspace',
        { query: { trash: true, view: 'rows' } },
      )
      if (current !== request) return
      trashIds.value = r.data.orderedIds
      const firstPage = r.data.orderedIds.slice(0, TRASH_PAGE_SIZE)
      if (firstPage.length) {
        const batch = await $fetch<{ data: { rows: WorkspaceRow[] } }>(
          '/api/faanjyut/window',
          {
            method: 'POST',
            body: { ids: firstPage, columnIds: [], trash: true },
          },
        )
        if (current === request) trash.value = batch.data.rows
      }
    }
  } catch (e: unknown) {
    if (current === request) error.value = extractFaanJyutError(e, '載入失敗')
  } finally {
    if (current === request) loading.value = false
  }
}

async function loadMoreComments() {
  if (!props.target?.lexemeId || loadingMoreComments.value) return
  const current = request
  loadingMoreComments.value = true
  try {
    const r = await $fetch<{ data: { comments: Comment[] } }>(
      '/api/faanjyut/comments',
      {
        query: {
          lexemeId: props.target.lexemeId,
          columnId: props.target.columnId || undefined,
          limit: COMMENTS_PAGE_SIZE,
          skip: comments.value.length,
        },
      },
    )
    if (current === request) {
      comments.value = [...comments.value, ...r.data.comments]
      hasMoreComments.value = r.data.comments.length === COMMENTS_PAGE_SIZE
    }
  } catch (e: unknown) {
    if (current === request) error.value = extractFaanJyutError(e, '載入失敗')
  } finally {
    loadingMoreComments.value = false
  }
}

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
    if (current === request) error.value = extractFaanJyutError(e, '載入失敗')
  } finally {
    loadingMoreTrash.value = false
  }
}

watch(
  () => [props.open, props.tab, props.target?.lexemeId, props.target?.columnId],
  () => {
    replyTo.value = null
    commentBody.value = ''
    confirmRestoreId.value = null
    void load()
  },
  { immediate: true },
)

watch(
  () => props.commentEvent?.seq,
  () => {
    const evt = props.commentEvent
    if (
      !evt ||
      !props.open ||
      props.tab !== 'comments' ||
      evt.lexemeId !== props.target?.lexemeId
    ) {
      return
    }
    if (
      props.target?.columnId &&
      evt.columnId &&
      evt.columnId !== props.target.columnId
    ) {
      return
    }
    void load()
  },
)

async function submitComment() {
  if (!props.target?.lexemeId || !commentBody.value) return
  const target = { ...props.target }
  const body = commentBody.value
  const parentId = replyTo.value
  submitting.value = true
  error.value = ''
  try {
    await $fetch('/api/faanjyut/comments', {
      method: 'POST',
      body: { ...target, body, parentId: parentId || undefined },
    })
    if (
      props.target?.lexemeId === target.lexemeId &&
      props.target?.columnId === target.columnId
    ) {
      if (commentBody.value === body) commentBody.value = ''
      replyTo.value = null
      await load()
    }
    emit('changed', target.lexemeId, target.columnId || undefined)
  } catch (e: unknown) {
    error.value = extractFaanJyutError(e, '發表失敗')
  } finally {
    submitting.value = false
  }
}

function confirmRestore(item: History) {
  confirmRestoreId.value = null
  if (!props.target?.columnId || !history.value[0]) return
  emit('restore', {
    target: {
      lexemeId: props.target.lexemeId,
      columnId: props.target.columnId,
    },
    value: item.value,
    expectedVersion: history.value[0].version,
  })
}

async function setCommentStatus(comment: Comment) {
  error.value = ''
  try {
    await $fetch('/api/faanjyut/comments', {
      method: 'PATCH',
      body: {
        id: comment.id,
        action: comment.isResolved ? 'reopen' : 'resolve',
        lexemeId: props.target?.lexemeId,
        columnId: props.target?.columnId || undefined,
      },
    })
    await load()
  } catch (e: unknown) {
    error.value = extractFaanJyutError(e, '更新批註失敗')
  }
}

function columnLabel(id: string) {
  return props.columns.find((c) => c.id === id)?.label || id
}

function rowActionLabel(action: string) {
  return (
    (
      {
        split: '拆分詞條',
        merge: '合併詞條',
        undoSplit: '還原拆分',
        restoreMerge: '還原合併',
      } as Record<string, string>
    )[action] || action
  )
}

defineExpose({ reload: load })
</script>

<style scoped>
.panel {
  width: 360px;
  max-width: 100vw;
  height: 100%;
  overflow: auto;
  background: var(--ui-bg);
  color: var(--ui-text);
  border-left: 1px solid var(--ui-border);
  padding: 1rem;
  font-size: 14px;
}
.panel header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 1rem;
}
.close {
  font-size: 1.5rem;
  cursor: pointer;
}
.link {
  color: var(--jc-accent);
  cursor: pointer;
}
.link + .link {
  margin-left: 0.6rem;
}
.close:focus-visible,
.link:focus-visible,
.comment-form textarea:focus-visible {
  outline: 2px solid var(--jc-accent);
  outline-offset: 2px;
}
.muted,
.meta {
  color: var(--ui-text-muted);
  font-size: 0.8rem;
}
.reply-ref {
  color: var(--ui-text-muted);
  font-size: 0.78rem;
  border-left: 2px solid var(--ui-border);
  padding-left: 0.45rem;
  margin-bottom: 0.25rem;
}
.confirm-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-top: 0.25rem;
}
.error {
  color: #dc2626;
}
:global(.dark) .error {
  color: #f87171;
}
.record {
  padding: 0.65rem 0;
  border-bottom: 1px solid var(--ui-border);
  white-space: pre-wrap;
}
.reply {
  margin-left: 1rem;
}
.comment-form {
  display: grid;
  gap: 0.5rem;
  margin-top: 1rem;
}
.comment-form textarea {
  width: 100%;
  padding: 0.5rem;
  border: 1px solid var(--ui-border);
  background: transparent;
}
.comment-form button {
  justify-self: end;
}
.detail-title {
  font-size: 1.4rem;
  font-weight: 600;
}
.definition {
  white-space: pre-wrap;
  margin: 0.5rem 0;
}
table {
  width: 100%;
  border-collapse: collapse;
}
th,
td {
  text-align: left;
  border-bottom: 1px solid var(--ui-border);
  padding: 0.35rem;
}
th {
  width: 40%;
  color: var(--ui-text-muted);
}
@media (max-width: 767px) {
  .panel {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 50;
    width: min(360px, 100vw);
    box-shadow: var(--jc-shadow-hard-lg);
  }
}
</style>
