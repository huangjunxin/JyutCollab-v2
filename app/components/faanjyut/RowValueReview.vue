<template>
  <section class="review">
    <template v-if="split && definition">
      <strong>勾選要移到新行的義項</strong>
      <p v-if="parsed.warnings.length" class="warning">{{ parsed.warnings.join('、') }}</p>
      <label v-for="(sense, position) in parsed.senses" :key="position" class="line">
        <input v-model="chosen" type="checkbox" :value="position" />
        <span>原{{ number(sense.index) }} → {{ mapping[position] }}</span>
        {{ sense.text }}
      </label>
      <div class="pair">
        <label v-for="side in sides" :key="side">
          {{ side === 'left' ? '原行' : '新行' }}釋義
          <textarea
            :id="inputId(definition.id, side)"
            :value="manual[side][definition.id] ?? suggested[side]"
            @input="manual[side][definition.id] = ($event.target as HTMLTextAreaElement).value"
            :placeholder="suggested[side] || '輸入釋義'"
            rows="3"
          />
          <button
            v-if="definition.id in manual[side] && manual[side][definition.id] !== suggested[side]"
            type="button"
            @click="delete manual[side][definition.id]"
          >採用建議「{{ suggested[side] || '留空' }}」</button>
        </label>
      </div>
    </template>
    <p v-else>合併後保留目標詞條，來源詞條移至回收站。請核對以下結果。</p>
    <div v-if="pending.length || review.issues.length" class="issues">
      <div v-if="pending.length" class="line">
        待確認
        <button v-for="field in pending" :key="field.id" type="button" @click="focus(field.id)">
          {{ field.label }}
        </button>
      </div>
      <button v-for="issue in review.issues" :key="issue.id + issue.message" type="button" @click="focus(issue.id, issue.side)">
        {{ issue.message }}
      </button>
    </div>
    <section v-for="section in sections" :key="section.group" class="group">
      <div class="line tools">
        <strong>{{ reviewGroups[section.group] }}</strong>
        <template v-if="split">
          原行 {{ section.kept }} 格，移至新行 {{ section.moved }} 格
          <button v-for="(label, mode) in modes" :key="mode" type="button" @click="assignGroup(section.items, mode)">
            本組{{ label }}
          </button>
        </template>
      </div>
      <div v-if="section.group === 'theme' && !split" class="entry">
        <div class="source">
          <button type="button" @click="setTheme(sourceTheme)"><small class="mr-2">來源</small>{{ pathLabel(sourceTheme) }}</button>
          <button type="button" @click="setTheme(targetTheme)"><small class="mr-2">目標</small>{{ pathLabel(targetTheme) }}</button>
        </div>
        <div id="fj-review-theme" tabindex="-1">
          <ThemePicker v-model:search="themeSearch" :values="mergedTheme" @change="setTheme" />
          <label v-if="themeConflict" class="line">
            <input v-model="confirmed[theme[0]!.id]" type="checkbox" /> 已核對詞場
          </label>
        </div>
      </div>
      <template v-for="item in section.group === 'theme' && !split ? [] : section.items" :key="item.id">
        <div v-if="split" class="entry">
          <div class="source">
            <strong>{{ item.label }}</strong>
            <span>{{ item.source }}</span>
            <template v-if="section.group !== 'theme'">
              <select :value="assigned(item)" :aria-label="item.label + '分配'" @change="assign(item, $event)">
                <option v-for="(label, mode) in modes" :key="mode" :value="mode">{{ label }}</option>
              </select>
              <button v-if="assigned(item) !== recommend(item)" type="button" @click="delete assignment[item.id]">
                採用建議「{{ modes[recommend(item)] }}」
              </button>
            </template>
          </div>
          <div class="pair">
            <label v-for="side in sides" :key="side">
              {{ side === 'left' ? '原行' : '新行' }}
              <template v-if="included(item, side)">
                <span v-if="section.group === 'theme'">{{ item.source }}</span>
                <textarea
                  v-else
                  :id="inputId(item.id, side)"
                  :aria-label="item.label + (side === 'left' ? '原行' : '新行')"
                  :value="manual[side][item.id] ?? item.source"
                  rows="2"
                  @input="revise(item, side, $event)"
                />
              </template>
              <span v-else>—</span>
            </label>
          </div>
        </div>
        <div v-else class="entry">
          <div class="source">
            <strong>{{ item.label }}</strong>
            <button type="button" @click="pick(item, item.source)"><small class="mr-2">來源</small>{{ item.source || '空白' }}</button>
            <button type="button" @click="pick(item, item.target)"><small class="mr-2">目標</small>{{ item.target || '空白' }}</button>
          </div>
          <div>
            <label>
              合併結果
              <textarea
                :id="inputId(item.id, 'left')"
                v-model="manual.left[item.id]"
                :aria-label="item.label + '合併結果'"
                rows="2"
                @input="confirmed[item.id] = false"
              />
            </label>
            <label v-if="conflict(item)" class="line">
              <input v-model="confirmed[item.id]" type="checkbox" /> 已核對{{ item.label }}
            </label>
          </div>
        </div>
      </template>
    </section>
    <div v-if="review.errors.length" class="warning" role="alert">{{ review.errors.join('、') }}</div>
    <label v-if="review.issues.length" class="line warning">
      <input v-model="accepted" type="checkbox" />
      已核對上述 {{ review.issues.length }} 項提示，保留現有文字及圈號
    </label>
  </section>
</template>

<script setup lang="ts">
import { parseFaanjyutSenses, parseFaanjyutSenseReferences } from '~shared/faanjyut-senses'
import { reviewGroups, reviewRowValues, type ReviewField, type RowValues } from '~shared/faanjyut-row-review'
import type { ThemeValues } from '~shared/faanjyut-theme'
import ThemePicker from './ThemePicker.vue'

const props = defineProps<{ fields: ReviewField[]; split: boolean }>()
const sides = ['left', 'right'] as const
type Side = typeof sides[number]
const modes = { keep: '留在原行', move: '移到新行', copy: '兩行保留' } as const
type Mode = keyof typeof modes

const definition = props.fields.find(({ letter }) => letter === 'CZ')
const parsed = parseFaanjyutSenses(definition?.source || '')
const chosen = ref<number[]>([])
const manual = reactive<Record<Side, RowValues>>({ left: {}, right: {} })
const confirmed = reactive<Record<string, boolean>>({})
const accepted = ref(false)
const assignment = reactive<Record<string, Mode>>({})
const theme = props.fields.filter((field) => field.group === 'theme')
const themeSearch = ref('')
const themeConflict = theme.some((field) => field.source && field.target && field.source !== field.target)
function themeValues(read: (field: ReviewField) => string): ThemeValues {
  const result = { DI: '', DJ: '', DK: '' }
  for (const field of theme) result[field.letter as keyof ThemeValues] = read(field)
  return result
}
const sourceTheme = themeValues((field) => field.source)
const targetTheme = themeValues((field) => field.target)
const mergedTheme = computed(() => themeValues((field) => manual.left[field.id] ?? ''))
const pathLabel = (path: ThemeValues) => Object.values(path).filter(Boolean).join(' › ') || '空白'
function setTheme(path: ThemeValues) {
  themeSearch.value = ''
  for (const field of theme) pick(field, path[field.letter as keyof ThemeValues])
}
if (!props.split) {
  for (const field of props.fields) {
    manual.left[field.id] = field.group === 'theme' && themeConflict ? field.target : field.target || field.source
  }
}

function number(index: number) {
  if (index < 1 || index > 50) return String(index)
  return String.fromCodePoint(index <= 20 ? 0x245f + index : index <= 35 ? 0x323c + index : 0x328d + index)
}

const mapping = computed(() => {
  if (definition && sides.some((side) => definition.id in manual[side])) {
    const actual = sides.map((side) => parseFaanjyutSenses(manual[side][definition.id] ?? suggested.value[side]).senses)
    return parsed.senses.map(({ text }) => actual.flatMap((senses, side) =>
      senses.filter((item) => item.text === text).map(({ index }) => (side ? '新' : '留') + number(index)),
    ).join('、') || '已手改，請核對')
  }
  let left = 0
  let right = 0
  return parsed.senses.map((_, i) => chosen.value.includes(i) ? '新' + number(++right) : '留' + number(++left))
})
const suggested = computed(() => {
  const left: string[] = []
  const right: string[] = []
  parsed.senses.forEach(({ text }, position) => {
    if (chosen.value.includes(position)) right.push(text)
    else left.push(text)
  })
  return { left: left.join('；'), right: right.join('；') }
})

const refsByField = new Map(props.fields.map((field) => [field.id, parseFaanjyutSenseReferences(field.source)]))
const chosenNumbers = computed(() => new Set(chosen.value.map((index) => parsed.senses[index]!.index)))
function recommend(field: ReviewField): Mode {
  if (field.group === 'theme') return 'keep'
  const refs = refsByField.get(field.id)!
  const moved = refs.filter((index) => chosenNumbers.value.has(index)).length
  return !moved ? 'keep' : moved === refs.length ? 'move' : 'copy'
}
function assigned(field: ReviewField) {
  return assignment[field.id] ?? recommend(field)
}
function included(field: ReviewField, side: Side) {
  return assigned(field) !== (side === 'left' ? 'move' : 'keep')
}
function assign(field: ReviewField, event: Event) {
  assignment[field.id] = (event.target as HTMLSelectElement).value as Mode
}
function assignGroup(items: ReviewField[], mode: Mode) {
  for (const item of items) assignment[item.id] = mode
}
function revise(field: ReviewField, side: Side, event: Event) {
  assignment[field.id] = assigned(field)
  manual[side][field.id] = (event.target as HTMLTextAreaElement).value
}
function pick(field: ReviewField, value: string) {
  manual.left[field.id] = value
  confirmed[field.id] = false
}
function conflict(field: ReviewField) {
  if (field.group === 'theme') return themeConflict && field === theme[0]
  return field.source && field.target && field.source !== field.target
}
const pending = computed(() => props.split ? [] : props.fields.filter((field) => conflict(field) && !confirmed[field.id]))
const sections = computed(() =>
  (Object.keys(reviewGroups) as Array<keyof typeof reviewGroups>).flatMap((group) => {
    const items = props.fields.filter((field) => field.group === group && (!props.split || field !== definition))
    if (!items.length) return []
    const kept = items.filter((item) => values.value[item.id]).length
    const moved = items.filter((item) => newValues.value?.[item.id]).length
    return [{ group, items, kept, moved }]
  }),
)

function splitValues(side: Side): RowValues {
  return Object.fromEntries(props.fields.map((field) => {
    const fallback = field === definition ? suggested.value[side] : field.source
    const value = field === definition || included(field, side) ? manual[side][field.id] ?? fallback : ''
    return [field.id, value.trim()]
  }))
}
const values = computed(() => props.split ? splitValues('left') : manual.left)
const newValues = computed(() => props.split ? splitValues('right') : undefined)
const review = computed(() => reviewRowValues(props.fields, values.value, newValues.value))
watch(review, () => { accepted.value = false })

const inputId = (id: string, side: Side) => `fj-review-${id}-${side}`
function focus(id: string, side: Side = 'left') {
  const key = theme.some((field) => field.id === id) ? 'fj-review-theme' : inputId(id, side)
  const input = document.getElementById(key)
  input?.focus()
  input?.scrollIntoView({ block: 'center' })
}

onMounted(() => {
  if (props.split) return
  const first = pending.value[0] ?? review.value.issues[0]
  if (first) focus(first.id)
})

defineExpose({
  ready: computed(() => !themeSearch.value.trim() && !pending.value.length && !review.value.errors.length && (!review.value.issues.length || accepted.value)),
  payload: computed(() => ({
    values: values.value,
    newValues: newValues.value,
    ackWarnings: accepted.value ? review.value.issues.map(({ message }) => message) : undefined,
  })),
})
</script>

<style scoped>
.review, .group, .issues, .source, label {
  display: grid;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
  overflow-wrap: anywhere;
}
.review { gap: 12px }
.line, .tools { display: flex; align-items: center; flex-wrap: wrap; gap: 6px }
.tools { background: var(--fj-surface-soft); padding: 6px }
.entry {
  display: grid;
  grid-template-columns: 2fr 3fr;
  align-items: start;
  gap: 10px;
  border-bottom: 1px solid var(--fj-hairline);
  padding: 4px 0 8px;
}
.pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px }
button {
  text-align: start;
  color: var(--jc-accent);
  cursor: pointer;
  padding: 2px 4px;
}
button:hover, button:focus-visible { background: var(--jc-accent-soft) }
select, textarea, .tools button {
  border: 1px solid var(--fj-border);
  padding: 4px 6px;
  background: var(--fj-surface);
}
textarea { width: 100%; resize: vertical }
textarea:focus { outline: 2px solid var(--jc-accent) }
.issues { max-height: 140px; overflow: auto; border-left: 3px solid var(--fj-warn); padding-left: 6px }
.warning, .issues button { color: var(--fj-warn) }
@media (max-width: 640px) {
  .entry { grid-template-columns: 1fr }
}
</style>
