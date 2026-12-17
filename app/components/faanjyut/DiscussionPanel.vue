<template>
  <div v-if="!compact" class="filter-strip">
    <button v-if="target.columnId" class="mini-pill" :aria-pressed="!wholeRow" @click="wholeRow = false">本格</button>
    <button class="mini-pill" :aria-pressed="wholeRow" @click="wholeRow = true">整行</button>
    <button class="mini-pill" :aria-pressed="!unresolved" @click="unresolved = false">全部 {{ total }}</button>
    <button class="mini-pill" :aria-pressed="unresolved" @click="unresolved = true">未歸檔 {{ pending }}</button>
  </div>
  <p v-if="error" class="error" role="alert">{{ error }} <button class="link" @click="reload()">重新加載</button></p>
  <p v-if="loading" class="muted" role="status">加載中…</p>
  <article
    v-for="item in displayed"
    :id="commentId(item.id)"
    :key="item.id"
    class="record"
    :class="{ reply: item.replyTo, focused: item.id === focus }"
    tabindex="-1"
  >
    <div class="meta">
      <button v-if="item.columnId && wholeRow && !standalone" class="link" @click="navigate(item)">
        {{ label(item.columnId) }}
      </button>
      <span v-else-if="wholeRow">{{ label(item.columnId) }}</span>
      <strong>{{ author(item) }}</strong> <time class="ml-2">{{ formatFaanJyutDateTime(item.legacyMeta?.originalTimestamp || item.createdAt) }}</time>
    </div>
    <button v-if="item.replyTo" class="reply-ref" @click="showParent(item.replyTo)">
      回覆 {{ summary(item.replyTo) }}
    </button>
    <p class="body">{{ item.content }}</p>
    <div v-if="!compact" class="actions">
      <span v-if="item.isResolved" class="meta">已歸檔</span>
      <NuxtLink v-if="standalone && route.path.startsWith('/faanjyut/lexemes/')" class="link" :to="matrixLink(item)">在字表查看</NuxtLink>
      <button v-if="writeEnabled" class="link" @click="reply(item)">回覆</button>
      <button
        v-if="item.authorId === user?.id ? writeEnabled : moderate"
        class="link"
        :disabled="savingStatus.has(item.id)"
        @click="setStatus(item)"
      >{{ item.isResolved ? '取消歸檔' : '歸檔' }}</button>
    </div>
  </article>
  <button v-if="more" class="link mt-2" :disabled="loading" @click="loadMore()">加載更多批註</button>
  <p v-if="!compact && !loading && !error && !displayed.length" class="muted">沒有符合的批註</p>
  <form v-if="!compact || writeEnabled" class="comment-form" @submit.prevent="submit">
    <p v-if="!writeEnabled" class="muted">只讀模式，可查看和複製草稿。</p>
    <div v-if="parent" class="meta">
      回覆{{ label(parent.columnId) }}「{{ summary(parent.id) }}」
      <button type="button" class="link" @click="replies.delete(thread)">取消回覆</button>
    </div>
    <span v-else-if="wholeRow" class="meta">新增詞條批註</span>
    <textarea
      v-if="writeEnabled || body" ref="textarea" v-model="body"
      :readonly="!writeEnabled" maxlength="5000" rows="3"
      placeholder="寫下備註或提問（Ctrl+Enter 發表）" aria-label="批註內容"
      @keydown="onKey"
    />
    <p v-if="submitError" class="error" role="alert">{{ submitError }}</p>
    <p v-if="writeEnabled && !compact" class="meta">
      {{ parent ? '回覆到' : '發表到' }} <strong>{{ targetLabel || target.lexemeId }}</strong>
      {{ label(parent ? parent.columnId : column) }}
    </p>
    <UButton v-if="writeEnabled" type="submit" size="sm" :loading="submitting" :disabled="submitting || !body.trim()">發表</UButton>
  </form>
</template>

<script setup lang="ts">
import type { CellAddress, WorkspaceColumn } from '~/types/faanjyut-workspace'
import { extractFaanJyutError, formatFaanJyutDateTime } from '~/utils/faanjyutFormat'

interface Comment {
  id: string
  content: string
  columnId?: string
  authorId?: string
  authorDisplay?: string
  replyTo?: string
  isResolved: boolean
  createdAt: string
  legacyMeta?: { originalTimestamp?: string; originalAuthor?: string }
}
interface Page {
  total: number
  unresolvedCount: number
  comments: Comment[]
  focused: Comment | null
  parents: Comment[]
}
import { useCommentDrafts } from '~/composables/useFaanjyutDrafts'
const props = defineProps<{
  compact?: boolean
  targetLabel?: string
  active: boolean
  standalone: boolean
  sessionId?: string
  target: { lexemeId: string; columnId?: string | null }
  columns: WorkspaceColumn[]
  writeEnabled?: boolean
  moderate?: boolean
  commentEvent?: { seq: number; lexemeId: string; columnId?: string; commentId?: string } | null
}>()
const emit = defineEmits<{
  navigate: [CellAddress]
  posted: [lexemeId: string, columnId: string | undefined, commentId: string]
  changed: [lexemeId: string, columnId?: string]
}>()
const route = useRoute()
const { user } = useAuth()
const wholeRow = ref(false)
const unresolved = ref(false)
const total = ref(0)
const pending = ref(0)
const loading = ref(false)
const error = ref('')
const textarea = ref<HTMLTextAreaElement>()
const comments = ref<Comment[]>([])
const pinned = ref<Comment | null>(null)
const displayed = computed(() => pinned.value
  ? [pinned.value, ...comments.value.filter((item) => item.id !== pinned.value?.id)]
  : comments.value)
const parents = reactive(new Map<string, Comment>())
const focus = ref('')
const savingStatus = reactive(new Set<string>())
const sending = useState('fj-comment-sending', () => new Set<string>()).value
const drafts = useCommentDrafts()
const replies = useState('fj-comment-replies', () => new Map<string, Comment>()).value
const errors = useState('fj-comment-errors', () => new Map<string, string>()).value
const column = computed(() => wholeRow.value ? undefined : props.target.columnId || undefined)
const thread = computed(() => JSON.stringify([user.value?.id, props.target.lexemeId, column.value]))
const parent = computed(() => replies.get(thread.value))
const key = computed(() => thread.value + (parent.value?.id ?? ''))
const submitting = computed(() => sending.has(key.value))
const submitError = computed(() => errors.get(key.value))
const body = computed({
  get: () => drafts.get(key.value)?.body || '',
  set: (value: string) => {
    errors.delete(key.value)
    if (value) drafts.set(key.value, { userId: user.value?.id, lexemeId: props.target.lexemeId,
      columnId: parent.value ? parent.value.columnId : column.value, label: props.targetLabel, body: value })
    else drafts.delete(key.value)
  },
})
const more = computed(() => comments.value.length < (unresolved.value ? pending.value : total.value))
const urlFocus = computed(() => {
  if (props.compact || typeof route.query.comment !== 'string') return ''
  if (route.query.lexeme && route.query.lexeme !== props.target.lexemeId) return ''
  if (route.query.column && route.query.column !== props.target.columnId) return ''
  return route.query.comment
})
const commentId = (id: string) => (props.compact ? 'fj-quick-' : 'fj-comment-') + id
const author = (item: Comment) => item.authorDisplay || item.legacyMeta?.originalAuthor || item.authorId || '原表用戶'
function label(id?: string) {
  return id ? props.columns.find((item) => item.id === id)?.label || id : '詞條'
}
function summary(id: string) {
  const item = parents.get(id) || displayed.value.find((entry) => entry.id === id) || parent.value
  if (!item || item.id !== id) return '既有批註'
  return `${author(item)}「${item.content.slice(0, 45)}${item.content.length > 45 ? '…' : ''}」`
}
function matrixLink(item: Comment) {
  return { path: '/faanjyut', query: { lexeme: props.target.lexemeId, column: item.columnId, comment: item.id } }
}
function navigate(item: Comment) {
  if (item.columnId) emit('navigate', { lexemeId: props.target.lexemeId, columnId: item.columnId })
}
async function highlight(id: string) {
  focus.value = id
  await nextTick()
  document.getElementById(commentId(id))?.scrollIntoView({ block: 'nearest' })
}

let generation = 0
function read(skip: number, limit: number, focus?: string) {
  return $fetch<{ data: Page }>('/api/faanjyut/comments', {
    query: {
      lexemeId: props.target.lexemeId, columnId: column.value,
      wholeRow: wholeRow.value ? 'true' : undefined,
      unresolved: unresolved.value ? 'true' : undefined,
      skip, limit, focus: focus || undefined,
    },
  })
}
function apply(data: Page) {
  total.value = data.total
  pending.value = data.unresolvedCount
  for (const item of data.parents) parents.set(item.id, item)
}
function upsert(item: Comment, first: boolean) {
  const i = comments.value.findIndex((entry) => entry.id === item.id)
  if (pinned.value?.id === item.id) pinned.value = null
  if (i >= 0) comments.value.splice(i, 1)
  if (unresolved.value && item.isResolved) return
  if (first || i < 0) comments.value.unshift(item)
  else comments.value.splice(i, 0, item)
}
async function loadMore(requested?: string) {
  if (loading.value) return
  const current = generation
  loading.value = true
  error.value = ''
  try {
    const { data } = await read(comments.value.length, 50, requested)
    if (current !== generation) return
    apply(data)
    const seen = new Set(comments.value.map((item) => item.id))
    comments.value.push(...data.comments.filter((item) => !seen.has(item.id)))
    if (data.focused && !pinned.value && (!unresolved.value || !data.focused.isResolved)) {
      pinned.value = data.focused
      await highlight(data.focused.id)
    }
  } catch (e) {
    if (current === generation) error.value = extractFaanJyutError(e, '加載批註失敗')
  } finally {
    if (current === generation) loading.value = false
  }
}
function reload(requested?: string) {
  generation++
  comments.value = []
  pinned.value = null
  parents.clear()
  focus.value = ''
  total.value = pending.value = 0
  loading.value = false
  return loadMore(requested)
}
async function refreshComment(id?: string) {
  const current = generation
  try {
    const { data } = await read(0, 1, id)
    if (current !== generation) return
    apply(data)
    const item = data.focused ?? data.comments[0]
    if (item) {
      if (comments.value.some((entry) => entry.id === item.id) || data.comments[0]?.id === item.id) upsert(item, false)
      else if (pinned.value?.id === item.id) pinned.value = unresolved.value && item.isResolved ? null : item
    }
  } catch (e) {
    if (current === generation) error.value = extractFaanJyutError(e, '更新批註失敗')
  }
}
async function showParent(id: string) {
  const item = parents.get(id) || displayed.value.find((entry) => entry.id === id)
  if (!item) return
  if (unresolved.value && item.isResolved) {
    unresolved.value = false
    await nextTick()
  }
  pinned.value = item
  await highlight(id)
}
function reply(item: Comment) {
  replies.set(thread.value, item)
  void nextTick(() => {
    textarea.value?.scrollIntoView({ block: 'nearest' })
    textarea.value?.focus()
  })
}
async function ask(text: string) {
  wholeRow.value = true
  replies.delete(thread.value)
  body.value = [body.value, '請協助核對轉指「' + text + '」'].filter(Boolean).join('\n')
  await nextTick()
  textarea.value?.focus()
}
async function showComment(id: string) {
  wholeRow.value = false
  unresolved.value = false
  await nextTick()
  await reload(id)
}
defineExpose({ ask, showComment, focus: () => textarea.value?.focus({ preventScroll: true }) })

function onKey(event: KeyboardEvent) {
  if (!event.isComposing && (event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault()
    void submit()
  }
}

async function submit() {
  const text = body.value
  if (!props.writeEnabled || submitting.value || !text.trim()) return
  const draft = key.value
  const source = thread.value
  const lexemeId = props.target.lexemeId
  const columnId = parent.value ? parent.value.columnId : column.value
  const parentId = parent.value?.id
  sending.add(draft)
  errors.delete(draft)
  try {
    const { data } = await $fetch<{ data: { comment: Comment } }>('/api/faanjyut/comments', {
      method: 'POST', body: { lexemeId, columnId, body: text, parentId, sessionId: props.sessionId },
    })
    if (drafts.get(draft)?.body === text) {
      drafts.delete(draft)
      if (replies.get(source)?.id === parentId) replies.delete(source)
    }
    emit('posted', lexemeId, columnId || undefined, data.comment.id)
    emit('changed', lexemeId, columnId)
    if (props.active && thread.value === source) {
      if (!comments.value.some((item) => item.id === data.comment.id)) {
        total.value++
        pending.value++
      }
      upsert(data.comment, true)
      if (!drafts.has(draft)) {
        pinned.value = null
        await highlight(data.comment.id)
      }
    }
  } catch (e) {
    errors.set(draft, extractFaanJyutError(e, '發表失敗'))
  } finally {
    sending.delete(draft)
  }
}
async function setStatus(item: Comment) {
  if (savingStatus.has(item.id) || !(item.authorId === user.value?.id ? props.writeEnabled : props.moderate)) return
  const source = thread.value
  const lexemeId = props.target.lexemeId
  savingStatus.add(item.id)
  try {
    const { data } = await $fetch<{ data: { comment: Comment } }>('/api/faanjyut/comments', {
      method: 'PATCH',
      body: {
        id: item.id, action: item.isResolved ? 'reopen' : 'resolve', lexemeId,
        columnId: item.columnId, sessionId: props.sessionId,
      },
    })
    emit('changed', lexemeId, item.columnId)
    if (props.active && thread.value === source) {
      pending.value += data.comment.isResolved ? -1 : 1
      if (pinned.value?.id === item.id && !comments.value.some((entry) => entry.id === item.id)) {
        pinned.value = unresolved.value && data.comment.isResolved ? null : { ...item, isResolved: data.comment.isResolved }
      } else upsert({ ...item, isResolved: data.comment.isResolved }, false)
    }
  } catch (e) {
    if (thread.value === source) error.value = extractFaanJyutError(e, '更新批註失敗')
  } finally {
    savingStatus.delete(item.id)
  }
}

watch([() => props.target.columnId, urlFocus], () => {
  wholeRow.value = !props.target.columnId || (!!urlFocus.value && !route.query.column)
  if (urlFocus.value) unresolved.value = false
}, { immediate: true })
watch(() => props.active ? [thread.value, unresolved.value, urlFocus.value] : null, (state) => {
  if (!state) { generation++; return }
  void reload(!unresolved.value ? urlFocus.value : undefined)
}, { immediate: true })
watch(() => props.commentEvent?.seq, () => {
  const evt = props.commentEvent
  if (!evt || !props.active || evt.lexemeId !== props.target.lexemeId) return
  if (!wholeRow.value && column.value !== evt.columnId) return
  void refreshComment(evt.commentId)
})
</script>

<style scoped>
.reply { margin-left: 12px }
.body { white-space: pre-wrap; margin: 4px 0; }
.actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.reply-ref { color: var(--fj-muted); font-size: 12px; border-left: 2px solid var(--fj-border); padding-left: 6px; text-align: left; cursor: pointer; }
.comment-form { display: grid; gap: 6px; margin-top: 10px; }
textarea { width: 100%; padding: 6px; border: 1px solid var(--fj-border); background: var(--fj-surface-soft); color: var(--fj-ink); }
.comment-form button { justify-self: end }
</style>
