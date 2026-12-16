<template>
  <span class="fj-cell-text" :class="{ definition }"
    :style="density && !definition ? { WebkitLineClamp: density === 'comfortable' ? 3 : density === 'ultra' ? 1 : 2 } : undefined">
    <span v-for="(line, i) in lines" :key="i" class="line"><span
      v-if="line.index" class="index">{{ line.index }}. </span><span
      v-for="(part, j) in line.parts" :key="j" :class="part.kind">{{ part.text }}</span></span>
  </span>
</template>

<script setup lang="ts">
import type { WorkspaceDensity } from '~/types/faanjyut-workspace'
import { parseFaanjyutSenses } from '~shared/faanjyut-senses'

const props = defineProps<{ text: string; definition?: boolean; density?: WorkspaceDensity }>()

function tokenize(value: string) {
  const pattern = /([①-⑳㉑-㉟㊱-㊿]|\{\d+\})|(『[^』]*』|「[^」]*」|〔[^〕]*〕|（[^）]*）|\[[^\]]*\])|([;；｜/～*])|(?<=[a-zA-Z])(\d{1,2})/gu
  const parts = []
  let start = 0
  for (const match of value.matchAll(pattern)) {
    if (match.index > start) parts.push({ text: value.slice(start, match.index), kind: '' })
    parts.push({ text: match[0], kind: match[1] ? 'index' : match[2] ? 'example' : match[3] ? 'separator' : 'tone' })
    start = match.index + match[0].length
  }
  if (start < value.length) parts.push({ text: value.slice(start), kind: '' })
  return parts
}

const lines = computed(() => {
  if (props.definition) {
    const { senses, warnings } = parseFaanjyutSenses(props.text)
    if (senses.length && !warnings.length) {
      const numbered = senses.length > 1 || /\{\d+\}/.test(props.text)
      return senses.map(s => ({ index: numbered ? s.index : null, parts: tokenize(s.text) }))
    }
  }
  return [{ index: null, parts: tokenize(props.text) }]
})
</script>

<style scoped>
.fj-cell-text {
  width: 100%;
  text-align: center;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.definition {
  display: block;
  text-align: left;
  line-height: 1.55;
  padding-block: 3px;
}
.definition .line { display: block; }
.line + .line { margin-top: 2px; }
.index, .tone { color: color-mix(in srgb, currentColor 68%, #3885ce); font-weight: 600; }
.index { font-variant-numeric: tabular-nums; }
.example { color: color-mix(in srgb, currentColor 74%, #179081); }
.separator { opacity: .68; }
</style>
