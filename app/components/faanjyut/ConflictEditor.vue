<template>
  <UModal :open="true" title="修改有衝突" :dismissible="!busy" @update:open="!$event && emit('close')">
    <template #body>
      <div class="space-y-3">
        <strong :style="swatch" class="inline-block px-2">{{ label }}</strong>
        <div v-for="version in versions" :key="version.label">
          <button type="button" class="underline" @click="choose(version.value)">{{ version.label }}</button>
          <div class="comparison">
            <template v-for="(seg, i) in diffStrings(draft.baseValue, version.value)" :key="i">
              <del v-if="seg.type === 'remove'">{{ seg.text }}</del>
              <ins v-else-if="seg.type === 'add'">{{ seg.text }}</ins>
              <span v-else>{{ seg.text }}</span>
            </template>
          </div>
        </div>
        <div v-if="changes.length > 1">
          <div v-for="(part, i) in changes" :key="i" class="flex items-start gap-2">
            <button type="button" class="shrink-0 underline" :aria-pressed="part.selected" @click="toggle(part)">
              {{ part.selected ? '撤回此段' : '採用此段' }}
            </button>
            <span class="whitespace-pre-wrap break-all"><del>{{ part.old }}</del><ins>{{ part.local }}</ins></span>
          </div>
        </div>
        <textarea v-model="result" rows="3" class="comparison w-full" aria-label="合併結果"
          placeholder="選中版本、逐段採用或輸入合併結果" @input="chosen = true" />
        <template v-if="chosen">
          <div>保存後的變化</div>
          <div class="comparison">
            <template v-for="(seg, i) in diffStrings(current, result)" :key="i">
              <del v-if="seg.type === 'remove'">{{ seg.text }}</del>
              <ins v-else-if="seg.type === 'add'">{{ seg.text }}</ins>
              <span v-else>{{ seg.text }}</span>
            </template>
            <span v-if="!result">（清空）</span>
          </div>
        </template>
      </div>
    </template>
    <template #footer>
      <UButton color="neutral" variant="soft" :disabled="busy" @click="emit('close')">保留草稿</UButton>
      <UButton :disabled="busy || !chosen" :loading="busy" @click="emit('save', result)">
        {{ chosen && result === current ? '採用當前值並放棄草稿' : '保存合併結果' }}
      </UButton>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { CellDraft } from '~/types/faanjyut-workspace'
import { diffStrings } from '~/utils/faanjyutDiff'

const props = defineProps<{
  draft: CellDraft
  current: string
  label: string
  swatch: Record<string, string>
  busy: boolean
}>()
const emit = defineEmits<{ save: [value: string]; close: [] }>()
const versions = computed(() => [
  { label: '取當前值', value: props.current },
  { label: '取我的草稿', value: props.draft.value },
])
const result = ref('')
const chosen = ref(false)
type Part = { same: boolean; old: string; local: string; selected: boolean }
const parts = ref<Part[]>([])
const changes = computed(() => parts.value.filter(p => !p.same))

watch(() => [props.draft, props.current] as const, (_, previous) => {
  const prior = previous?.[0]
  if (prior?.lexemeId !== props.draft.lexemeId || prior.columnId !== props.draft.columnId) {
    result.value = ''
    chosen.value = false
  }
  const list: Part[] = []
  for (const segment of diffStrings(props.current, props.draft.value)) {
    const same = segment.type === 'equal'
    if (same || !list.length || list.at(-1)?.same) list.push({ same, old: '', local: '', selected: false })
    const part = list.at(-1)!
    if (segment.type !== 'add') part.old += segment.text
    if (segment.type !== 'remove') part.local += segment.text
  }
  parts.value = list
}, { immediate: true })

function choose(value: string) {
  for (const part of changes.value) part.selected = value === props.draft.value
  result.value = value
  chosen.value = true
}

function toggle(part: Part) {
  const compose = () => parts.value.map(p => p.selected ? p.local : p.old).join('')
  if (chosen.value && compose() !== result.value && !window.confirm('重新按段組合將取代手動修改，繼續？')) return
  part.selected = !part.selected
  result.value = compose()
  chosen.value = true
}
</script>

<style scoped>
.comparison {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  padding: 6px 8px;
  border: 1px solid var(--fj-border);
  font-size: 13px;
}
del { color: var(--fj-del-fg); background: var(--fj-del-bg); }
ins { color: var(--fj-add-fg); background: var(--fj-add-bg); text-decoration: none; }
</style>
