<template>
  <UModal
    :open="open"
    :title="column?.label + ' 列設置'"
    :dismissible="!saving"
    :ui="{ content: 'sm:max-w-xl', body: 'overflow-auto min-h-0', footer: 'justify-end' }"
    @update:open="close"
  >
    <template #body>
      <form v-if="column" id="fj-column-settings" class="settings" @submit.prevent="save">
        <section class="widths">
          <label>
            我的列寬
            <input
              v-model="personal"
              type="number"
              min="32"
              max="640"
              :placeholder="'跟隨默認 (' + shared + ' px)'"
            />
          </label>
          <label v-if="admin">
            全體默認列寬
            <input v-model="shared" type="number" min="32" max="640" required />
          </label>
          <button v-if="personal !== ''" type="button" class="reset" @click="personal = ''">跟隨默認</button>
        </section>
        <section v-if="admin" class="appearance">
          <div class="pair">
            <label>
              表頭名稱
              <input v-model.trim="label" required maxlength="100" />
            </label>
            <label>
              簡稱
              <input v-model.trim="shortLabel" maxlength="100" />
            </label>
          </div>
          <label>
            全稱
            <input v-model.trim="fullName" maxlength="200" />
          </label>
          <div class="pair">
            <div class="palette">
              <label>
                <input v-model="customBg" type="checkbox" />
                代表色
              </label>
              <input v-if="customBg" v-model="color" type="color" aria-label="代表色" />
            </div>
            <div class="palette">
              <label>
                <input v-model="customFg" type="checkbox" />
                文字色
              </label>
              <input v-if="customFg" v-model="textColor" type="color" aria-label="文字色" />
              <small v-else>自動</small>
            </div>
          </div>
          <div class="pair">
            <div v-for="sample in samples" :key="sample.name">
              <small>{{ sample.name }}　表頭 {{ ratio(sample.header) }}　內容 {{ ratio(sample.cell) }}</small>
              <div class="preview">
                <strong :style="sample.header">{{ label }}</strong>
                <span :style="sample.cell">juot9</span>
                <span :style="sample.empty" />
              </div>
            </div>
          </div>
          <p v-if="contrastWarning" class="warn">{{ contrastWarning }}</p>
        </section>
        <label v-if="canNote">
          {{ column && ['domestic', 'external'].includes(column.sourceRole) ? '音系與記音規則' : '列說明' }}
          <textarea v-model="note" maxlength="10000" rows="6" spellcheck="false" />
        </label>
        <p v-if="error" role="alert" class="text-error">{{ error }}</p>
      </form>
    </template>
    <template #footer>
      <UButton color="neutral" variant="ghost" :disabled="saving" @click="close(false)">取消</UButton>
      <UButton type="submit" form="fj-column-settings" :loading="saving" :disabled="admin && !label">保存</UButton>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { WorkspaceColumn, WorkspaceDensity } from '~/types/faanjyut-workspace'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'
import {
  contrastRatio,
  getColumnCellStyle,
  getColumnHeaderStyle,
  normalizeHex,
} from '~/utils/faanjyutColor'

import { resolveFaanjyutColumnMeta } from '~shared/faanjyut-columns'

import { defaultWidth } from '~/utils/faanjyutView'

const props = defineProps<{
  writeEnabled: boolean
  isAdmin: boolean
  notation: boolean
  open: boolean
  column: WorkspaceColumn | null
  density: WorkspaceDensity
  width?: number
}>()
const emit = defineEmits<{ 'update:open': [boolean]; saved: []; resize: [id: string, width: number | null] }>()
const admin = computed(() => props.writeEnabled && props.isAdmin)
const canNote = computed(() => props.writeEnabled && (props.isAdmin || (props.notation && props.column?.canEdit && ['domestic', 'external'].includes(props.column.sourceRole))))
const shared = ref(0)
const personal = ref<number | ''>('')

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
  ...props.column,
  id: props.column?.id || '',
  label: label.value,
  sourceRole: props.column?.sourceRole || 'domestic',
  canEdit: true,
  style: {
    color: customBg.value ? color.value : undefined,
    defaultTextColor: customFg.value ? textColor.value : undefined,
  },
}))

const samples = computed(() => [false, true].map(dark => ({
  name: dark ? '深色' : '淺色',
  header: getColumnHeaderStyle(previewColumn.value, dark),
  cell: getColumnCellStyle(previewColumn.value, 'normal', 'juot9', dark),
  empty: getColumnCellStyle(previewColumn.value, 'null', '', dark),
})))

function ratio(style: { color: string; backgroundColor: string }) {
  return contrastRatio(style.color, style.backgroundColor).toFixed(2) + ':1'
}

const contrastWarning = computed(() => {
  if (!customBg.value || !customFg.value) return ''
  const bg = normalizeHex(color.value)
  const fg = normalizeHex(textColor.value)
  if (!bg || !fg) return ''
  const ratio = contrastRatio(bg, fg)
  return ratio < 4.5
    ? '文字與底色太接近，表格會自動調整文字色。'
    : ''
})

function close(value: boolean) {
  if (!saving.value) emit('update:open', value)
}

watch(
  () => [props.open, props.column] as const,
  ([open, column]) => {
    if (!open || !column) return
    shared.value = defaultWidth(column, props.density)
    personal.value = props.width ?? ''
    label.value = column.label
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
  const column = props.column
  if (!column || saving.value) return
  const changes: Record<string, unknown> = {}
  if (canNote.value && note.value !== (column.sourceMeta?.note ?? '')) changes.note = note.value
  if (admin.value) {
    const meta = resolveFaanjyutColumnMeta(column)
    if (shared.value !== defaultWidth(column, props.density)) changes.defaultWidth = shared.value
    if (label.value !== column.label) {
      if (meta.role === 'meta') changes.displayLabel = label.value === meta.displayLabel ? '' : label.value
      else changes.label = label.value
    }
    if (shortLabel.value !== (column.shortLabel ?? '')) changes.shortLabel = shortLabel.value
    if (fullName.value !== (column.fullName ?? '')) changes.fullName = fullName.value
    const bg = customBg.value ? color.value : ''
    const fg = customFg.value ? textColor.value : ''
    if (bg !== (normalizeHex(column.style?.color) ?? '') || fg !== (normalizeHex(column.style?.defaultTextColor) ?? '')) {
      changes.style = { color: bg, defaultTextColor: fg }
    }
  }
  saving.value = true
  error.value = ''
  try {
    if (Object.keys(changes).length) {
      await $fetch('/api/faanjyut/columns/settings', {
        method: 'PUT', body: { columns: [{ id: column.id, ...changes }] },
      })
      emit('saved')
    }
    if (personal.value !== (props.width ?? '')) emit('resize', column.id, personal.value === '' ? null : personal.value)
    emit('update:open', false)
  } catch (e: unknown) {
    error.value = extractFaanJyutError(e, '保存失敗')
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.settings, .appearance { display: grid; gap: 18px; font-size: 14px; color: var(--fj-ink); }
.appearance { gap: 12px; padding-block: 16px; border-block: 1px solid var(--fj-border); }
.pair, .widths { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.widths { align-items: end; }
label { min-width: 0; display: grid; gap: 6px; font-weight: 500; }
input:not([type=checkbox], [type=color]), textarea {
  width: 100%; min-width: 0; padding: 8px 10px; border: 1px solid var(--fj-border);
  border-radius: 6px; color: inherit; background: var(--fj-surface); font-weight: 400;
}
input:focus, textarea:focus { outline: 2px solid var(--jc-accent); outline-offset: -1px; }
textarea { line-height: 1.65; resize: vertical; }
.reset { justify-self: start; font-size: 13px; color: var(--jc-accent); }
.palette, .palette label { display: flex; align-items: center; gap: 8px; min-height: 32px; }
input[type=color] { width: 38px; height: 30px; cursor: pointer; }
.preview { margin-top: 6px; text-align: center; border: 1px solid var(--fj-border); border-radius: 6px; overflow: hidden; }
.preview > * { display: block; height: 30px; line-height: 30px; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
small { color: var(--fj-muted); }
.warn { color: var(--fj-warn); }
@media (max-width: 480px) { .widths { grid-template-columns: 1fr; } }
</style>
