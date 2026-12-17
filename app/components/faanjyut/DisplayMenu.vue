<template>
  <UPopover>
    <button type="button" class="border border-default bg-default text-xs px-2 py-1 shrink-0">{{ display.brief ? '簡釋' : '顯示' }}</button>
    <template #content="{ close }">
      <div class="grid text-sm p-2 min-w-44">
        <label v-for="option in options" :key="option.key" class="p-2 flex gap-2 hover:bg-muted cursor-pointer">
          <input type="checkbox" :checked="!!display[option.key] !== !!option.invert"
            @change="emit('change', { ...display, [option.key]: !display[option.key] })" />
          {{ option.label }}
        </label>
        <button v-if="admin" class="border-t border-default p-2 text-primary" @click="close(); emit('widths')">批量設置默認列寬</button>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import type { WorkspaceDisplay } from '~/types/faanjyut-workspace'
const props = defineProps<{ display: WorkspaceDisplay; admin?: boolean; mobile?: boolean }>()
const emit = defineEmits<{ change: [value: WorkspaceDisplay]; widths: [] }>()
const options = computed<{ key: keyof WorkspaceDisplay; label: string; invert?: boolean }[]>(() => props.mobile ? [
  { key: 'brief', label: '簡釋' },
] : [
  { key: 'brief', label: '簡釋' },
  { key: 'darkEmpty', label: '深灰空格' },
  { key: 'hideProgress', label: '列頭已填格數', invert: true },
  { key: 'letters', label: '導入時原表列號' },
  { key: 'sourceRows', label: '導入時原表行號' },
  { key: 'enterUp', label: 'Enter 保存後上移' },
])
</script>
