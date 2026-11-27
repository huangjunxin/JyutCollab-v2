<template>
  <div class="px-4 py-3 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50">
    <!-- 標題欄 -->
    <div class="flex items-center justify-between mb-3">
      <h4 class="text-sm font-medium text-gray-700 dark:text-gray-300">主題分類</h4>
      <UButton
        color="neutral"
        variant="ghost"
        size="xs"
        icon="i-heroicons-chevron-up"
        @click="$emit('close')"
      >
        收起
      </UButton>
    </div>

    <!-- 手動選擇區域 -->
    <div class="space-y-3" :class="aiSuggestion && !readOnly ? 'mb-4' : ''">
      <div class="flex items-center justify-between">
        <div class="text-xs text-gray-500 dark:text-gray-400">
          {{ readOnly ? '當前分類：' : '選擇分類：' }}
        </div>
        <UButton
          v-if="!readOnly && entry.headword?.display"
          color="primary"
          variant="ghost"
          size="xs"
          icon="i-heroicons-sparkles"
          :loading="aiLoading"
          @click="$emit('ai-categorize')"
        >
          AI 分類
        </UButton>
      </div>

      <!-- 搜索框 -->
      <div v-if="!readOnly" class="relative">
        <UInput
          v-model="searchQuery"
          placeholder="搜索主題分類..."
          icon="i-heroicons-magnifying-glass"
          size="sm"
          color="neutral"
          variant="outline"
          class="w-full"
        />
      </div>

      <!-- 搜索結果列表 -->
      <div v-if="!readOnly && searchQuery.trim() && searchResults.length > 0" class="max-h-64 overflow-y-auto border border-gray-200 dark:border-gray-600 rounded-lg divide-y divide-gray-100 dark:divide-gray-700 bg-white dark:bg-gray-900">
        <div
          v-for="result in searchResults"
          :key="result.theme.id"
          class="px-3 py-2 cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
          @click="selectSearchResult(result)"
        >
          <div class="text-sm font-medium text-gray-800 dark:text-gray-200">
            {{ result.theme.name }}
          </div>
          <div class="text-xs text-gray-400 dark:text-gray-500 mt-0.5">
            {{ result.theme.path }}
          </div>
        </div>
      </div>
      <div v-else-if="!readOnly && searchQuery.trim() && searchResults.length === 0" class="text-xs text-gray-400 dark:text-gray-500 text-center py-3">
        無匹配結果
      </div>

      <!-- 分隔線 + 瀏覽切換 -->
      <div v-if="!readOnly" class="relative my-2">
        <div class="absolute inset-0 flex items-center">
          <div class="w-full border-t border-gray-200 dark:border-gray-600"></div>
        </div>
        <div class="relative flex justify-center">
          <button
            type="button"
            class="px-2 text-xs text-gray-400 dark:text-gray-500 bg-gray-50 dark:bg-gray-800/50 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
            @click="showBrowser = !showBrowser"
          >
            {{ showBrowser ? '收起分類瀏覽 ▴' : '或按分類瀏覽 ▾' }}
          </button>
        </div>
      </div>

      <!-- 三級選擇器（折疊） -->
      <div v-if="!readOnly && showBrowser" class="grid grid-cols-3 gap-3">
        <!-- 一級分類 -->
        <div>
          <label class="block text-xs text-gray-500 dark:text-gray-400 mb-1">一級分類</label>
          <USelectMenu
            v-model="selectedLevel1"
            :items="level1Options"
            value-key="value"
            placeholder="選擇大類"
            size="sm"
            class="w-full"
            @update:model-value="onLevel1Select"
          />
        </div>
        <!-- 二級分類 -->
        <div>
          <label class="block text-xs text-gray-500 dark:text-gray-400 mb-1">二級分類</label>
          <USelectMenu
            v-model="selectedLevel2"
            :items="level2Options"
            value-key="value"
            placeholder="選擇"
            size="sm"
            class="w-full"
            :disabled="!selectedLevel1"
            @update:model-value="onLevel2Select"
          />
        </div>
        <!-- 三級分類 -->
        <div>
          <label class="block text-xs text-gray-500 dark:text-gray-400 mb-1">三級分類</label>
          <USelectMenu
            v-model="selectedLevel3"
            :items="level3Options"
            value-key="value"
            placeholder="選擇"
            size="sm"
            class="w-full"
            :disabled="!selectedLevel2"
            :search-input="{ placeholder: '搜索...' }"
            @update:model-value="onLevel3Select"
          />
        </div>
      </div>

      <!-- 當前選擇預覽 -->
      <div v-if="selectedThemePreview" class="text-xs text-gray-500 dark:text-gray-400">
        已選擇: {{ selectedThemePreview }}
      </div>
      <div v-else-if="readOnly" class="text-xs text-gray-400 dark:text-gray-500">
        尚未選擇分類
      </div>
    </div>

    <!-- AI 建議區域 -->
    <div v-if="aiSuggestion && !readOnly" class="space-y-2">
      <!-- 第一候選（最高信心度） -->
      <div class="p-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20 overflow-hidden">
        <div class="flex items-start gap-2">
          <UIcon name="i-heroicons-sparkles" class="w-4 h-4 text-blue-600 mt-0.5 flex-shrink-0" />
          <div class="flex-1 min-w-0 break-words">
            <div class="flex items-center gap-2">
              <span class="text-xs font-bold text-blue-500">🥇</span>
              <span class="text-sm font-medium text-blue-800 dark:text-blue-200">
                AI 建議: {{ aiSuggestion.level3Name }}
              </span>
              <span v-if="aiSuggestion.confidence" class="text-xs text-blue-500 font-medium">{{ Math.round(aiSuggestion.confidence * 100) }}%</span>
            </div>
            <div class="text-xs text-blue-600 dark:text-blue-400 mt-0.5">
              {{ aiSuggestion.level1Name }} > {{ aiSuggestion.level2Name }}
            </div>
            <div v-if="aiSuggestion.explanation" class="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {{ aiSuggestion.explanation }}
            </div>
          </div>
          <div class="flex items-center gap-1 flex-shrink-0">
            <UButton
              color="primary"
              size="xs"
              @click="acceptAISuggestion"
            >
              接受
            </UButton>
            <UButton
              color="neutral"
              variant="ghost"
              size="xs"
              @click="$emit('dismiss-ai')"
            >
              忽略
            </UButton>
          </div>
        </div>
      </div>

      <!-- 第二、三候選 -->
      <div
        v-for="(alt, index) in aiSuggestion.alternatives"
        :key="index"
        class="p-2.5 rounded-lg border border-gray-200 dark:border-gray-600 bg-white/50 dark:bg-gray-800/30 overflow-hidden"
      >
        <div class="flex items-start gap-2">
          <span class="text-xs font-bold text-gray-400 mt-0.5 flex-shrink-0">{{ ['🥈', '🥉'][index] || '📋' }}</span>
          <div class="flex-1 min-w-0 break-words">
            <div class="flex items-center gap-2">
              <span class="text-sm font-medium text-gray-700 dark:text-gray-300">
                {{ alt.level3Name }}
              </span>
              <span v-if="alt.confidence" class="text-xs text-gray-400">{{ Math.round(alt.confidence * 100) }}%</span>
            </div>
            <div class="text-xs text-gray-400 dark:text-gray-500 mt-0.5">
              {{ alt.level1Name }} > {{ alt.level2Name }}
            </div>
            <div v-if="alt.explanation" class="text-xs text-gray-400 dark:text-gray-500 mt-1">
              {{ alt.explanation }}
            </div>
          </div>
          <UButton
            color="neutral"
            variant="outline"
            size="xs"
            @click="emit('accept-ai', alt)"
          >
            選擇 ({{ index + 2 }})
          </UButton>
        </div>
      </div>

      <!-- 提示文字 -->
      <p class="text-xs text-gray-400 dark:text-gray-500 px-1">
        💡 分類不準確？可以先填寫<span class="font-medium text-gray-500 dark:text-gray-400">釋義</span>，然後重新點擊 AI 按鈕 🔄
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  getLevel1Themes,
  getLevel2ThemesByLevel1,
  getLevel3ThemesByLevel2,
  getThemeById,
  searchThemes,
  type ScoredTheme
} from '~/composables/useThemeData'

interface AISuggestion {
  level1Name: string
  level2Name: string
  level3Name: string
  level1Id: number
  level2Id: number
  level3Id: number
  confidence?: number
  explanation?: string
  alternatives?: AISuggestion[]
}

const props = withDefaults(defineProps<{
  entry: any
  readOnly?: boolean
  aiSuggestion?: AISuggestion | null
  aiLoading?: boolean
}>(), {
  readOnly: false,
  aiSuggestion: null,
  aiLoading: false
})

const emit = defineEmits<{
  close: []
  'update:theme': [theme: {
    level1: string
    level2: string
    level3: string
    level1Id: number
    level2Id: number
    level3Id: number
  }]
  'dismiss-ai': []
  'accept-ai': [theme: AISuggestion]
  'ai-categorize': []
}>()

// 搜索狀態
const searchQuery = ref('')
const showBrowser = ref(false)

// 搜索結果（按匹配度排序，computed 自動響應 searchQuery 變化）
const searchResults = computed(() => {
  if (!searchQuery.value.trim()) return []
  return searchThemes(searchQuery.value)
})

// 選擇搜索結果
function selectSearchResult(result: ScoredTheme) {
  const theme = result.theme
  selectedLevel1.value = theme.level1Id
  selectedLevel2.value = theme.level2Id
  selectedLevel3.value = theme.level3Id

  emit('update:theme', {
    level1: theme.level1Name,
    level2: theme.level2Name,
    level3: theme.level3Name,
    level1Id: theme.level1Id,
    level2Id: theme.level2Id,
    level3Id: theme.level3Id
  })
  props.entry._isDirty = true

  // 清空搜索框
  searchQuery.value = ''
}

// 一級分類選項（格式：一 人物）
const level1Options = computed(() => {
  return getLevel1Themes().map(t => ({
    value: t.id,
    label: `${t.chineseNum} ${t.name}`
  }))
})

// 當前選中的值
const selectedLevel1 = ref<number | undefined>(props.entry.theme?.level1Id || undefined)
const selectedLevel2 = ref<number | undefined>(props.entry.theme?.level2Id || undefined)
const selectedLevel3 = ref<number | undefined>(props.entry.theme?.level3Id || undefined)

function toThemeId(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    const id = Number(trimmed)
    return Number.isFinite(id) ? id : undefined
  }
  if (value && typeof value === 'object' && 'value' in value) {
    return toThemeId((value as { value?: unknown }).value)
  }
  return undefined
}

// 根據當前 level3Id 初始化
watchEffect(() => {
  const themeId = toThemeId(props.entry.theme?.level3Id)
  if (themeId) {
    const theme = getThemeById(themeId)
    if (theme) {
      selectedLevel1.value = theme.level1Id
      selectedLevel2.value = theme.level2Id
      selectedLevel3.value = theme.level3Id
    }
  }
})

// 二級分類選項（格式：A 人稱、指代）
const level2Options = computed(() => {
  if (!selectedLevel1.value) return []

  const themes = getLevel2ThemesByLevel1(selectedLevel1.value)
  return themes.map(t => ({
    value: t.id,
    label: `${t.letter} ${t.name}`
  }))
})

// 三級分類選項（基於選中的二級分類）
const level3Options = computed(() => {
  if (!selectedLevel2.value) return []

  const themes = getLevel3ThemesByLevel2(selectedLevel2.value)
  return themes.map(t => ({
    value: t.id,
    label: `${t.code} ${t.name}`
  }))
})

// 當一級分類變化時，重置二級和三級
function onLevel1Select(level1Id: unknown) {
  selectedLevel1.value = toThemeId(level1Id)
  selectedLevel2.value = undefined
  selectedLevel3.value = undefined
}

// 當二級分類變化時，重置三級
function onLevel2Select(level2Id: unknown) {
  selectedLevel2.value = toThemeId(level2Id)
  selectedLevel3.value = undefined
}

// 當前選擇預覽
const selectedThemePreview = computed(() => {
  if (!selectedLevel3.value) return ''
  const theme = getThemeById(selectedLevel3.value)
  if (!theme) return ''
  return `${theme.level1Name} > ${theme.level2Name} > ${theme.level3Name}`
})

// 選擇三級分類
function onLevel3Select(value: unknown) {
  const themeId = toThemeId(value)
  if (!themeId) return

  const theme = getThemeById(themeId)
  if (theme) {
    emit('update:theme', {
      level1: theme.level1Name,
      level2: theme.level2Name,
      level3: theme.level3Name,
      level1Id: theme.level1Id,
      level2Id: theme.level2Id,
      level3Id: theme.level3Id
    })
    // 標記為已修改
    props.entry._isDirty = true
  }
}

// 接受 AI 建議
function acceptAISuggestion() {
  if (props.aiSuggestion) {
    emit('accept-ai', props.aiSuggestion)
  }
}
</script>
