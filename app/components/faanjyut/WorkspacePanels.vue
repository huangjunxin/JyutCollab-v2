<template>
  <aside v-if="open" class="panel" aria-label="協作側欄">
    <header class="panel-header">
      <div class="panel-tabs" role="tablist" @keydown="moveTab">
        <button
          v-for="item in visibleTabs"
          :key="item.id"
          type="button"
          role="tab"
          class="panel-tab"
          :class="{ active: tab === item.id }"
          :aria-selected="tab === item.id"
          :tabindex="tab === item.id ? 0 : -1"
          @click="emit('update:tab', item.id)"
        >
          {{ item.label }}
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
      <span v-if="targetLexemeLabel" class="ctx-lexeme jc-headword-rare-font">
        {{ targetLexemeLabel }}
      </span>
      <span
        v-if="targetColumn"
        class="ctx-col"
        :style="targetColSwatch"
      >
        {{ targetColumn.label }}
      </span>
    </div>

    <div class="panel-body" role="tabpanel">
      <p v-if="loading" class="muted">載入中…</p>
      <p v-if="error" class="error">
        {{ error }} <button type="button" class="link" @click="load">重試</button>
      </p>

      <template v-if="!loading">
        <template v-if="tab === 'detail'">
          <p v-if="!target?.lexemeId" class="muted">選擇詞條查看詳情</p>
          <template v-else-if="detail">
            <div class="detail-head">
              <span class="detail-title jc-headword-rare-font">
                {{ detail.header.representativeChar?.display || detail.header.sourceKey }}
              </span>
              <span class="meta">{{ detail.header.sourceKey }}</span>
              <span
                v-if="detail.header.compositePronunciation?.display || detail.header.compositePronunciation?.raw"
                class="meta"
              >
                · {{ detail.header.compositePronunciation?.display || detail.header.compositePronunciation?.raw }}
              </span>
            </div>

            <div v-if="detailSenses.length > 1" class="sense-list">
              <div v-for="s in detailSenses" :key="s.index" class="sense-row">
                <span class="sense-idx">{{ s.index }}.</span>
                <span>{{ s.text }}</span>
              </div>
            </div>
            <p v-else class="definition">{{ detail.header.definitionRaw || '—' }}</p>

            <div v-if="detail.links.length" class="sub-block">
              <div class="sub-title">關聯詞條</div>
              <div class="link-chips">
                <button
                  v-for="lnk in detail.links"
                  :key="lnk.id"
                  type="button"
                  class="link-chip"
                  :disabled="!lnk.toLexemeId"
                  @click="lnk.toLexemeId && targetColumn && emit('navigate', { lexemeId: lnk.toLexemeId, columnId: targetColumn.id })"
                >
                  {{ lnk.type || '關聯' }}: {{ lnk.targetRaw || lnk.targetKey || '未解析' }}
                </button>
              </div>
            </div>

            <div v-if="detail.externalMaterials.length" class="sub-block">
              <div class="sub-title">域外材料 ({{ detail.externalMaterials.length }})</div>
              <div
                v-for="ext in detail.externalMaterials"
                :key="ext.languageCode"
                class="ext-row"
              >
                <span class="ext-lang">{{ ext.languageLabel }}</span>
                <span class="ext-val">{{ ext.items.map((i) => i.scriptForm || i.raw).filter(Boolean).join('；') }}</span>
              </div>
            </div>

            <div class="sub-block">
              <div class="sub-title">方音對照（點擊跳至該列）</div>
              <table>
                <tbody>
                  <tr
                    v-for="p in detail.pronunciations.filter((p) => p.cell.state !== 'null')"
                    :key="p.columnId"
                    class="pron-row"
                      tabindex="0"
                      @keydown.enter.prevent="($event.currentTarget as HTMLElement).click()"
                      @keydown.space.prevent="($event.currentTarget as HTMLElement).click()"
                    @click="emit('navigate', { lexemeId: detail.header.id, columnId: p.columnId })"
                  >
                    <th>
                      <span
                        class="pron-swatch"
                        :style="pronSwatchStyle(p.style)"
                      />
                      <span>{{ p.label }}</span>
                    </th>
                    <td>{{ faanJyutCellDisplayText(p.cell) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <NuxtLink
              :to="`/faanjyut/lexemes/${encodeURIComponent(detail.header.id)}`"
              class="link block mt-3"
            >完整詳情頁 →</NuxtLink>
          </template>
        </template>

        <template v-else-if="tab === 'phonetics'">
          <p v-if="!targetColumn" class="muted">選擇一列查看音系與記音規範</p>
          <template v-else>
            <div class="detail-title">{{ targetColumn.fullName || targetColumn.label }}</div>
            <div class="meta mb-2">
              <span v-if="targetColumn.sourceColumnLetter">原表列 {{ targetColumn.sourceColumnLetter }} · </span>
              <span>{{ resolveFaanjyutColumnMeta(targetColumn).subGroup }}</span>
              <span v-for="alias in resolveFaanjyutColumnMeta(targetColumn).aliases" :key="alias"> · {{ alias }}</span>
              <span v-if="targetColumn.fullNameNote"> · {{ targetColumn.fullNameNote }}</span>
            </div>
            <pre v-if="targetColumn.sourceMeta?.note" class="phonetics-note">{{ targetColumn.sourceMeta.note }}</pre>
            <p v-else class="muted">此列暫無音系備註</p>
          </template>
        </template>

        <template v-else-if="tab === 'comments'">
          <p v-if="!target?.lexemeId" class="muted">選擇詞條或格查看批註</p>
          <template v-else>
            <div class="filter-strip">
              <button v-if="target.columnId" type="button" class="mini-pill" :class="{ active: rowDiscussion }" @click="rowDiscussion = !rowDiscussion">
                {{ rowDiscussion ? '返回此格' : '整行批註' }}
              </button>
              <button
                type="button"
                class="mini-pill"
                :class="{ active: commentFilter === 'unresolved' }"
                @click="commentFilter = 'unresolved'"
              >
                未解決 ({{ unresolvedCount }})
              </button>
              <button
                type="button"
                class="mini-pill"
                :class="{ active: commentFilter === 'all' }"
                @click="commentFilter = 'all'"
              >
                全部 ({{ commentTotal }})
              </button>
            </div>
            <article
              v-for="comment in filteredComments"
              :key="comment.id"
              class="record"
              :class="{ reply: comment.replyTo, focused: comment.id === focusId }"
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
              <button v-if="writeEnabled" type="button" class="link" @click="startReply(comment.id)">
                回覆
              </button>
              <button
                v-if="writeEnabled && (user?.role === 'admin' || comment.authorId === user?.id)"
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
            <p v-if="!filteredComments.length" class="muted">沒有符合的批註</p>
            <p v-if="!writeEnabled" class="muted">暫停寫入，批註只供閱讀。</p>
            <form v-else class="comment-form" @submit.prevent="submitComment">
              <div v-if="replyTo" class="meta">
                回覆 {{ parentCommentSummary(replyTo) }}
                <button type="button" class="link" @click="replyTo = null">
                  取消
                </button>
              </div>
              <textarea
                ref="commentTextarea"
                v-model="commentBody" maxlength="5000"
                rows="3"
                placeholder="寫下批註（Ctrl+Enter 發表）"
                aria-label="批註內容"
                @keydown="onCommentKeydown"
              />
              <UButton
                type="submit"
                size="sm"
                :loading="submitting"
                :disabled="submitting || !commentBody.trim()"
              >發表</UButton>
            </form>
          </template>
        </template>

        <template v-else-if="tab === 'history'">
          <p v-if="!target?.lexemeId || !target?.columnId" class="muted">
            選擇格查看歷史
          </p>
          <template v-else>
            <template v-for="item in timeline" :key="'action' in item ? item._id : item.id">
            <article v-if="'action' in item"
              class="record"
            >
              <div class="meta">{{ item.userDisplay }} · {{ formatFaanJyutDateTime(item.createdAt) }}</div>
              <div>
                {{ rowActionLabel(item.action) }} · {{ item.sourceLabel }}
                <span v-if="item.targetLabel"> → {{ item.targetLabel }}</span>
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
            <article v-else class="record">
              <div class="meta">
                第 {{ item.version }} 版{{ item.version === history[0]?.version ? '（目前）' : '' }} ·
                {{ item.userDisplay || faanJyutHistoryActorLabel(item.userId) }} ·
                {{ formatFaanJyutDateTime(item.createdAt) }}
              </div>
              <div class="diff-line">
                <template
                  v-for="(seg, idx) in diffStrings(faanJyutDisplayValue(item.previousValue, ''), faanJyutDisplayValue(item.value, ''))"
                  :key="idx"
                >
                  <del v-if="seg.type === 'remove'" class="diff-del">{{ seg.text }}</del>
                  <ins v-else-if="seg.type === 'add'" class="diff-add">{{ seg.text }}</ins>
                  <span v-else>{{ seg.text }}</span>
                </template>
                <span v-if="!item.previousValue && !item.value" class="muted">
                  {{ item.previousState === 'null' ? '未填' : '已清空' }} → {{ item.state === 'null' ? '未填' : '已清空' }}
                </span>
              </div>
              <template v-if="canRestoreCell">
                <div v-if="confirmRestoreId === item.id" class="confirm-row">
                  <span class="meta">還原為「{{ restoreLabel(item) }}」？</span>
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
                  @click="restoreBefore = false; confirmRestoreId = item.id"
                >
                  還原此值
                </button>
                <button v-if="confirmRestoreId !== item.id" type="button" class="link ml-3" @click="restoreBefore = true; confirmRestoreId = item.id">
                  還原修改前的值
                </button>
              </template>
            </article>
            </template>
            <button v-if="moreHistory" class="link" :disabled="historyBusy" @click="loadOlderHistory">載入更早歷史</button>
            <p v-if="!history.length && !rowHistory.length" class="muted">
              沒有歷史記錄
            </p>
          </template>
        </template>

        <template v-else-if="tab === 'activity'">
          <div class="filter-strip">
            <button
              type="button"
              class="mini-pill"
              :class="{ active: !activityOnlyOthers }"
              @click="activityOnlyOthers = false; void load()"
            >
              全部
            </button>
            <button
              type="button"
              class="mini-pill"
              :class="{ active: activityOnlyOthers }"
              @click="activityOnlyOthers = true; void load()"
            >
              僅看他人
            </button>
            <button class="mini-pill" :class="{ active: perPerson }" @click="perPerson = !perPerson; load()">每人最近一筆</button>
            <button
              v-if="target?.columnId"
              type="button"
              class="mini-pill"
              :class="{ active: activityOnlyColumn }"
              @click="activityOnlyColumn = !activityOnlyColumn"
            >
              僅當前列
            </button>
          </div>
          <article
            v-for="item in activity"
            :key="item.id || `${item.lexemeId}:${item.columnId}:${item.version}`"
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
              {{ faanJyutDisplayValue(item.previousValue, '空白') }} → {{ faanJyutDisplayValue(item.value, '空白') }}
            </button>
          </article>
          <button
            v-if="activityHasMore"
            type="button"
            class="link mt-2"
            :disabled="loadingMoreActivity"
            @click="loadMoreActivity"
          >
            {{ loadingMoreActivity ? '載入中…' : '載入更多修改' }}
          </button>
          <p v-if="!activity.length" class="muted">沒有近期修改</p>
        </template>

        <template v-else-if="tab === 'trash'">
          <article v-for="row in trash" :key="row.id" class="record">
            <div>
              {{ row.representativeChar?.display || row.sourceKey || row.id }} ·
              {{ row.definitionRaw || '—' }}
            </div>
            <div v-if="row.archive" class="meta">
              {{ row.archive.reason }} · {{ row.archive.userDisplay || '未記錄操作人' }}
              <span v-if="row.archive.createdAt"> · {{ formatFaanJyutDateTime(row.archive.createdAt) }}</span>
              <span v-if="!row.archive.canRestore"> · 不可單獨還原</span>
            </div>
            <button
              v-if="canRestoreRow && row.archive?.canRestore !== false"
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
    </div>
  </aside>
</template>

<script setup lang="ts">
import type { WorkspaceColumn, WorkspaceRow } from '~/types/faanjyut-workspace'
import type { FaanJyutLexemeDetail } from '~/types/faanjyut'
import { resolveFaanjyutColumnMeta } from '~shared/faanjyut-groups'
import { parseFaanjyutSenses } from '~shared/faanjyut-senses'
import {
  extractFaanJyutError,
  faanJyutCellDisplayText,
  faanJyutDisplayValue,
  faanJyutHistoryActorLabel,
  formatFaanJyutDateTime,
} from '~/utils/faanjyutFormat'
import { getColumnSwatchStyle } from '~/utils/faanjyutColor'
import { diffStrings } from '~/utils/faanjyutDiff'

type PanelTab = 'activity' | 'history' | 'comments' | 'detail' | 'phonetics' | 'trash'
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
  previousState?: string
  state?: string
  id: string
  value: string
  previousValue: string
  version: number
  userId: string
  userDisplay?: string
  createdAt: string
}
interface Activity {
  previousValue?: string
  id?: string
  lexemeId: string
  columnId: string
  value: unknown
  version: number
  userId: string
  userDisplay?: string
  createdAt: string
}
interface RowHistory {
  _id: string
  sourceLabel: string
  targetLabel?: string
  userDisplay: string
  action: string
  sourceId: string
  targetId: string
  createdAt: string
  undoneAt?: string
}

const COMMENTS_PAGE_SIZE = 200
const TRASH_PAGE_SIZE = 50
const ACTIVITY_PAGE_SIZE = 60

const props = defineProps<{
  open: boolean
  tab: PanelTab
  target?: Target | null
  targetLexemeLabel?: string
  columns: WorkspaceColumn[]
  writeEnabled?: boolean
  commentEvent?: { seq: number; lexemeId: string; columnId?: string } | null
  isDark?: boolean
}>()

const emit = defineEmits<{
  'update:open': [boolean]
  'update:tab': [PanelTab]
  navigate: [{ lexemeId: string; columnId: string }]
  changed: [lexemeId: string, columnId?: string]
  restore: [
    {
      target: { lexemeId: string; columnId: string }
      value: string
      expectedVersion: number
      restoreNull?: boolean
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

const visibleTabs: Array<{ id: PanelTab; label: string }> = [
  { id: 'detail', label: '詳情' },
  { id: 'comments', label: '批註' },
  { id: 'history', label: '歷史' },
  { id: 'activity', label: '修改' },
  { id: 'phonetics', label: '音系' },
  { id: 'trash', label: '回收站' },
]

const targetColumn = computed(() =>
  props.columns.find((c) => c.id === props.target?.columnId),
)

const targetColSwatch = computed(() =>
  targetColumn.value
    ? getColumnSwatchStyle(targetColumn.value, !!props.isDark)
    : {},
)

const loading = ref(false)
const submitting = ref(false)
const loadingMoreComments = ref(false)
const loadingMoreTrash = ref(false)
const loadingMoreActivity = ref(false)
const error = ref('')
const route = useRoute()
const rowDiscussion = ref(false)
const discussion = computed(() => ({
  lexemeId: props.target?.lexemeId,
  columnId: rowDiscussion.value ? undefined : props.target?.columnId || undefined,
}))
const focusId = computed(() => typeof route.query.comment === 'string' ? route.query.comment : undefined)
const commentTotal = ref(0)
const unresolvedCount = ref(0)
const focused = ref<Comment | null>(null)
const drafts = reactive(new Map<string, string>())
const replyTargets = reactive(new Map<string, string>())
const threadKey = computed(() => JSON.stringify([user.value?.id, discussion.value.lexemeId, discussion.value.columnId]))
const replyTo = computed({
  get: () => replyTargets.get(threadKey.value) ?? null,
  set: (id: string | null) => {
    if (id) replyTargets.set(threadKey.value, id)
    else replyTargets.delete(threadKey.value)
  },
})
const bodyKey = computed(() => threadKey.value + (replyTo.value || ''))
const commentBody = computed({
  get: () => drafts.get(bodyKey.value) ?? '',
  set: (body: string) => {
    if (body) drafts.set(bodyKey.value, body)
    else drafts.delete(bodyKey.value)
  },
})
const perPerson = ref(false)
const restoreBefore = ref(false)
const moreHistory = ref(false)
const historyBusy = ref(false)
const commentFilter = ref<'unresolved' | 'all'>('all')
const activityOnlyOthers = ref(false)
const activityOnlyColumn = ref(false)
const activityHasMore = ref(false)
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
const commentTextarea = ref<HTMLTextAreaElement>()

const detailSenses = computed(() =>
  detail.value?.header.definitionRaw
    ? parseFaanjyutSenses(detail.value.header.definitionRaw).senses
    : [],
)
const filteredComments = computed(() => focused.value
  ? [focused.value, ...comments.value.filter(c => c.id !== focused.value?.id)]
  : comments.value)
const timeline = computed(() => [...history.value, ...rowHistory.value]
  .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)))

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

const latestSplit = computed(() =>
  rowHistory.value.find((item) => item.action === 'split' && !item.undoneAt),
)
const commentById = computed(
  () => new Map(filteredComments.value.map((c) => [c.id, c])),
)

let request = 0

function resetData() {
  comments.value = []
  hasMoreComments.value = false
  history.value = []
  rowHistory.value = []
  activity.value = []
  activityLabels.value = {}
  activityHasMore.value = false
  trash.value = []
  trashIds.value = []
  detail.value = null
  confirmRestoreId.value = null
}

function pronSwatchStyle(style: Record<string, unknown> | null) {
  if (!style) return {}
  return getColumnSwatchStyle(
    { id: '', label: '', sourceRole: 'domestic', canEdit: false, style: style as any },
    !!props.isDark,
  )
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

async function resolveActivityLabels(items: Activity[], reqId: number) {
  const ids = [...new Set(items.map((item) => item.lexemeId))]
    .filter((id) => !activityLabels.value[id])
    .slice(0, 120)
  if (!ids.length) return
  try {
    const w = await $fetch<{ data: { rows: WorkspaceRow[] } }>(
      '/api/faanjyut/window',
      { method: 'POST', body: { ids, columnIds: [] } },
    )
    if (reqId === request) {
      activityLabels.value = {
        ...activityLabels.value,
        ...Object.fromEntries(
          w.data.rows.map((row) => [
            row.id,
            row.representativeChar?.display ||
              row.representativeChar?.raw ||
              row.sourceKey ||
              row.id,
          ]),
        ),
      }
    }
  } catch {}
}

async function load() {
  const current = ++request
  resetData()
  loading.value = false
  error.value = ''
  moreHistory.value = false
  focused.value = null
  if (!props.open || props.tab === 'phonetics') return
  loading.value = true
  try {
    const query = {
      lexemeId: props.target?.lexemeId,
      columnId: props.target?.columnId || undefined,
    }
    if (props.tab === 'comments' && query.lexemeId) {
      await fetchComments(current)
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
        moreHistory.value = history.value.length === 100
        rowHistory.value = rows.data.history
      }
    } else if (props.tab === 'activity') {
      const r = await $fetch<{ data: { activity: Activity[]; hasMore?: boolean } }>(
        '/api/faanjyut/activity',
        {
          query: {
            skip: 0,
            limit: ACTIVITY_PAGE_SIZE,
            perPerson: perPerson.value ? 'true' : undefined,
          onlyOthers: activityOnlyOthers.value ? 'true' : undefined,
            columnId:
              activityOnlyColumn.value && query.columnId
                ? query.columnId
                : undefined,
          },
        },
      )
      if (current !== request) return
      activity.value = r.data.activity
      activityHasMore.value = !!r.data.hasMore
      await resolveActivityLabels(r.data.activity, current)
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

async function loadMoreActivity() {
  if (loadingMoreActivity.value || !activityHasMore.value) return
  const current = request
  loadingMoreActivity.value = true
  try {
    const r = await $fetch<{ data: { activity: Activity[]; hasMore?: boolean } }>(
      '/api/faanjyut/activity',
      {
        query: {
          skip: activity.value.length,
          limit: ACTIVITY_PAGE_SIZE,
          perPerson: perPerson.value ? 'true' : undefined,
          onlyOthers: activityOnlyOthers.value ? 'true' : undefined,
          columnId:
            activityOnlyColumn.value && props.target?.columnId
              ? props.target.columnId
              : undefined,
        },
      },
    )
    if (current !== request) return
    activity.value = [...activity.value, ...r.data.activity]
    activityHasMore.value = !!r.data.hasMore
    await resolveActivityLabels(r.data.activity, current)
  } catch (e: unknown) {
    if (current === request) error.value = extractFaanJyutError(e, '載入失敗')
  } finally {
    loadingMoreActivity.value = false
  }
}

async function fetchComments(current: number) {
  const skip = comments.value.length
  const unresolved = commentFilter.value === 'unresolved'
  const { data } = await $fetch<{ data: {
    comments: Comment[]; total: number; unresolvedCount: number; focused: Comment | null
  } }>('/api/faanjyut/comments', {
    query: {
      ...discussion.value, limit: COMMENTS_PAGE_SIZE, skip,
      unresolved: unresolved ? 'true' : undefined, focus: focusId.value,
    },
  })
  if (current !== request) return
  comments.value.push(...data.comments)
  commentTotal.value = data.total
  unresolvedCount.value = data.unresolvedCount
  focused.value = data.focused
  hasMoreComments.value = comments.value.length < (unresolved ? data.unresolvedCount : data.total)
}

async function loadMoreComments() {
  if (!props.target?.lexemeId || loadingMoreComments.value) return
  const current = request
  loadingMoreComments.value = true
  try {
    await fetchComments(current)
  } catch (e) {
    if (current === request) error.value = extractFaanJyutError(e, '載入失敗')
  } finally {
    loadingMoreComments.value = false
  }
}

async function loadOlderHistory() {
  const current = request
  historyBusy.value = true
  try {
    const { data } = await $fetch<{ data: { history: History[] } }>('/api/faanjyut/history', {
      query: { ...props.target, skip: history.value.length },
    })
    if (current !== request) return
    history.value.push(...data.history)
    moreHistory.value = data.history.length === 100
  } catch (e) {
    if (current === request) error.value = extractFaanJyutError(e, '載入失敗')
  } finally {
    historyBusy.value = false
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

watch(() => props.target?.columnId, () => { rowDiscussion.value = false })
watch(() => {
  if (!props.open) return ''
  const { tab, target } = props
  if (tab === 'activity') return tab + (activityOnlyColumn.value ? target?.columnId : '')
  if (tab === 'trash' || tab === 'phonetics') return tab
  if (tab === 'detail') return tab + target?.lexemeId
  if (tab === 'comments') return tab + threadKey.value + commentFilter.value + focusId.value
  return tab + target?.lexemeId + target?.columnId
}, () => void load(), { immediate: true })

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
    if (discussion.value.columnId !== evt.columnId) return
    void load()
  },
)

function startReply(commentId: string) {
  replyTo.value = commentId
  void nextTick(() => {
    commentTextarea.value?.scrollIntoView({ block: 'nearest' })
    commentTextarea.value?.focus()
  })
}

function onCommentKeydown(event: KeyboardEvent) {
  if (!event.isComposing && (event.ctrlKey || event.metaKey) && event.key === 'Enter' && commentBody.value) {
    event.preventDefault()
    void submitComment()
  }
}

async function submitComment() {
  const target = discussion.value
  if (submitting.value || !props.writeEnabled || !target.lexemeId || !commentBody.value.trim()) return
  const key = bodyKey.value
  const thread = threadKey.value
  const body = commentBody.value
  const parentId = replyTo.value
  submitting.value = true
  error.value = ''
  try {
    await $fetch('/api/faanjyut/comments', {
      method: 'POST',
      body: { ...target, body, parentId: parentId || undefined },
    })
    if (drafts.get(key) === body) drafts.delete(key)
    if (replyTargets.get(thread) === parentId) replyTargets.delete(thread)
    if (bodyKey.value === thread && props.tab === 'comments') await load()
    emit('changed', target.lexemeId, target.columnId || undefined)
  } catch (e: unknown) {
    error.value = extractFaanJyutError(e, '發表失敗')
  } finally {
    submitting.value = false
  }
}

function restoreLabel(item: History) {
  const state = restoreBefore.value ? item.previousState : item.state
  return faanJyutDisplayValue(restoreBefore.value ? item.previousValue : item.value, state === 'null' ? '未填' : '已清空')
}

function confirmRestore(item: History) {
  confirmRestoreId.value = null
  if (!props.target?.columnId || !history.value[0]) return
  emit('restore', {
    target: {
      lexemeId: props.target.lexemeId,
      columnId: props.target.columnId,
    },
    value: (restoreBefore.value ? item.previousValue : item.value) ?? '',
    restoreNull: (restoreBefore.value ? item.previousState : item.state) === 'null',
    expectedVersion: history.value[0].version,
  })
}

async function setCommentStatus(comment: Comment) {
  const target = discussion.value
  error.value = ''
  try {
    await $fetch('/api/faanjyut/comments', {
      method: 'PATCH',
      body: {
        id: comment.id,
        action: comment.isResolved ? 'reopen' : 'resolve',
        ...target,
      },
    })
    if (target.lexemeId) emit('changed', target.lexemeId, target.columnId)
    if (props.tab === 'comments' && target === discussion.value) await load()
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
        move: '移動詞條',
        delete: '刪除詞條',
        restore: '還原詞條',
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
.focused, .pron-row:focus-visible { outline: 2px solid var(--jc-accent); outline-offset: -2px; }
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
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 10px;
}
.filter-strip {
  display: flex;
  gap: 4px;
  margin-bottom: 8px;
}
.mini-pill {
  border: 1px solid var(--fj-border);
  padding: 2px 7px;
  font-size: 11px;
  cursor: pointer;
}
.mini-pill.active {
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
.sense-list {
  display: grid;
  gap: 4px;
  margin: 8px 0;
}
.sense-row {
  display: flex;
  gap: 4px;
}
.sense-idx {
  font-weight: 700;
  color: var(--jc-accent);
}
.definition {
  white-space: pre-wrap;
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
.pron-row {
  cursor: pointer;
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
.link {
  color: var(--jc-accent);
  cursor: pointer;
}
.link + .link {
  margin-left: 0.6rem;
}
.muted,
.meta {
  color: var(--fj-muted);
  font-size: 11px;
}
.reply-ref {
  color: var(--fj-muted);
  font-size: 11px;
  border-left: 2px solid var(--fj-border);
  padding-left: 6px;
  margin-bottom: 3px;
}
.diff-line {
  margin: 3px 0;
  word-break: break-all;
}
.diff-del {
  background: var(--fj-del-bg);
  color: var(--fj-del-fg);
  text-decoration: line-through;
  padding: 0 2px;
}
.diff-add {
  background: var(--fj-add-bg);
  color: var(--fj-add-fg);
  text-decoration: none;
  padding: 0 2px;
}
.confirm-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
}
.error {
  color: var(--fj-danger);
}
.record {
  padding: 8px 0;
  border-bottom: 1px solid var(--fj-hairline);
  white-space: pre-wrap;
}
.reply {
  margin-left: 14px;
}
.comment-form {
  display: grid;
  gap: 6px;
  margin-top: 10px;
}
.comment-form textarea {
  width: 100%;
  padding: 6px;
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
}
.comment-form button {
  justify-self: end;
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
</style>
