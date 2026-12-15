<template>
  <div class="summary">
    <dl v-for="item in counts" :key="item.columnId">
      <dt>{{ labels.get(item.columnId) || item.columnId }}</dt>
      <dd v-if="item.filled">補入 {{ item.filled }}</dd>
      <dd v-if="item.edited">改寫 {{ item.edited }}</dd>
      <dd v-if="item.absent">無此詞 {{ item.absent }}</dd>
      <dd v-if="item.cleared">清空 {{ item.cleared }}</dd>
      <dd v-if="item.restored">恢復未填 {{ item.restored }}</dd>
    </dl>
  </div>
</template>

<script setup lang="ts">
import type { BatchCounts } from '~shared/faanjyut-batch'
defineProps<{ counts: (BatchCounts & { columnId: string })[]; labels: Map<string, string> }>()
</script>

<style scoped>
.summary { max-height: 18vh; overflow: auto; font-size: .8rem; }
dl { display: flex; flex-wrap: wrap; gap: 2px .75rem; align-items: baseline; padding: .2rem 0; }
dt { font-weight: 600; }
dd { font-variant-numeric: tabular-nums; }
</style>
