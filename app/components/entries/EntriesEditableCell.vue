<template>
  <td
    class="cell-td px-1 py-1 border-r border-gray-200 dark:border-gray-700 relative transition-[box-shadow]"
    :class="[
      isSelected && !isEditing && 'ring-2 ring-primary/60 ring-inset',
      wrap && 'cell-td-wrap',
      col.key === 'headword' && 'jc-headword-rare-font',
      !canEdit && 'cursor-default',
      hasValidationMatches && !isEditing && 'cell-has-validation-warning'
    ]"
    :style="cellContainerStyle"
    @click="$emit('click', $event)"
  >
    <!-- 編輯態 -->
    <template v-if="isEditing">
      <!-- 主題列：禁止編輯，點擊時展開；需轉發 keydown 以便 Tab/Enter/Escape 由表格處理 -->
      <template v-if="col.type === 'theme'">
        <div
          ref="themeEditWrapperRef"
          class="cell-inline-input flex flex-col gap-0.5 w-full min-h-[2rem] px-2 py-1 text-sm rounded bg-white dark:bg-gray-900 border border-primary/80 focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/40 focus:ring-inset"
          tabindex="-1"
          @keydown="$emit('keydown', $event)"
          @blur="$emit('blur')"
        >
          <div class="flex gap-1 items-center min-h-[24px]">
            <UTooltip
              v-if="themePath"
              :text="themePath"
              :ui="{ content: 'max-w-xs' }"
            >
              <div
                class="flex-1 px-0 py-0 text-sm min-h-[24px] cursor-pointer rounded hover:bg-[var(--jc-accent-soft)] dark:hover:bg-red-950/10 transition-colors truncate"
              >
                {{ displayText }}
              </div>
            </UTooltip>
            <div
              v-else
              class="flex-1 px-0 py-0 text-sm text-gray-400 min-h-[24px] cursor-pointer rounded hover:bg-[var(--jc-accent-soft)] dark:hover:bg-red-950/10 transition-colors"
            >
              選擇分類
            </div>
            <div class="flex items-center gap-1 flex-shrink-0" @click.stop>
              <UButton
                v-if="canEdit && showAiTheme"
                color="primary"
                variant="ghost"
                size="xs"
                icon="i-heroicons-sparkles"
                title="AI 分類"
                class="flex-shrink-0"
                :loading="aiLoadingTheme"
                @click="$emit('ai-theme')"
              />
              <UButton
                color="neutral"
                variant="ghost"
                size="xs"
                :icon="isThemeExpanded ? 'i-heroicons-chevron-up' : 'i-heroicons-chevron-down'"
                :title="isThemeExpanded ? '收起' : '展開選擇分類'"
                class="flex-shrink-0"
                @click="$emit('theme-expand-click')"
              />
            </div>
          </div>
          <!-- AI 建議提示 -->
          <div
            v-if="themeExpandHint"
            class="flex items-center justify-between px-1 py-0.5 min-h-[24px] bg-blue-50 dark:bg-blue-900/20 rounded"
            @click.stop
          >
            <span class="text-xs text-blue-600 dark:text-blue-400 break-words">
              {{ themeExpandHint }}
            </span>
            <div class="flex items-center gap-1">
              <UButton
                color="primary"
                size="xs"
                @click="$emit('accept-theme-ai')"
              >
                接受
              </UButton>
              <UButton
                color="neutral"
                variant="ghost"
                size="xs"
                @click="$emit('dismiss-theme-ai')"
              >
                忽略
              </UButton>
            </div>
          </div>
        </div>
      </template>
      <!-- 文本輸入（包括粵拼） -->
      <textarea
        v-else-if="col.type === 'text' || col.type === 'phonetic'"
        :ref="(el: any) => $emit('setRef', el)"
        :value="editValue"
        class="cell-inline-input cell-inline-textarea w-full px-2 py-1 text-sm rounded bg-white dark:bg-gray-900 border border-primary/80 focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/40 resize-none min-h-[2rem] max-h-[240px] overflow-y-hidden"
        rows="1"
        :class="{ 'font-mono': col.type === 'phonetic' }"
        @input="onTextareaInput($event)"
        @keydown="$emit('keydown', $event)"
        @blur="$emit('blur')"
      />
      <!-- 下拉選擇 -->
      <select
        v-else-if="col.type === 'select'"
        :ref="(el: any) => $emit('setRef', el)"
        :value="editValue"
        class="cell-inline-input w-full px-2 py-1 text-sm rounded bg-white dark:bg-gray-900 border border-primary/80 focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/40"
        @change="(e: Event) => $emit('update:editValue', (e.target as HTMLSelectElement).value)"
        @keydown="$emit('keydown', $event)"
        @blur="$emit('blur')"
      >
        <option v-for="opt in columnOptions" :key="opt.value" :value="opt.value">
          {{ opt.label }}
        </option>
      </select>
      <div
        v-if="activeAISuggestionHint"
        class="mt-1 flex items-start justify-between gap-2 px-2 py-1.5 rounded bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-800"
        @click.stop
      >
        <div class="min-w-0">
          <div class="flex items-center gap-1 text-xs font-medium text-purple-600 dark:text-purple-300">
            <UIcon name="i-heroicons-sparkles" class="w-3.5 h-3.5 flex-shrink-0" />
            <span>{{ aiSuggestionHintTitle }}</span>
          </div>
          <p class="mt-0.5 text-xs text-gray-700 dark:text-gray-300 whitespace-normal break-words">
            {{ activeAISuggestionHint }}
          </p>
        </div>
        <div class="flex items-center gap-1 flex-shrink-0">
          <UButton color="neutral" variant="ghost" size="xs" @click="$emit('dismiss-ai-suggestion')">
            關閉
          </UButton>
          <UButton color="primary" size="xs" @click="$emit('accept-ai-suggestion')">
            採納
          </UButton>
        </div>
      </div>
    </template>
    <!-- 顯示態 -->
    <template v-else>
      <div class="flex flex-col gap-0.5">
        <!-- 第一行：內容 + 右側按鈕 -->
        <div
          class="flex gap-1"
          :class="showExpand && !expandHint ? 'items-end' : 'items-center'"
        >
          <!-- 主題顯示（帶 tooltip 顯示完整路徑），與其他列一致：換行 + 超過高度省略 -->
          <template v-if="col.type === 'theme'">
            <UTooltip
              v-if="themePath"
              :text="themePath"
              :ui="{ content: 'max-w-xs' }"
            >
              <div
                class="flex-1 px-2 py-1 text-sm min-h-[24px] cursor-text rounded hover:bg-[var(--jc-accent-soft)] dark:hover:bg-red-950/10 transition-colors overflow-hidden"
                :class="[
                  cellClass,
                  overlayClassNames,
                  wrap ? 'cell-display-wrap whitespace-pre-wrap break-words line-clamp-4' : 'truncate'
                ]"
                :title="overlayTitle"
              >
                {{ displayText }}
              </div>
            </UTooltip>
            <div
              v-else
              class="flex-1 px-2 py-1 text-sm text-gray-400 min-h-[24px] cursor-text rounded hover:bg-[var(--jc-accent-soft)] dark:hover:bg-red-950/10 transition-colors"
              :class="[cellClass, overlayClassNames]"
              :title="overlayTitle"
            >
              選擇分類
            </div>
          </template>
          <!-- 普通文本顯示 -->
          <div
            v-else
            class="flex-1 px-2 py-1 text-sm min-h-[24px] cursor-text rounded hover:bg-[var(--jc-accent-soft)] dark:hover:bg-red-950/10 transition-colors"
            :class="[
              cellClass,
              overlayClassNames,
              wrap ? 'cell-display-wrap whitespace-pre-wrap break-words line-clamp-4' : 'truncate'
            ]"
            :title="overlayTitle"
          >
            {{ displayText }}
            <FaanjyutSourceBadge
              v-if="col.key === 'headword' && showSourceBadge"
              :lexeme-id="sourceLexemeId"
              class="ml-1"
            />
            <UBadge
              v-if="showPendingRevision"
              color="warning"
              variant="subtle"
              size="xs"
              class="ml-1"
            >
              修訂待審
            </UBadge>
          </div>
          <!-- 按鈕區 -->
          <div class="flex items-center gap-1 flex-shrink-0" @click.stop>
            <UTooltip
              v-if="hasValidationMatches"
              :text="validationOverlayTitle"
              :ui="{ content: 'max-w-xs whitespace-pre-wrap' }"
            >
              <UIcon
                name="i-heroicons-exclamation-triangle"
                class="w-4 h-4 text-amber-600 dark:text-amber-300 cursor-help flex-shrink-0"
                aria-label="驗證警告"
                :title="validationOverlayTitle"
              />
            </UTooltip>
            <UTooltip
              v-if="reviewNotes"
              :text="reviewNotes"
              :ui="{ content: 'max-w-xs whitespace-pre-wrap' }"
            >
              <UIcon
                name="i-heroicons-information-circle"
                class="w-4 h-4 text-amber-500 cursor-help flex-shrink-0"
              />
            </UTooltip>
            <UButton
              v-if="canEdit && showAiDefinition"
              color="primary"
              variant="ghost"
              size="xs"
              icon="i-heroicons-sparkles"
              title="AI 釋義"
              class="flex-shrink-0"
              :loading="aiLoadingDefinition"
              @click="$emit('ai-definition')"
            />
            <UButton
              v-if="canEdit && showAiTheme"
              color="primary"
              variant="ghost"
              size="xs"
              icon="i-heroicons-sparkles"
              title="AI 分類"
              class="flex-shrink-0"
              :loading="aiLoadingTheme"
              @click="$emit('ai-theme')"
            />
            <UButton
              v-if="canEdit && showAiRegister"
              color="primary"
              variant="ghost"
              size="xs"
              icon="i-heroicons-sparkles"
              title="AI 語域"
              class="flex-shrink-0"
              :loading="aiLoadingRegister"
              @click="$emit('ai-register')"
            />
            <UButton
              v-if="showExpand && !expandHint"
              color="neutral"
              variant="ghost"
              size="xs"
              :icon="isExpanded ? 'i-heroicons-chevron-up' : 'i-heroicons-chevron-down'"
              :title="isExpanded ? '收起釋義詳情' : '展開釋義詳情（例句、分義項）'"
              class="flex-shrink-0"
              @click="$emit('expand-click')"
            />
          </div>
        </div>
        <div
          v-if="activeAISuggestionHint"
          class="mx-1 px-2 py-1.5 rounded bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-800"
          @click.stop
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-1 text-xs font-medium text-purple-600 dark:text-purple-300">
                <UIcon name="i-heroicons-sparkles" class="w-3.5 h-3.5 flex-shrink-0" />
                <span>{{ aiSuggestionHintTitle }}</span>
              </div>
              <p class="mt-0.5 text-xs text-gray-700 dark:text-gray-300 whitespace-normal break-words">
                {{ activeAISuggestionHint }}
              </p>
            </div>
            <div class="flex items-center gap-1 flex-shrink-0">
              <UButton color="neutral" variant="ghost" size="xs" @click="$emit('dismiss-ai-suggestion')">
                關閉
              </UButton>
              <UButton color="primary" size="xs" @click="$emit('accept-ai-suggestion')">
                採納
              </UButton>
            </div>
          </div>
        </div>
        <!-- 第二行：展開提示 -->
        <div
          v-if="showExpand && expandHint"
          class="flex items-center justify-between px-1 py-0.5 min-h-[24px]"
          @click.stop
        >
          <span
            class="text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap"
            :title="`${expandHint}，點擊展開查看`"
          >
            {{ expandHint }}
          </span>
          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            :icon="isExpanded ? 'i-heroicons-chevron-up' : 'i-heroicons-chevron-down'"
            :title="isExpanded ? '收起釋義詳情' : '展開釋義詳情（例句、分義項）'"
            class="flex-shrink-0"
            @click="$emit('expand-click')"
          />
        </div>
        <!-- 詞頭異形數量提示，例如「1 異形」「3 異形」 -->
        <div
          v-if="col.key === 'headword' && headwordExpandHint"
          class="flex items-center px-2 py-0.5 min-h-[20px]"
        >
          <span
            class="text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap"
            :title="headwordExpandHint"
          >
            {{ headwordExpandHint }}
          </span>
        </div>
        <!-- 粵拼多讀音提示，例如「3 其他讀音」 -->
        <div
          v-if="col.key === 'phonetic' && phoneticHint"
          class="flex items-center px-2 py-0.5 min-h-[20px]"
        >
          <span
            class="text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap"
            :title="phoneticHint"
          >
            {{ phoneticHint }}
          </span>
        </div>
      </div>
    </template>
  </td>
</template>

<script setup lang="ts">
import type { EntryCellOverlayMeta } from '~/composables/useEntriesRuleOverlays'
import { getThemePathById } from '~/composables/useThemeData'
import FaanjyutSourceBadge from '~/components/entries/FaanjyutSourceBadge.vue'

const MAX_TEXTAREA_HEIGHT_PX = 240

const themeEditWrapperRef = ref<HTMLElement | null>(null)

const props = withDefaults(
  defineProps<{
    col: { key: string; type: string; width?: string }
    /** 是否可編輯此詞條（貢獻者僅自己創建的可編輯） */
    canEdit?: boolean
    isEditing: boolean
    editValue: any
    displayText: string
    cellClass: string
    wrap: boolean
    isSelected: boolean
    columnOptions?: { value: string; label: string }[]
    reviewNotes?: string
    showAiDefinition?: boolean
    showAiTheme?: boolean
    showAiRegister?: boolean
    aiLoadingDefinition?: boolean
    /** 行內釋義建議正在加載（輸入粵拼時後台拉取） */
    aiLoadingInlineDefinition?: boolean
    aiLoadingTheme?: boolean
    aiLoadingRegister?: boolean
    showExpand?: boolean
    isExpanded?: boolean
    expandHint?: string
    /** 詞頭展開狀態 */
    isHeadwordExpanded?: boolean
    /** 詞頭展開提示文字 */
    headwordExpandHint?: string
    /** 詞頭列來源小標（泛粵）：代表字後顯示「泛」標並提示唯讀來源 */
    showSourceBadge?: boolean
    /** 泛粵詞語組 ID（配合 showSourceBadge，供小標跳轉） */
    sourceLexemeId?: string
    /** 粵拼多讀音提示文字（例如「3 其他讀音」） */
    phoneticHint?: string
    /** 主題 ID，用於顯示 tooltip 路徑 */
    themeId?: number
    /** 主題展開狀態 */
    isThemeExpanded?: boolean
    /** 主題 AI 建議提示文字 */
    themeExpandHint?: string
    aiSuggestionHint?: string
    aiSuggestionHintTitle?: string
    /** 只讀規則覆蓋 metadata，用於條件格式及驗證警告 */
    cellMeta?: EntryCellOverlayMeta
    showPendingRevision?: boolean
  }>(),
  {
    canEdit: true,
    columnOptions: () => [],
    reviewNotes: '',
    showAiDefinition: false,
    showAiTheme: false,
    showAiRegister: false,
    aiLoadingDefinition: false,
    aiLoadingInlineDefinition: false,
    aiLoadingTheme: false,
    aiLoadingRegister: false,
    showExpand: false,
    isExpanded: false,
    expandHint: '',
    isHeadwordExpanded: false,
    headwordExpandHint: '',
    showSourceBadge: false,
    sourceLexemeId: '',
    themeId: undefined,
    isThemeExpanded: false,
    themeExpandHint: '',
    aiSuggestionHint: '',
    aiSuggestionHintTitle: 'AI 建議',
    showPendingRevision: false
  }
)

watch(
  () => props.isEditing && props.col.type === 'theme',
  (editing) => {
    if (editing) {
      nextTick(() => themeEditWrapperRef.value?.focus())
    }
  }
)

const cellContainerStyle = computed(() => props.cellMeta?.style ?? {})

const overlayClassNames = computed(() => props.cellMeta?.classNames ?? [])
const overlayTitle = computed(() => props.cellMeta?.tooltipText || undefined)
const validationOverlayTitle = computed(() => props.cellMeta?.validationTooltipText || props.cellMeta?.tooltipText || '驗證警告')
const hasValidationMatches = computed(() => (props.cellMeta?.validationMatches.length ?? 0) > 0)
const activeAISuggestionHint = computed(() => props.aiSuggestionHint || props.themeExpandHint)

// 主題完整路徑（用於 tooltip）
const themePath = computed(() => {
  if (props.col.type !== 'theme' || !props.themeId) return ''
  return getThemePathById(props.themeId)
})

function onTextareaInput(event: Event) {
  const target = event.target as HTMLTextAreaElement
  if (target) {
    emit('update:editValue', target.value)
    target.style.height = 'auto'
    const h = Math.min(target.scrollHeight, MAX_TEXTAREA_HEIGHT_PX)
    target.style.height = `${h}px`
    target.style.overflowY = target.scrollHeight > MAX_TEXTAREA_HEIGHT_PX ? 'auto' : 'hidden'
  }
}

const emit = defineEmits<{
  click: [event: MouseEvent]
  'update:editValue': [value: any]
  keydown: [event: KeyboardEvent]
  blur: []
  setRef: [el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null]
  'ai-definition': []
  'ai-theme': []
  'ai-register': []
  'expand-click': []
  'headword-expand-click': []
  'theme-expand-click': []
  'accept-theme-ai': []
  'dismiss-theme-ai': []
  'accept-ai-suggestion': []
  'dismiss-ai-suggestion': []
}>()
</script>
