<template>
  <aside v-if="open" class="panel" aria-label="協作側欄">
    <header>
      <strong>{{ titles[tab] }}</strong
      ><button
        class="close"
        aria-label="關閉"
        @click="emit('update:open', false)"
      >
        ×
      </button>
    </header>
    <p v-if="loading" class="muted">載入中…</p>
    <p v-if="error" class="error">
      {{ error }} <button class="link" @click="load">重試</button>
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
              <td>{{ cellValue(p.cell) }}</td>
            </tr>
          </tbody>
        </table>
        <NuxtLink
          :to="`/faanjyut/lexemes/${encodeURIComponent(detail.header.id)}`"
          class="link"
          >完整詳情</NuxtLink
        >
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
            <div class="meta">
              {{ comment.authorDisplay || comment.authorId || '原表用戶' }} ·
              {{
                formatDate(
                  comment.legacyMeta?.originalTimestamp || comment.createdAt,
                )
              }}
            </div>
            <p>{{ comment.content }}</p>
            <span v-if="comment.isResolved" class="meta">已解決</span
            ><button class="link" @click="replyTo = comment.id">回覆</button
            ><button
              v-if="user?.role === 'admin' || comment.authorId === user?.id"
              class="link"
              @click="setCommentStatus(comment)"
            >
              {{ comment.isResolved ? '重新開啟' : '標記已解決' }}
            </button>
          </article>
          <p v-if="!comments.length" class="muted">沒有批註</p>
          <form class="comment-form" @submit.prevent="submitComment">
            <div v-if="replyTo" class="meta">
              回覆批註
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
              >發表</UButton
            >
          </form>
        </template>
      </template>
      <template v-else-if="tab === 'history'">
        <p v-if="!target?.lexemeId || !target?.columnId" class="muted">
          選擇格查看歷史
        </p>
        <template v-else
          ><article
            v-for="item in rowHistory"
            :key="`${item.action}:${item.targetId}:${item.createdAt}`"
            class="record"
          >
            <div class="meta">{{ formatDate(item.createdAt) }}</div>
            <div>
              {{ rowActionLabel(item.action)
              }}<span v-if="item.undoneAt"> · 已還原</span>
            </div>
            <button
              v-if="canRestoreRow && item === latestSplit"
              class="link"
              @click="emit('undoSplit', item.sourceId)"
            >
              還原拆分
            </button>
          </article>
          <article v-for="item in history" :key="item.id" class="record">
            <div class="meta">
              {{ item.userId }} · {{ formatDate(item.createdAt) }}
            </div>
            <div>
              {{ display(item.previousValue) }} → {{ display(item.value) }}
            </div>
            <button v-if="canRestoreCell" class="link" @click="restore(item)">
              還原此值
            </button>
          </article>
          <p v-if="!history.length && !rowHistory.length" class="muted">
            沒有歷史記錄
          </p></template
        >
      </template>
      <template v-else-if="tab === 'activity'"
        ><article
          v-for="item in activity"
          :key="`${item.lexemeId}:${item.columnId}:${item.version}`"
          class="record"
        >
          <div class="meta">
            {{ item.userDisplay || item.userId }} ·
            {{ formatDate(item.createdAt) }}
          </div>
          <button
            class="link"
            @click="
              emit('navigate', {
                lexemeId: item.lexemeId,
                columnId: item.columnId,
              })
            "
          >
            {{ columnLabel(item.columnId) }} · {{ display(item.value) }}
          </button>
        </article>
        <p v-if="!activity.length" class="muted">沒有近期修改</p></template
      >
      <template v-else-if="tab === 'trash'"
        ><article v-for="row in trash" :key="row.id" class="record">
          <div>
            {{ row.representativeChar?.display || row.sourceKey || row.id }} ·
            {{ row.definitionRaw || '—' }}
          </div>
          <button
            v-if="canRestoreRow"
            class="link"
            @click="emit('restoreRow', row.id)"
          >
            還原詞條
          </button>
        </article>
        <p v-if="!trash.length" class="muted">回收站沒有詞條</p></template
      >
    </template>
  </aside>
</template>
<script setup lang="ts">
import type { WorkspaceColumn, WorkspaceRow } from '~/types/faanjyut-workspace'
import type { FaanJyutLexemeDetail } from '~/types/faanjyut'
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
const props = defineProps<{
  open: boolean
  tab: PanelTab
  target?: Target | null
  columns: WorkspaceColumn[]
  writeEnabled?: boolean
}>()
const emit = defineEmits<{
  'update:open': [boolean]
  navigate: [{ lexemeId: string; columnId: string }]
  changed: []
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
const loading = ref(false),
  submitting = ref(false),
  error = ref(''),
  commentBody = ref('')
const replyTo = ref<string | null>(null)
const comments = ref<Comment[]>([]),
  history = ref<History[]>([]),
  activity = ref<Activity[]>([]),
  trash = ref<WorkspaceRow[]>([])
const rowHistory = ref<RowHistory[]>([])
const latestSplit = computed(() =>
  rowHistory.value.find((item) => item.action === 'split' && !item.undoneAt),
)
const detail = ref<FaanJyutLexemeDetail | null>(null)
let request = 0
async function load() {
  if (!props.open) return
  const current = ++request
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
        { query },
      )
      if (current === request) comments.value = r.data.comments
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
      if (current === request) activity.value = r.data.activity
    } else if (props.tab === 'detail' && query.lexemeId) {
      const r = await $fetch<{ data: FaanJyutLexemeDetail }>(
        `/api/faanjyut/lexemes/${encodeURIComponent(query.lexemeId)}`,
      )
      if (current === request) detail.value = r.data
    } else if (props.tab === 'trash') {
      const r = await $fetch<{ data: { orderedIds: string[] } }>(
        '/api/faanjyut/workspace',
        { query: { trash: true } },
      )
      const ids = r.data.orderedIds
      const batches = await Promise.all(
        Array.from({ length: Math.ceil(ids.length / 120) }, (_, i) =>
          $fetch<{ data: { rows: WorkspaceRow[] } }>('/api/faanjyut/window', {
            method: 'POST',
            body: { ids: ids.slice(i * 120, (i + 1) * 120), columnIds: [] },
          }),
        ),
      )
      if (current === request)
        trash.value = batches.flatMap((batch) => batch.data.rows)
    }
  } catch (e: any) {
    if (current === request)
      error.value = e?.data?.message || e?.message || '載入失敗'
  } finally {
    if (current === request) loading.value = false
  }
}
watch(
  () => [props.open, props.tab, props.target?.lexemeId, props.target?.columnId],
  () => {
    replyTo.value = null
    commentBody.value = ''
    void load()
  },
  { immediate: true },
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
    emit('changed')
  } catch (e: any) {
    error.value = e?.data?.message || e?.message || '發表失敗'
  } finally {
    submitting.value = false
  }
}
function restore(item: History) {
  if (
    props.target?.columnId &&
    history.value[0] &&
    window.confirm(`還原為「${display(item.value)}」？`)
  )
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
      },
    })
    await load()
    emit('changed')
  } catch (e: any) {
    error.value = e?.data?.message || e?.message || '更新批註失敗'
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
function display(value: unknown) {
  return value == null || value === ''
    ? '空白'
    : typeof value === 'string'
      ? value
      : JSON.stringify(value)
}
function formatDate(value: string | undefined) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-HK')
}
function cellValue(cell: { state: string; raw?: string | null }) {
  return cell.state === 'absent'
    ? '_'
    : cell.state === 'cleared'
      ? '∅'
      : cell.raw || '—'
}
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
}
.link {
  color: var(--jc-accent);
  cursor: pointer;
}
.muted,
.meta {
  color: var(--ui-text-muted);
  font-size: 0.8rem;
}
.error {
  color: var(--ui-error);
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
</style>
