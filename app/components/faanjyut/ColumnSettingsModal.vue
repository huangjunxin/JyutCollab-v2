<template>
  <UModal :open="open" title="列設定與代表色" @update:open="close">
    <template #content>
      <div class="dialog">
        <h2>列設定與代表色</h2>
        <div class="grid2">
          <label>
            列標題
            <input v-model.trim="label" class="field" maxlength="100" />
          </label>
          <label>
            簡稱 / 副標題
            <input v-model.trim="shortLabel" class="field" maxlength="100" />
          </label>
        </div>
        <label>
          全稱
          <input v-model.trim="fullName" class="field" maxlength="200" />
        </label>

        <div class="colors">
          <div class="color-group">
            <label class="color-toggle">
              <input v-model="customBg" type="checkbox" /> 自訂代表背景色
            </label>
            <input v-if="customBg" v-model="color" type="color" aria-label="背景色" />
            <span v-else class="muted">無代表色</span>
          </div>
          <div class="color-group">
            <label class="color-toggle">
              <input v-model="customFg" type="checkbox" /> 自訂文字色
            </label>
            <input v-if="customFg" v-model="textColor" type="color" aria-label="文字色" />
            <span v-else class="muted">按 WCAG 自動計算</span>
          </div>
        </div>

        <div class="preview-box">
          <div class="preview-title">亮色／暗色代表色預覽</div>
          <div class="preview-row">
            <div class="preview-col">
              <div class="preview-cell head" :style="previewLightHeader">{{ label || '表頭' }}</div>
              <div class="preview-cell" :style="previewLightCell">juot9（已填）</div>
              <div class="preview-cell" :style="previewLightNull">（空白微染）</div>
            </div>
            <div class="preview-col">
              <div class="preview-cell head" :style="previewDarkHeader">{{ label || '表頭' }}</div>
              <div class="preview-cell" :style="previewDarkCell">juot9（暗色映射）</div>
              <div class="preview-cell" :style="previewDarkNull">（暗色微染）</div>
            </div>
          </div>
          <p v-if="contrastWarning" class="warn">{{ contrastWarning }}</p>
        </div>

        <label>
          音系與記音備註
          <textarea v-model="note" class="field" rows="4" maxlength="10000" />
        </label>

        <p v-if="error" class="error">{{ error }}</p>
        <div class="actions">
          <UButton color="neutral" variant="soft" :disabled="saving" @click="close(false)">
            取消
          </UButton>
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
import {
  contrastRatio,
  getColumnCellStyle,
  getColumnHeaderStyle,
  normalizeHex,
} from '~/utils/faanjyutColor'

const props = defineProps<{ open: boolean; column: WorkspaceColumn | null }>()
const emit = defineEmits<{ 'update:open': [boolean]; saved: [] }>()

const label = ref('')
const shortLabel = ref('')
const fullName = ref('')
const note = ref('')
const customBg = ref(false)
const customFg = ref(false)
const color = ref('#ffffff')
const textColor = ref('#1e293b')
const error = ref('')
const saving = ref(false)

const previewColumn = computed<WorkspaceColumn>(() => ({
  id: props.column?.id || '',
  label: label.value,
  sourceRole: props.column?.sourceRole || 'domestic',
  canEdit: true,
  style: {
    color: customBg.value ? color.value : undefined,
    defaultTextColor: customFg.value ? textColor.value : undefined,
  },
}))

const previewLightHeader = computed(() => getColumnHeaderStyle(previewColumn.value, false))
const previewLightCell = computed(() => getColumnCellStyle(previewColumn.value, 'normal', 'juot9', false))
const previewLightNull = computed(() => getColumnCellStyle(previewColumn.value, 'null', '', false))
const previewDarkHeader = computed(() => getColumnHeaderStyle(previewColumn.value, true))
const previewDarkCell = computed(() => getColumnCellStyle(previewColumn.value, 'normal', 'juot9', true))
const previewDarkNull = computed(() => getColumnCellStyle(previewColumn.value, 'null', '', true))

const contrastWarning = computed(() => {
  if (!customBg.value || !customFg.value) return ''
  const bg = normalizeHex(color.value)
  const fg = normalizeHex(textColor.value)
  if (!bg || !fg) return ''
  const ratio = contrastRatio(bg, fg)
  return ratio < 4.5
    ? `目前自訂文字與背景對比度為 ${ratio.toFixed(2)}:1（低於 WCAG AA 4.5:1），格內將自動調整文字色以確保可讀性。`
    : ''
})

function close(value: boolean) {
  if (!saving.value) emit('update:open', value)
}

watch(
  () => [props.open, props.column] as const,
  ([open, column]) => {
    if (!open || !column) return
    label.value = column.rawLabel || column.label
    shortLabel.value = column.shortLabel ?? ''
    fullName.value = column.fullName ?? ''
    note.value = column.sourceMeta?.note ?? ''
    const parsedBg = normalizeHex(column.style?.color)
    const parsedFg = normalizeHex(column.style?.defaultTextColor)
    customBg.value = !!parsedBg
    customFg.value = !!parsedFg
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
            fullName: fullName.value,
            note: note.value,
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
  padding: 16px;
  width: min(500px, 95vw);
  background: var(--jc-canvas);
  color: var(--jc-ink);
  display: grid;
  gap: 10px;
}
:global(.dark) .dialog {
  background: var(--jc-dark-surface);
  color: #f8fafc;
}
.dialog h2 {
  font-size: 16px;
  font-weight: 700;
}
.dialog label {
  display: grid;
  gap: 4px;
  font-size: 12px;
}
.grid2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.field {
  border: 1px solid var(--jc-border);
  padding: 5px 8px;
  background: var(--jc-canvas-soft);
  color: inherit;
  font-size: 13px;
}
:global(.dark) .field {
  border-color: var(--jc-dark-border);
  background: var(--jc-dark-bg);
}
.colors,
.actions {
  display: flex;
  gap: 14px;
}
.color-group {
  display: grid;
  gap: 4px;
  align-content: start;
}
.color-toggle {
  display: flex !important;
  align-items: center;
  gap: 6px;
}
.preview-box {
  border: 1px solid var(--jc-border);
  padding: 8px;
  display: grid;
  gap: 6px;
}
:global(.dark) .preview-box {
  border-color: var(--jc-dark-border);
}
.preview-title {
  font-size: 11px;
  font-weight: 700;
  color: var(--jc-muted);
}
.preview-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.preview-col {
  border: 1px solid var(--jc-border);
}
.preview-cell {
  padding: 4px 8px;
  font-size: 12px;
  border-bottom: 1px solid rgba(15, 23, 42, 0.12);
}
.preview-cell.head {
  font-weight: 700;
  text-align: center;
  border-bottom-width: 2px;
}
.warn {
  color: #d97706;
  font-size: 11px;
}
.muted {
  color: var(--jc-muted);
  font-size: 12px;
}
.actions {
  justify-content: flex-end;
}
.error {
  color: #dc2626;
  font-size: 12px;
}
:global(.dark) .error {
  color: #f87171;
}
</style>
