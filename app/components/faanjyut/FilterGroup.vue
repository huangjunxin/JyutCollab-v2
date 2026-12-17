<template>
  <div class="group" @dragover.prevent @drop.prevent.stop="drop">
    <div class="line">
      <select v-model="group.logic" aria-label="條件關係">
        <option value="and">全部符合 AND</option>
        <option value="or">任一符合 OR</option>
      </select>
      <button type="button" @click="group.rules.push(condition(selected))">+ 條件</button>
      <button v-if="depth < 5" type="button" @click="group.rules.push({ logic: 'or', rules: [condition(selected)] })">+ 分組</button>
      <span v-if="depth === 1" class="text-muted">可拖入列標題</span>
    </div>
    <div v-for="(rule, index) in group.rules" :key="index" class="line">
      <button type="button" :aria-pressed="!!rule.not" title="排除此條件或分組" @click="rule.not = !rule.not">NOT</button>
      <FaanjyutFilterGroup v-if="'rules' in rule" :group="rule" :columns="columns" :selected="selected" :depth="depth + 1" />
      <div v-else class="line flex-1">
        <FaanjyutColumnChoice v-model="rule.ids" :columns="columns" />
        <select v-if="rule.ids.length > 1" v-model="rule.all" aria-label="多列匹配方式">
          <option :value="false">任一列</option><option :value="true">每一列</option>
        </select>
        <select v-model="rule.state" aria-label="匹配方式">
          <option v-for="(label, key) in operators" :key="key" :value="key">{{ label }}</option>
        </select>
        <input v-if="rule.state === 'contains' || rule.state === 'regex'" v-model="rule.text" maxlength="100"
          :placeholder="rule.state === 'regex' ? '正則表達式，例如 ^ng' : '關鍵詞'" aria-label="列搜索內容" />
      </div>
      <button type="button" aria-label="刪除條件" @click="group.rules.splice(index, 1)">×</button>
    </div>
  </div>
</template>
<script setup lang="ts">
import { condition, operators, type FilterGroup } from '~shared/faanjyut-filter'
import type { WorkspaceColumn } from '~/types/faanjyut-workspace'
const props = withDefaults(defineProps<{ group: FilterGroup; columns: WorkspaceColumn[]; selected?: string; depth?: number }>(), { depth: 1 })
function drop(event: DragEvent) {
  const id = event.dataTransfer?.getData('application/x-faanjyut-column')
  if (id && props.columns.some(c => c.id === id)) props.group.rules.push(condition(id))
}
</script>
<style scoped>
.group { flex:1; display:grid; min-width:0; gap:7px; padding:7px; border-left:3px solid var(--fj-border); background:var(--fj-surface-soft) }
.group .group { border-color:var(--jc-accent); background:var(--fj-surface) }
.line { display:flex; gap:5px; align-items:center; flex-wrap:wrap; min-width:0 }
input, button, select { font-size:12px; padding:4px 6px; border:1px solid var(--fj-border); background:var(--fj-surface); min-width:0 }
input { flex:1 1 120px }
button { cursor:pointer }
button[aria-pressed=true] { background:var(--jc-accent-surface); color:white }
</style>
