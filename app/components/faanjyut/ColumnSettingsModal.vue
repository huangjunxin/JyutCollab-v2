<template>
  <UModal :open="open" title="編輯列標題" @update:open="close">
    <template #content>
      <div class="dialog">
        <h2>編輯列標題</h2>
        <label>
          主標題
          <input v-model.trim="label" class="field" maxlength="100" />
        </label>
        <label>
          副標題
          <input v-model.trim="shortLabel" class="field" maxlength="100" />
        </label>
        <div class="colors">
          <div class="color-group">
            <label class="color-toggle">
              <input v-model="customBg" type="checkbox" /> 自訂背景色
            </label>
            <input
              v-if="customBg"
              v-model="color"
              type="color"
              aria-label="背景色"
            />
            <span v-else class="muted">隨主題預設</span>
          </div>
          <div class="color-group">
            <label class="color-toggle">
              <input v-model="customFg" type="checkbox" /> 自訂文字色
            </label>
            <input
              v-if="customFg"
              v-model="textColor"
              type="color"
              aria-label="文字色"
            />
            <span v-else class="muted">隨主題預設</span>
          </div>
        </div>
        <p v-if="error" class="error">{{ error }}</p>
        <div class="actions">
          <UButton
            color="neutral"
            variant="soft"
            :disabled="saving"
            @click="close(false)"
          >取消</UButton>
          <UButton :loading="saving" :disabled="!label" @click="save">
            儲存
          </UButton>
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { WorkspaceColumn } from '~/types/faanjyut-workspace'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'

const props = defineProps<{ open: boolean; column: WorkspaceColumn | null }>()
const emit = defineEmits<{ 'update:open': [boolean]; saved: [] }>()

const label = ref('')
const shortLabel = ref('')
const customBg = ref(false)
const customFg = ref(false)
const color = ref('#ffffff')
const textColor = ref('#1e293b')
const error = ref('')
const saving = ref(false)

function close(value: boolean) {
  if (!saving.value) emit('update:open', value)
}

function parseHexColor(value: string | undefined): string | null {
  const hex = value?.trim().replace(/^#/, '')
  if (!hex) return null
  if (/^[\da-f]{6}$/i.test(hex)) return `#${hex}`
  if (/^[\da-f]{3}$/i.test(hex)) {
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
  }
  return null
}

watch(
  () => [props.open, props.column] as const,
  ([open, column]) => {
    if (!open || !column) return
    label.value = column.label
    shortLabel.value = column.shortLabel ?? ''
    const parsedBg = parseHexColor(column.style?.color)
    const parsedFg = parseHexColor(column.style?.defaultTextColor)
    customBg.value = parsedBg !== null
    customFg.value = parsedFg !== null
    color.value = parsedBg ?? '#ffffff'
    textColor.value = parsedFg ?? '#1e293b'
    error.value = ''
  },
  { immediate: true },
)

async function save() {
  if (!props.column || !label.value) return
  saving.value = true
  error.value = ''
  try {
    await $fetch('/api/faanjyut/columns/settings', {
      method: 'PUT',
      body: {
        columns: [
          {
            id: props.column.id,
            label: label.value,
            shortLabel: shortLabel.value,
            style: {
              color: customBg.value ? color.value : '',
              defaultTextColor: customFg.value ? textColor.value : '',
            },
          },
        ],
      },
    })
    emit('saved')
    emit('update:open', false)
  } catch (e: unknown) {
    error.value = extractFaanJyutError(e, '儲存失敗')
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.dialog {
  padding: 1.25rem;
  background: var(--ui-bg);
  color: var(--ui-text);
  display: grid;
  gap: 0.9rem;
}
.dialog h2 {
  font-size: 1.1rem;
  font-weight: 600;
}
.dialog label {
  display: grid;
  gap: 0.25rem;
  font-size: 0.85rem;
}
.field {
  border: 1px solid var(--ui-border);
  padding: 0.4rem;
  background: transparent;
  color: inherit;
}
.field:focus-visible {
  outline: 2px solid var(--jc-accent);
  outline-offset: 1px;
}
.colors,
.actions {
  display: flex;
  gap: 1rem;
}
.color-group {
  display: grid;
  gap: 0.35rem;
  align-content: start;
}
.color-toggle {
  display: flex !important;
  align-items: center;
  gap: 0.4rem;
}
.muted {
  color: var(--ui-text-muted);
  font-size: 0.8rem;
}
.actions {
  justify-content: flex-end;
}
.error {
  color: #dc2626;
  font-size: 0.85rem;
}
:global(.dark) .error {
  color: #f87171;
}
</style>
