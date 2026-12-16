<template>
  <div class="fields">
    <label>
      <span>
        釋義
        <small v-if="required">必填</small>
      </span>
      <textarea
        v-model="definition"
        :rows="required ? 3 : 6"
        :required="required"
        :readonly="definitionReadonly"
        maxlength="5000"
        placeholder="用分號分隔義項"
        @blur="emit('blur')"
      />
    </label>
    <label v-if="showGrammar">
      <span>
        語法
        <small v-if="required">選填</small>
      </span>
      <textarea
        v-model="grammar"
        :rows="required ? 3 : 6"
        :readonly="grammarReadonly"
        maxlength="5000"
        :placeholder="grammarReadonly ? '未填' : '詞性或用法'"
      />
    </label>
  </div>
</template>

<script setup lang="ts">
defineProps<{ required?: boolean; showGrammar: boolean; definitionReadonly?: boolean; grammarReadonly?: boolean }>()
const definition = defineModel<string>('definition', { required: true })
const grammar = defineModel<string>('grammar', { required: true })
const emit = defineEmits<{ blur: [] }>()
</script>

<style scoped>
.fields { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 12px; }
label { display: grid; gap: 6px; font-size: 14px; font-weight: 600; }
label:only-child { grid-column: 1 / -1; }
small { color: var(--fj-muted); font-weight: 400; margin-left: 4px; }
textarea {
  width: 100%; min-width: 0; padding: 9px 11px; font-weight: 400; line-height: 1.65;
  border: 1px solid var(--fj-border); border-radius: 6px; resize: vertical;
  background: var(--fj-surface); color: var(--fj-ink);
}
textarea:read-only { background: var(--fj-surface-soft); }
textarea:focus { outline: 2px solid var(--jc-accent); outline-offset: -1px; }
@media (max-width: 540px) {
  .fields { grid-template-columns: minmax(0, 1fr); }
  label + label textarea { height: 4.6em; }
}
</style>
