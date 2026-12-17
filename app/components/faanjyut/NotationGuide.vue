<template>
  <UPopover v-if="rules.length">
    <button type="button" class="text-xs whitespace-nowrap text-primary px-1" @mousedown.prevent>記法</button>
    <template #content>
      <div class="p-3 text-sm max-w-[min(90vw,420px)] max-h-[60vh] overflow-auto">
        <strong>{{ column?.label }}</strong>
        <p v-if="column?.sourceColumnLetter === 'A'" class="mt-1">綜合音由維護者參照各地方音擬訂，用來比對本地音與詞義。</p>
        <dl class="mt-2 grid gap-x-3 gap-y-2 grid-cols-[auto_1fr]">
          <template v-for="[example, meaning] in rules" :key="example">
            <dt class="font-medium">{{ example }}</dt><dd>{{ meaning }}</dd>
          </template>
        </dl>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import type { WorkspaceColumn } from '~/types/faanjyut-workspace'
const props = defineProps<{ column?: WorkspaceColumn }>()
const rules = computed(() => {
  const c = props.column
  if (c?.sourceColumnLetter === 'A') return [['n.', '特殊擬構前綴'], ['?', '資料不足，綜合音待定'], ['!', '原表新增詞條時留下的標記']]
  if (c?.sourceColumnLetter === 'I') return [['標記', '提醒本行有待核對的問題，詳情寫在本格備註。']]
  if (c?.sourceRole === 'domestic') return [
    ['空格', '未知'], ['_', '確認無此詞'], ['?', '不確定有沒有這個詞'], ['jam1?', '義存疑'],
    ['jam1/jik6', '同義異讀，主要讀 jam1'], ['jam1①；jam2②', '按號碼對應義項，其他義項沒有'],
    ['jam1③', '只表示③'], ['jam1^④', '除④外其餘義項都有'], ['jam1③^④^⑤', '有③，沒有④和⑤'],
    ['其他寫法', '以下寫法尚未達成共識'], ['?jam1', '讀音存疑'], ['jam1罕', '義罕見'],
    ['jam1③[⑤]', '有③，⑤少用'], ['jam1/jik6(siu2)', 'siu2 是罕見讀音'],
    ['jam1②；jam2', 'jam1 表示②，jam2 表示其餘義項'],
  ]
  if (c?.sourceRole === 'external') return [
    ['音', '原文、轉寫或 IPA 至少一種。多項並列時取一項為主，其餘放在括號內。'],
    ['/ȵiɪŋ13/[臨海]', 'IPA 通常加斜線，明顯是 IPA 或全列以 IPA 為主時可省。'],
    ['gyaiz: 聊，聊天[金城江]', '詞義與粵義有出入時補充釋義。音用半角標點，釋義用全角標點。'],
    ['trầu, trù[乂][河靜]', '多個地名分開標示。半角標點後留空格，括號除外。'],
    ['xe53[普米|木里, 瓦廠]', '多語列標明語言，豎線後寫地名。單一語種沿用默認時可省。'],
    ['nhàu𦈂; nhầu擾', '可附對應方塊字。多音可用逗號、分號或斜線並列。'],
  ]
  return []
})
</script>
