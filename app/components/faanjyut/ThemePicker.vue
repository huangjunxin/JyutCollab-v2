<template>
  <div class="theme-picker">
    <input
      v-model="query"
      type="search"
      aria-label="搜索三級詞場"
      placeholder="搜索三級詞場，例如親屬、氣象"
      @keydown.enter.prevent="chooseFirst"
    />
    <p v-if="term" role="status">
      {{ matches.length ? '有搜索文字，請選擇詞場或清除搜索。' : '找不到相符的詞場，請修改或清除搜索。' }}
    </p>
    <div v-if="term && matches.length" class="results">
      <button v-for="path in matches" :key="path.DK" type="button" @click="choose(path)">
        {{ path.DI }} › {{ path.DJ }} › {{ path.DK }}
      </button>
    </div>
    <div class="levels">
      <label v-for="level in levels" :key="level.id">
        {{ level.name }}
        <select
          :value="values[level.id]"
          :disabled="!level.options.length"
          @change="selectLevel(level.id, ($event.target as HTMLSelectElement).value)"
        >
          <option value="">未選</option>
          <option v-if="values[level.id] && !level.options.includes(values[level.id])" :value="values[level.id]">
            {{ values[level.id] }}
          </option>
          <option v-for="item in level.options" :key="item" :value="item">{{ item }}</option>
        </select>
      </label>
    </div>
    <p v-if="!isValidTheme(values)">分類層級不一致，請重新選擇。</p>
    <button v-if="values.DI || values.DJ || values.DK" class="clear" type="button" @click="choose({ DI: '', DJ: '', DK: '' })">
      清除整組詞場
    </button>
  </div>
</template>

<script setup lang="ts">
import categories from '~shared/faanjyut-categories.json'
import { isValidTheme, themePaths, type ThemeValues } from '~shared/faanjyut-theme'

const props = defineProps<{ values: ThemeValues }>()
const query = defineModel<string>('search', { required: true })
const emit = defineEmits<{ change: [values: ThemeValues] }>()
const term = computed(() => query.value.trim())
const matches = computed(() => themePaths.filter(({ DI, DJ, DK }) =>
  [DI, DJ, DK].some((value) => value.includes(term.value)),
))
const levels = computed(() => {
  const top = categories.find((item) => item.value === props.values.DI)
  const mid = top?.children.find((item) => item.value === props.values.DJ)
  return [
    { id: 'DI', name: '大類', options: categories.map((item) => item.value) },
    { id: 'DJ', name: '中類', options: top?.children.map((item) => item.value) ?? [] },
    { id: 'DK', name: '小類', options: mid?.children ?? [] },
  ] as const
})

function choose(path: ThemeValues) {
  emit('change', { ...path })
  query.value = ''
}

function chooseFirst(event: KeyboardEvent) {
  if (!event.isComposing && matches.value.length === 1) choose(matches.value[0]!)
}

function selectLevel(id: keyof ThemeValues, value: string) {
  const { DI, DJ } = props.values
  choose({
    DI: id === 'DI' ? value : DI,
    DJ: id === 'DI' ? '' : id === 'DJ' ? value : DJ,
    DK: id === 'DK' ? value : '',
  })
}
</script>

<style scoped>
.theme-picker,
label {
  display: grid;
  gap: 4px;
  min-width: 0;
  font-size: 12px;
}
.levels {
  display: grid;
  min-width: 0;
  gap: 6px;
  grid-template-columns: repeat(auto-fit, minmax(min(120px, 100%), 1fr));
}
.results {
  max-height: 148px;
  overflow: auto;
  border: 1px solid var(--fj-border);
}
p {
  color: var(--fj-warn);
  padding: 4px;
}
button {
  width: 100%;
  text-align: left;
  padding: 5px 8px;
  border-bottom: 1px solid var(--fj-hairline);
  cursor: pointer;
}
button:hover,
button:focus-visible {
  background: var(--jc-accent-soft);
  color: var(--jc-accent);
}
.clear {
  width: max-content;
  color: var(--jc-accent);
  border: 0;
  padding-inline: 0;
}
input,
select {
  min-width: 0;
  width: 100%;
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  padding: 8px;
  border-radius: 6px;
  font-size: 14px;
}
</style>
