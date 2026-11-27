<template>
  <UModal :open="open" title="編輯分類" @update:open="close">
    <template #content>
      <div class="dialog">
        <header>
          <h2>編輯分類</h2>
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
            <button type="button" class="link" @click="restoreDraft">
              載入草稿
            </button>
            <button type="button" class="link" @click="discardDraft">
              捨棄
            </button>
          </div>
          <label>
            大類
            <select v-model="values.DI" class="field" @change="changeTop">
              <option value="">選擇大類</option>
              <option
                v-if="
                  values.DI && !topOptions.some((o) => o.value === values.DI)
                "
                :value="values.DI"
              >
                {{ values.DI }}
              </option>
              <option
                v-for="option in topOptions"
                :key="option.value"
                :value="option.value"
              >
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
                v-if="
                  values.DJ && !midOptions.some((o) => o.value === values.DJ)
                "
                :value="values.DJ"
              >
                {{ values.DJ }}
              </option>
              <option
                v-for="option in midOptions"
                :key="option.value"
                :value="option.value"
              >
                {{ option.label }}
              </option>
            </select>
          </label>
          <label>
            小類
            <select
              v-model="values.DK"
              class="field"
              :disabled="!values.DJ"
            >
              <option value="">選擇小類</option>
              <option
                v-if="
                  values.DK && !leafOptions.some((o) => o.value === values.DK)
                "
                :value="values.DK"
              >
                {{ values.DK }}
              </option>
              <option
                v-for="option in leafOptions"
                :key="option.value"
                :value="option.value"
              >
                {{ option.label }}
              </option>
            </select>
          </label>
          <p v-if="!valid" class="error">分類層級不一致，請調整後儲存。</p>
        </template>
        <p v-if="error" class="error">
          {{ error }}
          <button v-if="!lease" type="button" class="link" @click="acquire">
            重試
          </button>
        </p>
        <footer>
          <UButton
            color="neutral"
            variant="soft"
            :disabled="saving"
            @click="close(false)"
          >取消</UButton>
          <UButton :loading="saving" :disabled="!lease || !valid" @click="save">
            儲存
          </UButton>
        </footer>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { WorkspaceCellChange, WorkspaceColumn, WorkspaceThemeOption } from '~/types/faanjyut-workspace'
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
const valid = computed(
  () =>
    (!values.DI || topOptions.value.some((o) => o.value === values.DI)) &&
    (!values.DJ || midOptions.value.some((o) => o.value === values.DJ)) &&
    (!values.DK || leafOptions.value.some((o) => o.value === values.DK)),
)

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
  background: var(--ui-bg);
  color: var(--ui-text);
  padding: 1rem;
  display: grid;
  gap: 0.8rem;
  width: min(440px, 95vw);
}
.dialog header,
.dialog footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.dialog h2 {
  font-size: 1.1rem;
  font-weight: 600;
}
.close-btn {
  font-size: 1.25rem;
  cursor: pointer;
}
.dialog label {
  display: grid;
  gap: 0.25rem;
  font-size: 0.85rem;
}
.field {
  border: 1px solid var(--ui-border);
  background: var(--ui-bg);
  color: inherit;
  padding: 0.4rem;
}
.field:focus-visible,
.close-btn:focus-visible,
.link:focus-visible {
  outline: 2px solid var(--jc-accent);
  outline-offset: 1px;
}
.dialog footer {
  justify-content: flex-end;
  gap: 0.5rem;
}
.error {
  color: #dc2626;
}
:global(.dark) .error {
  color: #f87171;
}
.draft {
  font-size: 0.85rem;
}
.link {
  color: var(--jc-accent);
  margin-left: 0.4rem;
  cursor: pointer;
}
</style>
