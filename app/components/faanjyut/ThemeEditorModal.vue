<template>
  <UModal :open="open" title="編輯詞場分類" @update:open="close">
    <template #content>
      <div class="dialog">
        <header>
          <h2>編輯詞場分類</h2>
          <button
            type="button"
            class="close-btn"
            aria-label="關閉"
            :disabled="saving"
            @click="close(false)"
          >
            ×
          </button>
        </header>
        <p v-if="loading">載入中…</p>
        <template v-else-if="lease">
          <p v-if="restoreNotice" class="draft">{{ restoreNotice }}</p>
          <div v-if="savedDraft" class="draft">
            有未儲存的分類草稿。
            <button type="button" class="link" @click="restoreDraft">載入草稿</button>
            <button type="button" class="link" @click="discardDraft">捨棄</button>
          </div>

          <div class="quick-search">
            <label>
              關鍵字快搜三級詞場
              <input
                v-model="pathSearch"
                class="field"
                placeholder="輸入任意關鍵字直選完整路徑，如：親屬、氣象…"
              />
            </label>
            <div v-if="matchedPaths.length" class="path-results">
              <button
                v-for="p in matchedPaths"
                :key="p.l3"
                type="button"
                class="path-item"
                @click="pickPath(p)"
              >
                {{ p.l1 }} › {{ p.l2 }} › {{ p.l3 }}
              </button>
            </div>
          </div>

          <label>
            大類
            <select v-model="values.DI" class="field" @change="changeTop">
              <option value="">選擇大類</option>
              <option
                v-if="values.DI && !topOptions.some((o) => o.value === values.DI)"
                :value="values.DI"
              >
                {{ values.DI }}
              </option>
              <option v-for="option in topOptions" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </select>
          </label>
          <label>
            中類
            <select
              v-model="values.DJ"
              class="field"
              :disabled="!values.DI"
              @change="changeMid"
            >
              <option value="">選擇中類</option>
              <option
                v-if="values.DJ && !midOptions.some((o) => o.value === values.DJ)"
                :value="values.DJ"
              >
                {{ values.DJ }}
              </option>
              <option v-for="option in midOptions" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </select>
          </label>
          <label>
            小類
            <select v-model="values.DK" class="field" :disabled="!values.DJ">
              <option value="">選擇小類</option>
              <option
                v-if="values.DK && !leafOptions.some((o) => o.value === values.DK)"
                :value="values.DK"
              >
                {{ values.DK }}
              </option>
              <option v-for="option in leafOptions" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </select>
          </label>
          <p v-if="!valid" class="error">分類層級不一致，請調整後儲存。</p>
        </template>
        <p v-if="error" class="error">
          {{ error }}
          <button v-if="!lease" type="button" class="link" @click="acquire">重試</button>
        </p>
        <footer>
          <UButton color="neutral" variant="soft" :disabled="saving" @click="close(false)">
            取消
          </UButton>
          <UButton :loading="saving" :disabled="!lease || !valid" @click="save">
            儲存
          </UButton>
        </footer>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type {
  WorkspaceCellChange,
  WorkspaceColumn,
  WorkspaceThemeOption,
} from '~/types/faanjyut-workspace'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'

type ThemeValues = { DI: string; DJ: string; DK: string }
type Lease = {
  tokens: ThemeValues
  baseVersions: { DI: number; DJ: number; DK: number }
  values: ThemeValues
  expiresAt: string
}

const props = defineProps<{
  open: boolean
  lexemeId: string | null
  columns: WorkspaceColumn[]
  sessionId: string
  loadOptions: () => Promise<WorkspaceThemeOption[]>
  restore?: { columnId: string; value: string; expectedVersion: number } | null
}>()

const emit = defineEmits<{ 'update:open': [boolean]; saved: [WorkspaceCellChange[]] }>()

const { user } = useAuth()
const lease = ref<Lease | null>(null)
const options = shallowRef<WorkspaceThemeOption[]>([])
const values = reactive<ThemeValues>({ DI: '', DJ: '', DK: '' })
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const savedDraft = ref<ThemeValues | null>(null)
const restoreNotice = ref('')
const pathSearch = ref('')

const draftKey = computed(() =>
  user.value?.id && props.lexemeId
    ? `faanjyut:theme-draft:${user.value.id}:${props.lexemeId}`
    : null,
)

let trackingDraft = false
let mutationId: string | null = null
let renewal: ReturnType<typeof setInterval> | null = null
let generation = 0

function stopRenewal() {
  if (renewal) clearInterval(renewal)
  renewal = null
}

const topOptions = computed(() => options.value.filter((o) => o.level === 1))
const midOptions = computed(() =>
  options.value.filter((o) => o.level === 2 && o.parentValue === values.DI),
)
const leafOptions = computed(() =>
  options.value.filter((o) => o.level === 3 && o.parentValue === values.DJ),
)

const allLeafPaths = computed(() => {
  const midMap = new Map<string, WorkspaceThemeOption>()
  for (const o of options.value) {
    if (o.level === 2) midMap.set(o.value, o)
  }
  const list: Array<{ l1: string; l2: string; l3: string }> = []
  for (const o of options.value) {
    if (o.level !== 3 || !o.parentValue) continue
    const mid = midMap.get(o.parentValue)
    if (!mid?.parentValue) continue
    list.push({ l1: mid.parentValue, l2: mid.value, l3: o.value })
  }
  return list
})

const matchedPaths = computed(() => {
  const q = pathSearch.value.trim().toLowerCase()
  if (!q) return []
  return allLeafPaths.value
    .filter(
      (p) =>
        p.l1.toLowerCase().includes(q) ||
        p.l2.toLowerCase().includes(q) ||
        p.l3.toLowerCase().includes(q),
    )
    .slice(0, 12)
})

const valid = computed(
  () =>
    (!values.DI || topOptions.value.some((o) => o.value === values.DI)) &&
    (!values.DJ || midOptions.value.some((o) => o.value === values.DJ)) &&
    (!values.DK || leafOptions.value.some((o) => o.value === values.DK)),
)

function pickPath(p: { l1: string; l2: string; l3: string }) {
  values.DI = p.l1
  values.DJ = p.l2
  values.DK = p.l3
  pathSearch.value = ''
}

function releaseKeepalive(targetLexemeId: string, held: Lease) {
  if (typeof fetch !== 'function' || !props.sessionId) return
  void fetch('/api/faanjyut/theme', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'release',
      lexemeId: targetLexemeId,
      sessionId: props.sessionId,
      tokens: held.tokens,
    }),
    keepalive: true,
    credentials: 'same-origin',
  }).catch(() => {})
}

function onPageHide() {
  if (lease.value && props.lexemeId) {
    releaseKeepalive(props.lexemeId, lease.value)
  }
}

watch(
  () => [props.open, props.lexemeId] as const,
  ([open, id], previous) => {
    generation++
    pathSearch.value = ''
    if (lease.value && previous?.[1] && (!open || id !== previous[1])) {
      const held = lease.value
      lease.value = null
      stopRenewal()
      void $fetch('/api/faanjyut/theme', {
        method: 'POST',
        body: {
          action: 'release',
          lexemeId: previous[1],
          sessionId: props.sessionId,
          tokens: held.tokens,
        },
      }).catch(() => {})
    }
    if (open) void acquire()
  },
)

async function acquire() {
  if (!props.lexemeId) return
  const lexemeId = props.lexemeId
  const current = ++generation
  loading.value = true
  error.value = ''
  restoreNotice.value = ''
  lease.value = null
  savedDraft.value = null
  trackingDraft = false
  try {
    const tree = await props.loadOptions()
    if (current !== generation) return
    options.value = tree
    const result = await $fetch<{ data: Lease }>('/api/faanjyut/theme', {
      method: 'POST',
      body: { action: 'acquire', lexemeId, sessionId: props.sessionId },
    })
    if (current !== generation || !props.open || props.lexemeId !== lexemeId) {
      await $fetch('/api/faanjyut/theme', {
        method: 'POST',
        body: {
          action: 'release',
          lexemeId,
          sessionId: props.sessionId,
          tokens: result.data.tokens,
        },
      }).catch(() => {})
      return
    }
    lease.value = result.data
    Object.assign(values, result.data.values)
    if (props.restore) {
      const key = props.columns.find(
        (column) => column.id === props.restore!.columnId,
      )?.sourceColumnLetter
      if (key !== 'DI' && key !== 'DJ' && key !== 'DK') {
        error.value = '找不到要還原的分類欄位。'
      } else if (
        result.data.baseVersions[key] !== props.restore.expectedVersion
      ) {
        error.value = '此分類已有後續修改，請重新查看歷史；目前值已保留。'
      } else {
        values[key] = props.restore.value
        restoreNotice.value = '已填入歷史值，請檢查三級分類後儲存。'
      }
    }
    if (draftKey.value) {
      try {
        const raw = localStorage.getItem(draftKey.value)
        const parsed = raw ? JSON.parse(raw) : null
        savedDraft.value =
          parsed &&
          typeof parsed.DI === 'string' &&
          typeof parsed.DJ === 'string' &&
          typeof parsed.DK === 'string'
            ? (parsed as ThemeValues)
            : null
      } catch {
        try {
          localStorage.removeItem(draftKey.value)
        } catch {}
        savedDraft.value = null
      }
    }
    await nextTick()
    if (current !== generation) return
    trackingDraft = true
    stopRenewal()
    renewal = setInterval(renew, 15000)
  } catch (e: unknown) {
    if (current === generation) {
      error.value = extractFaanJyutError(e, '載入分類失敗')
    }
  } finally {
    if (current === generation) loading.value = false
  }
}

function changeTop() {
  values.DJ = ''
  values.DK = ''
}

function changeMid() {
  values.DK = ''
}

watch(
  values,
  () => {
    mutationId = null
    if (trackingDraft && props.open && draftKey.value) {
      try {
        localStorage.setItem(draftKey.value, JSON.stringify({ ...values }))
      } catch {}
    }
  },
  { deep: true, flush: 'sync' },
)

function restoreDraft() {
  if (savedDraft.value) Object.assign(values, savedDraft.value)
  savedDraft.value = null
}

function discardDraft() {
  if (draftKey.value) {
    try {
      localStorage.removeItem(draftKey.value)
    } catch {}
  }
  savedDraft.value = null
}

async function renew() {
  const held = lease.value
  if (!held || !props.lexemeId) return
  try {
    const { data } = await $fetch<{ data: Pick<Lease, 'expiresAt'> }>('/api/faanjyut/theme', {
      method: 'POST',
      body: {
        action: 'renew',
        lexemeId: props.lexemeId,
        sessionId: props.sessionId,
        tokens: held.tokens,
      },
    })
    held.expiresAt = data.expiresAt
  } catch (e: unknown) {
    if (lease.value !== held) return
    stopRenewal()
    lease.value = null
    error.value = extractFaanJyutError(e, '編輯權已失效，請重新載入')
  }
}

async function close(open: boolean, force = false) {
  if (!open && saving.value && !force) return
  if (!open) {
    generation++
    stopRenewal()
  }
  if (!open && lease.value && props.lexemeId) {
    const held = lease.value
    const lexemeId = props.lexemeId
    lease.value = null
    try {
      await $fetch('/api/faanjyut/theme', {
        method: 'POST',
        body: {
          action: 'release',
          lexemeId,
          sessionId: props.sessionId,
          tokens: held.tokens,
        },
      })
    } catch {}
  }
  emit('update:open', open)
}

onMounted(() => {
  if (typeof window !== 'undefined') window.addEventListener('pagehide', onPageHide)
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('pagehide', onPageHide)
  stopRenewal()
  if (lease.value && props.lexemeId) {
    const held = lease.value
    lease.value = null
    void $fetch('/api/faanjyut/theme', {
      method: 'POST',
      body: {
        action: 'release',
        lexemeId: props.lexemeId,
        sessionId: props.sessionId,
        tokens: held.tokens,
      },
    }).catch(() => {})
  }
})

async function save() {
  if (!lease.value || !props.lexemeId || !valid.value) return
  const lexemeId = props.lexemeId
  stopRenewal()
  saving.value = true
  error.value = ''
  const held = lease.value
  try {
    mutationId ??= crypto.randomUUID()
    const { data } = await $fetch<{
      data: { values: ThemeValues; versions: Lease['baseVersions'] }
    }>('/api/faanjyut/theme', {
      method: 'POST',
      body: {
        action: 'save',
        lexemeId,
        sessionId: props.sessionId,
        tokens: held.tokens,
        baseVersions: held.baseVersions,
        values: { ...values },
        mutationId,
      },
    })
    trackingDraft = false
    if (draftKey.value) {
      try {
        localStorage.removeItem(draftKey.value)
      } catch {}
    }
    savedDraft.value = null
    mutationId = null
    const changes: WorkspaceCellChange[] = []
    for (const key of ['DI', 'DJ', 'DK'] as const) {
      const column = props.columns.find((item) => item.sourceColumnLetter === key)
      if (column && data.versions[key] !== held.baseVersions[key]) {
        changes.push({ lexemeId, columnId: column.id, value: data.values[key], version: data.versions[key] })
      }
    }
    emit('saved', changes)
    await close(false, true)
  } catch (e: any) {
    error.value = extractFaanJyutError(e, '儲存失敗')
    const status = e?.statusCode ?? e?.status ?? e?.response?.status
    if (status === 409) {
      lease.value = null
      void $fetch('/api/faanjyut/theme', {
        method: 'POST',
        body: {
          action: 'release',
          lexemeId: props.lexemeId,
          sessionId: props.sessionId,
          tokens: held.tokens,
        },
      }).catch(() => {})
    } else if (lease.value) {
      renewal = setInterval(renew, 15000)
    }
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.dialog {
  background: var(--jc-canvas);
  color: var(--jc-ink);
  padding: 14px;
  display: grid;
  gap: 10px;
  width: min(460px, 95vw);
}
:global(.dark) .dialog {
  background: var(--jc-dark-surface);
  color: #f8fafc;
}
.dialog header,
.dialog footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.dialog h2 {
  font-size: 16px;
  font-weight: 700;
}
.close-btn {
  font-size: 20px;
  cursor: pointer;
}
.dialog label {
  display: grid;
  gap: 4px;
  font-size: 12px;
}
.quick-search {
  position: relative;
}
.path-results {
  max-height: 160px;
  overflow: auto;
  border: 1px solid var(--jc-border);
  margin-top: 4px;
}
.path-item {
  width: 100%;
  text-align: left;
  padding: 5px 8px;
  font-size: 12px;
  border-bottom: 1px solid var(--jc-hairline);
  cursor: pointer;
}
.path-item:hover {
  background: var(--jc-accent-soft);
  color: var(--jc-accent);
}
.field {
  border: 1px solid var(--jc-border);
  background: var(--jc-canvas-soft);
  color: inherit;
  padding: 5px 8px;
  font-size: 13px;
}
:global(.dark) .field {
  border-color: var(--jc-dark-border);
  background: var(--jc-dark-bg);
}
.dialog footer {
  justify-content: flex-end;
  gap: 8px;
}
.error {
  color: #dc2626;
  font-size: 12px;
}
:global(.dark) .error {
  color: #f87171;
}
.draft {
  font-size: 12px;
}
.link {
  color: var(--jc-accent);
  margin-left: 6px;
  cursor: pointer;
}
</style>
