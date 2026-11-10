<template>
  <UModal :open="open" @update:open="close">
    <template #content>
      <div class="dialog">
        <h2>編輯列標題</h2>
        <label
          >主標題<input v-model.trim="label" class="field" maxlength="100"
        /></label>
        <label
          >副標題<input v-model.trim="shortLabel" class="field" maxlength="100"
        /></label>
        <div class="colors">
          <label>背景色<input v-model="color" type="color" /></label>
          <label>文字色<input v-model="textColor" type="color" /></label>
        </div>
        <p v-if="error" class="error">{{ error }}</p>
        <div class="actions">
          <UButton
            color="neutral"
            variant="soft"
            :disabled="saving"
            @click="close(false)"
            >取消</UButton
          ><UButton :loading="saving" :disabled="!label" @click="save"
            >儲存</UButton
          >
        </div>
      </div>
    </template>
  </UModal>
</template>
<script setup lang="ts">
import type { WorkspaceColumn } from '~/types/faanjyut-workspace'
const props = defineProps<{ open: boolean; column: WorkspaceColumn | null }>()
const emit = defineEmits<{ 'update:open': [boolean]; saved: [] }>()
const label = ref('')
const shortLabel = ref('')
const color = ref('#ffffff')
const textColor = ref('#1e293b')
const error = ref('')
const saving = ref(false)
function close(value: boolean) {
  if (!saving.value) emit('update:open', value)
}
watch(
  () => [props.open, props.column] as const,
  ([open, column]) => {
    if (!open || !column) return
    label.value = column.label
    shortLabel.value = column.shortLabel ?? ''
    color.value = normalizeColor(column.style?.color, '#ffffff')
    textColor.value = normalizeColor(column.style?.defaultTextColor, '#1e293b')
    error.value = ''
  },
  { immediate: true },
)
function normalizeColor(value: string | undefined, fallback: string) {
  const hex = value?.replace(/^#/, '')
  return hex && /^[\da-f]{6}$/i.test(hex) ? `#${hex}` : fallback
}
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
            style: { color: color.value, defaultTextColor: textColor.value },
          },
        ],
      },
    })
    emit('saved')
    emit('update:open', false)
  } catch (e: any) {
    error.value = e?.data?.message || e?.message || '儲存失敗'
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
.colors,
.actions {
  display: flex;
  gap: 1rem;
}
.actions {
  justify-content: flex-end;
}
.error {
  color: var(--ui-error);
  font-size: 0.85rem;
}
</style>
