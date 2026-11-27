<template>
  <UModal :open="open" title="新建詞條" @update:open="close">
    <template #content>
      <UCard
        class="jc-modal-card w-full max-w-2xl max-h-[90vh] flex flex-col rounded-none [&>*]:rounded-none"
      >
        <template #header>
          <div class="flex items-center justify-between gap-3">
            <div class="min-w-0">
              <h3
                class="text-lg font-semibold text-gray-900 dark:text-white truncate"
              >
                新建詞條
              </h3>
              <p class="text-xs text-gray-500 dark:text-gray-400 truncate">
                生成
                <span class="jc-mono">JC-</span>
                開頭的詞條鍵（草稿），矩陣與詳情立即可見、可被搜索
              </p>
            </div>
            <UButton
              color="neutral"
              variant="ghost"
              size="sm"
              icon="i-heroicons-x-mark"
              aria-label="關閉"
              :disabled="saving"
              @click="close(false)"
            />
          </div>
        </template>

        <div class="flex-1 min-h-0 overflow-y-auto px-4 pb-4">
          <div
            v-if="errorMessage"
            class="mb-4 rounded-lg border border-red-200 dark:border-red-800 bg-red-50/60 dark:bg-red-900/20 px-3 py-2 text-sm text-red-700 dark:text-red-300"
          >
            {{ errorMessage }}
          </div>

          <div class="space-y-4">
            <div>
              <label
                class="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1"
              >
                釋義<span class="text-red-500">*</span>
              </label>
              <UTextarea
                v-model="definitionRaw"
                size="sm"
                :rows="3"
                placeholder="輸入詞條釋義..."
              />
              <p
                v-if="!definitionRaw.trim()"
                class="text-xs text-amber-600 mt-1"
              >
                請填寫釋義
              </p>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label
                  class="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1"
                >綜合音（可選）</label>
                <UInput
                  v-model="compositePronunciation"
                  size="sm"
                  placeholder="例如：keoi5"
                />
              </div>
              <div>
                <label
                  class="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1"
                >代表字（可選）</label>
                <UInput
                  v-model="representativeChar"
                  size="sm"
                  placeholder="例如：佢"
                />
              </div>
            </div>

            <div>
              <div class="flex items-center justify-between gap-2 mb-1">
                <label
                  class="block text-xs font-medium text-gray-600 dark:text-gray-400"
                >
                  初始方音格<span class="text-red-500">*</span>
                  <span class="text-[11px] text-gray-400">
                    （{{ initialCells.length }}/{{ MAX_INITIAL_CELLS }}，限你擁有編輯權限的方言列）
                  </span>
                </label>
                <UButton
                  size="xs"
                  color="neutral"
                  variant="soft"
                  icon="i-heroicons-plus"
                  :disabled="initialCells.length >= MAX_INITIAL_CELLS"
                  @click="addCellRow"
                >
                  添加一格
                </UButton>
              </div>
              <div
                v-if="initialCells.length === 0"
                class="rounded-lg border border-dashed border-gray-300 dark:border-gray-600 px-3 py-3 text-center text-xs text-gray-400"
              >
                請至少添加一個初始方音格
              </div>
              <div v-else class="space-y-2">
                <div
                  v-for="(cell, index) in initialCells"
                  :key="index"
                  class="flex items-center gap-2"
                >
                  <USelectMenu
                    :model-value="cell.dialectId ?? undefined"
                    :items="editableColumnOptions"
                    value-key="value"
                    size="sm"
                    :search-input="{ placeholder: '搜尋方言...' }"
                    placeholder="選擇方言"
                    class="w-44 shrink-0"
                    @update:model-value="cell.dialectId = $event ?? null"
                  />
                  <UInput
                    v-model="cell.raw"
                    size="sm"
                    placeholder="方音（例如：keoi5）"
                    class="flex-1 min-w-0"
                  />
                  <UButton
                    size="xs"
                    color="error"
                    variant="ghost"
                    icon="i-heroicons-trash"
                    aria-label="刪除該格"
                    title="刪除該格"
                    :disabled="initialCells.length <= 1"
                    @click="removeCellRow(index)"
                  />
                </div>
                <p v-if="cellValidation" class="text-xs text-amber-600">
                  {{ cellValidation }}
                </p>
              </div>
            </div>

            <div>
              <label
                class="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1"
              >備註（可選）</label>
              <UTextarea
                v-model="note"
                size="sm"
                :rows="2"
                placeholder="補充說明..."
              />
            </div>
          </div>
        </div>

        <template #footer>
          <div class="flex items-center justify-end gap-2 w-full">
            <UButton
              color="neutral"
              variant="soft"
              size="sm"
              :disabled="saving"
              @click="close(false)"
            >
              關閉
            </UButton>
            <UButton
              color="primary"
              variant="soft"
              size="sm"
              :loading="saving"
              @click="submit(true)"
            >建立並繼續</UButton>
            <UButton
              color="primary"
              size="sm"
              icon="i-heroicons-plus"
              :loading="saving"
              @click="submit(false)"
            >
              建立詞條
            </UButton>
          </div>
        </template>
      </UCard>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type {
  FaanJyutCreateLexemeData,
  FaanJyutCreateLexemePayload,
} from '~/types/faanjyut'
import type { WorkspaceColumn } from '~/types/faanjyut-workspace'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'

const props = defineProps<{
  open: boolean
  columns: WorkspaceColumn[]
  defaultDialectId?: string | null
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  saved: [value: { lexemeId: string; continue: boolean }]
}>()

const MAX_INITIAL_CELLS = 30

const toast = useToast()
const { user } = useAuth()

const definitionRaw = ref('')
const compositePronunciation = ref('')
const representativeChar = ref('')
const note = ref('')
const initialCells = ref<Array<{ dialectId: string | null; raw: string }>>([
  { dialectId: null, raw: '' },
])
const saving = ref(false)
const errorMessage = ref('')

const storageKey = computed(() =>
  user.value?.id ? `faanjyut:create-draft:${user.value.id}` : null,
)

const editableColumnOptions = computed(() =>
  props.columns
    .filter((c) => c.canEdit && c.dialectId)
    .map((c) => ({ value: c.dialectId!, label: c.label || c.dialectId! })),
)

const editableDialectIds = computed(
  () => new Set(editableColumnOptions.value.map((o) => o.value)),
)

function resolveDefaultDialectId(): string | null {
  const candidate = props.defaultDialectId?.trim()
  return candidate && editableDialectIds.value.has(candidate) ? candidate : null
}

const cellValidation = computed(() => {
  const cells = initialCells.value
  if (cells.some((cell) => !cell.dialectId || !cell.raw.trim())) {
    return '請為每個初始方音格選擇方言並填寫方音'
  }
  if (new Set(cells.map((cell) => cell.dialectId)).size !== cells.length) {
    return '初始方音格不得重複同一方言'
  }
  return ''
})

function close(value: boolean) {
  if (!saving.value) emit('update:open', value)
}

function resetForm() {
  definitionRaw.value = ''
  compositePronunciation.value = ''
  representativeChar.value = ''
  note.value = ''
  initialCells.value = [{ dialectId: resolveDefaultDialectId(), raw: '' }]
  errorMessage.value = ''
  saving.value = false
}

function addCellRow() {
  if (initialCells.value.length >= MAX_INITIAL_CELLS) return
  initialCells.value.push({ dialectId: null, raw: '' })
}

function removeCellRow(index: number) {
  if (initialCells.value.length <= 1) return
  initialCells.value.splice(index, 1)
}

async function submit(continueCreating: boolean) {
  const definition = definitionRaw.value.trim()
  if (!definition) {
    errorMessage.value = '請填寫釋義'
    return
  }
  const cells = initialCells.value
    .map((cell) => ({
      dialectId: cell.dialectId?.trim() || '',
      raw: cell.raw.trim(),
    }))
    .filter((cell) => cell.dialectId || cell.raw)
  if (cells.length === 0) {
    errorMessage.value = '請至少填寫一個初始方音格'
    return
  }
  if (cells.some((cell) => !cell.dialectId)) {
    errorMessage.value = '請為每個初始方音格選擇方言'
    return
  }
  if (cells.some((cell) => !cell.raw)) {
    errorMessage.value = '請填寫每個初始方音格的方音'
    return
  }
  if (cells.length > MAX_INITIAL_CELLS) {
    errorMessage.value = `初始方音格最多 ${MAX_INITIAL_CELLS} 個`
    return
  }
  if (new Set(cells.map((cell) => cell.dialectId)).size !== cells.length) {
    errorMessage.value = '初始方音格不得重複同一方言'
    return
  }

  const payload: FaanJyutCreateLexemePayload = {
    definitionRaw: definition,
    compositePronunciation: compositePronunciation.value.trim() || undefined,
    representativeChar: representativeChar.value.trim() || undefined,
    note: note.value.trim() || undefined,
    initialCells: cells.map((cell) =>
      cell.raw === '_'
        ? { dialectId: cell.dialectId, raw: cell.raw, op: 'absent' }
        : { dialectId: cell.dialectId, raw: cell.raw },
    ),
  }

  saving.value = true
  errorMessage.value = ''
  try {
    const res = await $fetch<{ success: boolean; data: FaanJyutCreateLexemeData }>(
      '/api/faanjyut/lexemes',
      { method: 'POST', body: payload },
    )
    const data = res.data
    toast.add({
      title: '已建立詞條',
      description: `已建立詞條 ${data.sourceKey}`,
      color: 'success',
    })
    const lastDialect =
      cells[0]?.dialectId && editableDialectIds.value.has(cells[0].dialectId)
        ? cells[0].dialectId
        : resolveDefaultDialectId()
    resetForm()
    initialCells.value = [{ dialectId: lastDialect, raw: '' }]
    if (import.meta.client && storageKey.value) {
      try {
        localStorage.removeItem(storageKey.value)
      } catch {}
    }
    emit('saved', { lexemeId: data.lexemeId, continue: continueCreating })
    if (!continueCreating) emit('update:open', false)
  } catch (e: unknown) {
    const message = extractFaanJyutError(e, '建立詞條失敗')
    errorMessage.value = message
    toast.add({ title: '建立詞條失敗', description: message, color: 'error' })
  } finally {
    saving.value = false
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen || !import.meta.client) return
    const key = storageKey.value
    const draft = key ? localStorage.getItem(key) : null
    if (!draft) {
      resetForm()
      return
    }
    try {
      const data = JSON.parse(draft)
      definitionRaw.value = typeof data.definitionRaw === 'string' ? data.definitionRaw : ''
      compositePronunciation.value =
        typeof data.compositePronunciation === 'string' ? data.compositePronunciation : ''
      representativeChar.value =
        typeof data.representativeChar === 'string' ? data.representativeChar : ''
      note.value = typeof data.note === 'string' ? data.note : ''
      const restored = Array.isArray(data.initialCells)
        ? data.initialCells.slice(0, MAX_INITIAL_CELLS).map((cell: any) => ({
            dialectId:
              typeof cell?.dialectId === 'string' &&
              editableDialectIds.value.has(cell.dialectId)
                ? cell.dialectId
                : null,
            raw: typeof cell?.raw === 'string' ? cell.raw : '',
          }))
        : []
      initialCells.value = restored.length
        ? restored
        : [{ dialectId: resolveDefaultDialectId(), raw: '' }]
      errorMessage.value = ''
    } catch {
      if (key) {
        try {
          localStorage.removeItem(key)
        } catch {}
      }
      resetForm()
    }
  },
)

watch(
  [
    definitionRaw,
    compositePronunciation,
    representativeChar,
    note,
    initialCells,
  ],
  () => {
    if (!import.meta.client || !props.open || !storageKey.value) return
    try {
      localStorage.setItem(
        storageKey.value,
        JSON.stringify({
          definitionRaw: definitionRaw.value,
          compositePronunciation: compositePronunciation.value,
          representativeChar: representativeChar.value,
          note: note.value,
          initialCells: initialCells.value,
        }),
      )
    } catch {}
  },
  { deep: true, flush: 'sync' },
)
</script>
