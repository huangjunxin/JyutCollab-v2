<template>
  <span class="fj-cell-text" :class="{ definition }">
    <span v-if="brief && definition && text && !lines[0]?.units[0]?.length" class="no-gloss">僅有示例</span>
    <span v-for="(line, i) in lines" :key="i" class="line"><span
      v-if="line.index" class="index">{{ line.index }}. </span><span
      v-for="(unit, j) in line.units" :key="j" :class="{ unit: phonetic }"><span
      v-for="(part, k) in unit" :key="k" :class="part.kind">{{ part.text }}</span></span></span>
  </span>
</template>

<script setup lang="ts">
import type { WorkspaceColumn } from '~/types/faanjyut-workspace'
import { definitionLines } from '~shared/faanjyut-senses'

const props = defineProps<{ text: string; definition?: boolean; brief?: boolean; column?: WorkspaceColumn }>()
const phonetic = computed(() => props.column?.sourceColumnLetter === 'A' || props.column?.sourceRole === 'domestic' || props.column?.sourceRole === 'external')

function tokenize(value: string) {
  const pattern = /([①-⑳㉑-㉟㊱-㊿]|\{\d+\})|(『[^』]*』|「[^」]*」|〔[^〕]*〕|（[^）]*）|\[[^\]]*\])|([;；｜/～*])|([?!^罕]|^n\.)|(?<=[a-zA-Z])(\d{1,2})/gu
  const parts = []
  let start = 0
  for (const match of value.matchAll(pattern)) {
    if (match.index > start) parts.push({ text: value.slice(start, match.index), kind: '' })
    parts.push({ text: match[0], kind: match[1] ? 'index' : match[2] ? 'example' : match[3] ? 'separator' : match[4] ? 'mark' : 'tone' })
    start = match.index + match[0].length
  }
  if (start < value.length) parts.push({ text: value.slice(start), kind: '' })
  return parts
}

const lines = computed(() => {
  if (props.definition) return definitionLines(props.text, props.brief)
    .map(s => ({ index: s.index, units: [tokenize(s.text)] }))
  const units = phonetic.value
    ? props.text.match(/\[[^\]]*\]|\/[^/\s]+\/(?=\[|\s|$)|[^/；;,\s[\]]+|[\s\S]/gu) ?? []
    : [props.text]
  return [{ index: null, units: units.map(tokenize) }]
})
</script>

<style scoped>
.fj-cell-text {
  width: 100%;
  text-align: center;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  display: block;
}
.unit { display: inline-block; max-width: 100%; vertical-align: top; }
.mark { font-weight: 700; color: color-mix(in srgb, currentColor 73%, #e55816); }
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
.no-gloss { font-style: italic; }
.no-gloss, .separator { opacity: .68; }
</style>
