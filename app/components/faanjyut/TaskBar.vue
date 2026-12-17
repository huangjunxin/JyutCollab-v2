<template>
  <section v-if="active || left || recent.length" class="tasks" :class="{ recording: active }" @mousedown="keepInput">
    <template v-if="active">
      <strong class="target" :style="target && getColumnSwatchStyle(target, dark)">{{ active.up ? '↑' : '↓' }} 補錄 {{ target?.label }}</strong>
      <div v-if="!mobile" aria-live="polite" class="stats">
        <span v-for="[name, count] in summary.counts" :key="name">{{ name }} {{ count }}</span>
        <span v-if="!total">目前篩選下沒有未填格</span>
      </div>
      <slot name="references" />
      <button :disabled="busy" @click="survey.seek(-1)">上一格</button>
      <button :disabled="!current || busy" @click="survey.skip">暫跳</button>
      <button v-if="editing && current" :disabled="busy" title="Ctrl / ⌘ + Enter" @click="survey.advance">儲存並下一格</button>
      <button v-else :disabled="busy" @click="survey.seek()">下一未填</button>
      <button v-if="mobile" aria-label="更多補錄操作" @click="review = true">更多</button>
      <template v-else>
        <button :disabled="!current || !writeEnabled" @click="emit('ask')">提問</button>
        <button :disabled="busy" @click="survey.seek(1, active?.up ? total - 1 : 0)">從頭開始</button>
        <button @click="review = true">查看未完 ({{ summary.unfinished.length }})</button>
        <button @click="survey.end">結束補錄</button>
      </template>
    </template>
    <template v-else-if="left">
      <strong :style="getColumnSwatchStyle(left, dark)">{{ left.label }}</strong>
      <strong v-if="right" :style="getColumnSwatchStyle(right, dark)">{{ right.label }}</strong>
      <select v-model="mode" aria-label="比較條件" @change="emit('filter')">
        <option value="all">全部詞條</option>
        <option value="both">兩地均有讀音</option>
        <option value="missing">只有一地未填</option>
        <option value="absent">至少一地無此詞</option>
        <option value="left">{{ left.label }} 有音，{{ right?.label }} 未填</option>
        <option value="right">{{ right?.label }} 有音，{{ left.label }} 未填</option>
      </select>
      <button v-for="col in eligible" :key="col.id" @click="survey.start(col.id)">補錄{{ col.label }}</button>
      <button @click="emit('exit')">結束比較</button>
    </template>
    <template v-else>
      <span>繼續補錄</span>
      <div v-for="item in recent" :key="JSON.stringify([item.preset, item.columnId])" class="resume">
        <button @click="survey.start(item.columnId, item)">
          {{ columns.find(c => c.id === item.columnId)?.label || item.columnId }}
          <small>{{ presets.find(p => p.id === item.preset)?.name }} {{ item.params.q || item.params.theme }}</small>
        </button>
        <button aria-label="清除此補錄進度" title="清除進度，保留草稿" @click="survey.remove(item)">×</button>
      </div>
    </template>
  </section>
  <UModal v-model:open="review" title="未完成的補錄">
    <template #body>
      <div v-if="mobile" class="mb-3">
        <div class="flex gap-3 flex-wrap text-sm mb-3">
          <span v-for="[name, count] in summary.counts" :key="name">{{ name }} {{ count }}</span>
        </div>
        <div class="flex gap-4 text-primary">
          <button :disabled="!current || !writeEnabled" @click="review = false; emit('ask')">提問</button>
          <button :disabled="busy" @click="review = false; survey.seek(1, active?.up ? total - 1 : 0)">從頭開始</button>
          <button @click="survey.end">結束補錄</button>
        </div>
      </div>
      <p v-if="!summary.unfinished.length">沒有暫跳或待處理的格</p>
      <button v-for="row in summary.unfinished" :key="row.id" class="flex w-full justify-between p-2 hover:bg-elevated" @click="survey.revisit(row.id)">
        <span>第 {{ row.row }} 行</span><span>{{ row.reason }}</span>
      </button>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { WorkspaceColumn, WorkspacePreset } from '~/types/faanjyut-workspace'
import type { useFaanjyutSurvey } from '~/composables/useFaanjyutSurvey'
import type { workspaceQuery } from '~/utils/faanjyutQuery'
import { getColumnSwatchStyle } from '~/utils/faanjyutColor'

const props = defineProps<{
  survey: ReturnType<typeof useFaanjyutSurvey>
  columns: WorkspaceColumn[]
  presets: WorkspacePreset[]
  left?: WorkspaceColumn
  right?: WorkspaceColumn
  mobile: boolean
  writeEnabled: boolean
  total: number
  editing: boolean
  dark: boolean
}>()
const { active, recent, review, summary, target, current, busy } = props.survey
const eligible = computed(() => [props.left, props.right].filter(
  (col): col is WorkspaceColumn => !!col?.canEdit && props.writeEnabled,
))
const mode = defineModel<ReturnType<typeof workspaceQuery>['compare']>({ required: true })
const emit = defineEmits<{ ask: []; exit: []; filter: [] }>()
function keepInput(event: MouseEvent) {
  if ((event.target as HTMLElement).closest('button')) event.preventDefault()
}
</script>

<style scoped>
.tasks,.stats,.resume { display:flex; align-items:center; gap: .6rem; }
.tasks { flex:none; min-width:0; overflow:auto; padding:4px 10px; white-space:nowrap; font-size:12px; border-bottom:1px solid var(--ui-border); }
.tasks strong,.resume { padding:3px 6px; border-radius:4px; }
.stats,.resume { color:var(--ui-text-muted); }
.tasks button { cursor:pointer; color:var(--ui-primary); min-height:26px; }
.tasks button:hover { text-decoration:underline; }
.tasks button:disabled { opacity:.5; cursor:default; }
.tasks select { background:var(--ui-bg); padding:4px; border:1px solid var(--ui-border); }
@media(max-width:760px) {
  .tasks { gap:10px }
  .recording { order:1; border-top:1px solid var(--ui-border); padding-bottom: env(safe-area-inset-bottom); }
  .target { overflow:hidden; text-overflow:ellipsis; min-width:72px; margin-right:auto; }
  .tasks button { min-height:42px; flex:none; }
}
</style>
