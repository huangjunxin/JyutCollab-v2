<template>
  <div class="fj-workspace">
    <template v-if="isMobile">
      <FaanjyutMobileWorkbench
        :rows="rows"
        :columns="columns"
        :visible-columns="visibleColumns"
        :visible-column-ids="preferences.matrixColumns"
        :window-start="windowStart"
        :total-rows="orderedIds.length"
        :search-text="searchText"
        :scope="query.scope"
        :cell-filter="query.cellFilter"
        :has-active-filters="activeFilterChips.length > 0 || !!query.q || !!query.cellFilter"
        :loading="loading || loadingWindow"
        :write-enabled="writeEnabled"
        :is-admin="isAdmin"
        :can-create="canCreateLexeme"
        :draft-count="draftList.length"
        :is-dark="isDark"
        @update:search-text="searchText = $event"
        @update:scope="query.scope = $event as any"
        @update:cell-filter="query.cellFilter = $event as any"
        @search="applySearch"
        @reset-filters="resetFilters"
        @viewport="loadViewport"
        @load-next-window="loadViewport(windowStart + rows.length + 10)"
        @toggle-column="toggleColumnVisible"
        @save-cell="saveMobileCell"
        @open-detail="openMobileDetail"
        @open-comments="showComments"
        @open-history="showHistory"
        @open-create="createOpen = true"
        @open-drafts="draftsOpen = true"
        @open-activity="openPanel('activity')"
        @open-row-menu="openMobileRowMenu"
      >
        <template #grid>
          <FaanjyutWorkspaceGrid
            ref="grid"
            :ids="orderedIds"
            :rows="rows"
            :columns="visibleColumns"
            :widths="preferences.widths"
            :frozen-column-ids="preferences.frozenColumnIds"
            :selected="selected"
            :selection-range="selectionRange"
            :editing="editing"
            :edit-value="editing?.value || ''"
            :pending="pending"
            :drafts="drafts"
            :people="people"
            :locks="locks"
            :session-id="sessionId"
            :acquiring="acquiring"
            :write-enabled="writeEnabled"
            :loading="loading || loadingWindow"
            :density="preferences.density"
            :show-group-headers="preferences.showGroupHeaders"
            :is-dark="isDark"
            :is-search-hit="isCellSearchHit"
            @viewport="loadViewport"
            @select="select"
            @set-range="setSelectionRange"
            @begin="beginCell"
            @input="updateValue"
            @finish="finish"
            @navigate="navigate"
            @undo="undo"
            @redo="redo"
            @copy="copyCell"
            @paste-matrix="pasteMatrix"
            @batch-edit="batchEdit"
            @resize="resizeColumn"
            @reorder-columns="reorderColumns"
            @toggle-freeze="toggleFreeze"
            @column-menu="openColumnMenu"
            @cell-menu="openCellMenu"
            @row-menu="openRowMenu"
            @comments="showComments"
            @open-search="focusSearchInput"
            @open-jump="formulaBar?.openJump()"
            @open-command-palette="commandOpen = true"
          />
          <footer class="fj-mobile-status">
            <button v-if="selected" type="button" class="fj-button" @click="openPanel('detail')">詳情</button>
            <button v-if="selected" type="button" class="fj-button" @click="openPanel('comments')">批註</button>
            <button v-if="selected" type="button" class="fj-button" @click="openPanel('history')">歷史</button>
            <span class="fj-count ml-auto">
              {{ windowStart + (rows.length ? 1 : 0) }}–{{ windowStart + rows.length }} / {{ orderedIds.length }}
            </span>
          </footer>
        </template>
      </FaanjyutMobileWorkbench>
    </template>

    <template v-else>
      <header class="fj-topbar">
        <div class="fj-brand-meta">
          <h1>泛粵字表</h1>
          <span class="fj-count">
            {{ orderedIds.length.toLocaleString() }} 行 · {{ visibleColumns.length }}/{{ columns.length }} 列
          </span>
          <button
            type="button"
            class="fj-sync-pill"
            :class="syncStatus.tone"
            :title="syncStatus.title"
            @click="draftList.length ? (draftsOpen = true) : refreshAtAnchor()"
          >
            <span class="fj-sync-dot">●</span>
            <span>{{ syncStatus.label }}</span>
          </button>

          <UPopover>
            <button type="button" class="fj-peers-btn" title="在線協作者（點擊跳轉其所在格）">
              <span
                v-for="person in onlinePeople.slice(0, 4)"
                :key="person.userId"
                class="fj-avatar"
                :style="{ background: personColor(person.userId) }"
              >
                {{ (person.name || person.displayName || '協').slice(0, 1) }}
              </span>
              <span v-if="onlinePeople.length > 4" class="fj-avatar-more">+{{ onlinePeople.length - 4 }}</span>
              <span class="fj-peers-count">{{ onlineCount }}</span>
            </button>
            <template #content>
              <div class="fj-peers-popover">
                <div class="fj-peers-title">在線協作者</div>
                <button
                  v-for="person in onlinePeople"
                  :key="person.userId"
                  type="button"
                  class="fj-peer-row"
                  :disabled="!person.selected"
                  @click="followPeer(person)"
                >
                  <span class="fj-avatar" :style="{ background: personColor(person.userId) }">
                    {{ (person.name || person.displayName || '協').slice(0, 1) }}
                  </span>
                  <div class="min-w-0 flex-1 text-left">
                    <div class="font-semibold truncate">
                      {{ person.name || person.displayName || '協作者' }}
                    </div>
                    <div class="fj-count truncate">
                      {{ peerLocationText(person) }}
                    </div>
                  </div>
                  <span v-if="person.selected" class="fj-peer-go">前往</span>
                </button>
              </div>
            </template>
          </UPopover>
        </div>

        <form class="fj-search-group" @submit.prevent="applySearch">
          <select v-model="query.scope" class="fj-field" aria-label="搜尋範圍">
            <option value="all">全部資料</option>
            <option value="headword">字頭</option>
            <option value="definition">釋義</option>
            <option value="phonetic">方音</option>
            <option value="key">詞條鍵</option>
          </select>
          <input
            ref="searchInputEl"
            v-model="searchText"
            class="fj-field fj-search"
            placeholder="搜尋字頭、釋義、方音… (Ctrl+F)"
            aria-label="篩選字表"
            maxlength="100"
            @keydown.esc="resetFilters"
          />
          <button class="fj-button fj-primary" type="submit">篩選</button>
          <template v-if="query.q">
            <button type="button" class="fj-button" title="上一個命中格" @click="jumpSearchHit(-1)">
              ‹
            </button>
            <button type="button" class="fj-button" title="下一個命中格" @click="jumpSearchHit(1)">
              ›
            </button>
          </template>
          <select
            v-model="query.cellFilter"
            class="fj-field"
            aria-label="格狀態"
            @change="refreshAtAnchor"
          >
            <option value="">所有狀態</option>
            <option value="null">未填</option>
            <option value="normal">有值</option>
            <option value="absent">無此詞 (_)</option>
            <option value="cleared">已清空 (∅)</option>
          </select>
          <select
            v-if="query.cellFilter"
            v-model="query.match"
            class="fj-field"
            aria-label="狀態匹配方式"
            @change="refreshAtAnchor"
          >
            <option value="any">任一列</option>
            <option value="all">全部列</option>
          </select>
          <FaanjyutFilterPanel
            :columns="columns"
            :column-filters="query.columnFilters"
            :column-filter-logic="query.columnFilterLogic"
            :theme="query.theme"
            :row-mark="query.rowMark"
            :has-comments="query.hasComments"
            :source="query.source"
            :regex="query.regex"
            :sort-by="query.sortBy"
            :sort-dir="query.sortDir"
            :theme-options="themeOptions"
            :load-theme-options="loadThemeOptions"
            @apply="applyAdvancedFilter"
          />
        </form>

        <div class="fj-actions">
          <button
            v-if="canCreateLexeme"
            type="button"
            class="fj-button fj-primary"
            @click="createOpen = true"
          >
            新增詞條
          </button>
          <button
            type="button"
            class="fj-button"
            :class="{ 'fj-warn-btn': draftList.length > 0 }"
            @click="draftsOpen = true"
          >
            草稿<template v-if="draftList.length"> ({{ draftList.length }})</template>
          </button>
          <button type="button" class="fj-button" @click="openPanel('activity')">
            最近修改
          </button>
          <UPopover>
            <button type="button" class="fj-button">更多 ▾</button>
            <template #content>
              <div class="fj-more-menu">
                <button type="button" class="fj-more-item" @click="openPanel('trash')">
                  回收站
                </button>
                <NuxtLink v-if="isAdmin" class="fj-more-item" to="/faanjyut/import-batches">
                  導入報告
                </NuxtLink>
                <NuxtLink v-if="isAdmin" class="fj-more-item" to="/faanjyut/export">
                  導出
                </NuxtLink>
                <button type="button" class="fj-more-item" @click="refreshAtAnchor">
                  重新載入矩陣
                </button>
              </div>
            </template>
          </UPopover>
        </div>
      </header>

      <FaanjyutWorkspaceToolbar
        :columns="columns"
        :model-value="preferences.matrixColumns"
        :frozen-column-ids="preferences.frozenColumnIds"
        :presets="preferences.presets"
        :current-preset-id="preferences.currentPresetId"
        :dirty="presetDirty"
        :is-admin="isAdmin"
        :density="preferences.density"
        :show-group-headers="preferences.showGroupHeaders"
        :total-rows="orderedIds.length"
        :is-dark="isDark"
        @apply="applyToolbarSelection"
        @load-preset="loadPreset"
        @create-preset="createPreset"
        @save-preset="savePreset"
        @rename-preset="renamePreset"
        @delete-preset="deletePreset"
        @reset="resetColumns"
        @update:density="updateDensity"
        @update:show-group-headers="updateGroupHeaders"
        @open-command-palette="commandOpen = true"
      />

      <div v-if="activeFilterChips.length" class="fj-chips-bar">
        <span class="fj-count">篩選：</span>
        <button
          v-for="chip in activeFilterChips"
          :key="chip.key"
          type="button"
          class="fj-chip"
          @click="chip.remove()"
        >
          <span>{{ chip.label }}</span>
          <span class="ml-1">×</span>
        </button>
        <button type="button" class="fj-chip-clear" @click="resetFilters">清除全部</button>
      </div>

      <div v-if="orderChanged" class="fj-notice-banner">
        <span>其他協作者已調整詞條行序或新增詞條。</span>
        <button type="button" class="fj-link" @click="refreshAtAnchor">立即重新載入</button>
      </div>

      <div v-if="previousView" class="fj-notice-banner">
        <span>已臨時調整篩選與顯示列以定位詞條。</span>
        <button type="button" class="fj-link" @click="returnToView">返回原來的視圖</button>
        <button type="button" class="fj-link" @click="previousView = null">留在此視圖</button>
      </div>

      <div v-if="error" role="alert" class="fj-error">
        <span>{{ error }}</span>
        <button type="button" @click="refreshAtAnchor">重試</button>
        <button type="button" aria-label="關閉提示" @click="error = ''">×</button>
      </div>

      <FaanjyutFormulaBar
        ref="formulaBar"
        :selected="selected"
        :selected-row="selectedRow ?? undefined"
        :selected-column="selectedColumn"
        :row-index="selectedRowIndex"
        :total-rows="orderedIds.length"
        :value="selectedValue"
        :editing="editing"
        :write-enabled="writeEnabled"
        :columns="columns"
        :comment-count="selected ? getCell(selected)?.commentCount : 0"
        :is-dark="isDark"
        @begin="beginCell"
        @input="updateValue"
        @finish="finish"
        @jump-row="jumpToRowNumber"
        @mark-absent="applySingleCellOp('_')"
        @clear-cell="applySingleCellOp('')"
        @open-detail="openPanel('detail')"
        @open-comments="openPanel('comments')"
        @open-history="openPanel('history')"
        @open-phonetics="openPanel('phonetics')"
      />

      <div class="fj-work-area">
        <div class="fj-table-area">
          <FaanjyutWorkspaceGrid
            ref="grid"
            :ids="orderedIds"
            :rows="rows"
            :columns="visibleColumns"
            :widths="preferences.widths"
            :frozen-column-ids="preferences.frozenColumnIds"
            :selected="selected"
            :selection-range="selectionRange"
            :editing="editing"
            :edit-value="editing?.value || ''"
            :pending="pending"
            :drafts="drafts"
            :people="people"
            :locks="locks"
            :session-id="sessionId"
            :acquiring="acquiring"
            :write-enabled="writeEnabled"
            :loading="loading || loadingWindow"
            :density="preferences.density"
            :show-group-headers="preferences.showGroupHeaders"
            :is-dark="isDark"
            :is-search-hit="isCellSearchHit"
            @viewport="loadViewport"
            @select="select"
            @set-range="setSelectionRange"
            @begin="beginCell"
            @input="updateValue"
            @finish="finish"
            @navigate="navigate"
            @undo="undo"
            @redo="redo"
            @copy="copyCell"
            @paste-matrix="pasteMatrix"
            @batch-edit="batchEdit"
            @resize="resizeColumn"
            @reorder-columns="reorderColumns"
            @toggle-freeze="toggleFreeze"
            @column-menu="openColumnMenu"
            @cell-menu="openCellMenu"
            @row-menu="openRowMenu"
            @comments="showComments"
            @open-search="focusSearchInput"
            @open-jump="formulaBar?.openJump()"
            @open-command-palette="commandOpen = true"
          />
          <footer class="fj-status-bar">
            <span>
              {{
                loading || loadingWindow
                  ? '載入中…'
                  : `第 ${windowStart + (rows.length ? 1 : 0)}–${windowStart + rows.length} 行 / 共 ${orderedIds.length.toLocaleString()} 行`
              }}
            </span>
            <span v-if="selectionStats.total > 1">
              · 已選 {{ selectionStats.total }} 格（有值 {{ selectionStats.normal }} · 未填 {{ selectionStats.empty }} · 無此詞 {{ selectionStats.absent }} · 已清空 {{ selectionStats.cleared }} · 待載入 {{ selectionStats.missing }}）
            </span>
            <span v-else-if="selectedRow?.sourceKey">
              · {{ selectedRow.sourceKey }}
            </span>
            <span class="ml-auto fj-status-hints">
              <button v-if="canUndo" type="button" class="fj-link" @click="undo">撤銷</button>
              <button v-if="canRedo" type="button" class="fj-link" @click="redo">重做</button>
              <span class="fj-count">Ctrl+K 跳列</span>
            </span>
          </footer>
        </div>

        <FaanjyutWorkspacePanels
          ref="panels"
          v-model:open="panelOpen"
          v-model:tab="panelTab"
          :write-enabled="writeEnabled"
          :target="selected"
          :target-lexeme-label="selectedRow?.representativeChar?.display || selectedRow?.sourceKey"
          :columns="columns"
          :comment-event="commentEvent"
          :is-dark="isDark"
          @navigate="locate"
          @changed="syncRowCommentCount"
          @restore="restoreHistory"
          @restore-row="restoreRow"
          @undo-split="undoSplit"
        />
      </div>
    </template>

    <FaanjyutContextMenu
      v-model:open="ctxOpen"
      :x="ctxPos.x"
      :y="ctxPos.y"
      :items="ctxItems"
    />

    <FaanjyutCommandPalette
      v-model:open="commandOpen"
      :columns="columns"
      :visible-column-ids="preferences.matrixColumns"
      :presets="preferences.presets"
      :total-rows="orderedIds.length"
      :is-dark="isDark"
      @jump-column="jumpToColumn"
      @jump-row="jumpToRowNumber"
      @load-preset="(id) => loadPreset(id)"
    />

    <FaanjyutColumnSettingsModal
      v-model:open="columnSettingsOpen"
      :column="settingsColumn"
      @saved="refreshAtAnchor"
    />
    <FaanjyutRowOperationsModal
      v-model:open="rowOperationOpen"
      :action="rowAction"
      :lexeme-id="rowTarget"
      :columns="columns"
      @committed="rowsChanged"
      @history="showHistory"
    />
    <FaanjyutCreateLexemeModal
      v-model:open="createOpen"
      :columns="creationColumns"
      :default-dialect-id="selectedColumn?.canEdit ? selectedColumn.dialectId : null"
      @saved="created"
      @locate-existing="locateByLexemeId"
    />
    <FaanjyutThemeEditorModal
      v-model:open="themeOpen"
      :restore="themeRestore"
      :lexeme-id="themeRow"
      :columns="columns"
      :session-id="sessionId"
      @saved="applyConfirmedChanges"
    />

    <div v-if="batchProgress || copying" class="fj-notice-banner" role="status">
      {{ copying ? '正在載入選區…' : batchProgress }}
      <button v-if="batchProgress" class="fj-link" @click="stopBatch">完成這批後停止</button>
    </div>
    <UModal :open="!!batchPrompt" :title="batchPrompt?.title" @update:open="v => { if (!v) answerBatch(false) }">
      <template #body>
        <pre class="max-h-[55vh] overflow-auto whitespace-pre-wrap text-xs">{{ batchPrompt?.lines.join('\n') }}</pre>
      </template>
      <template #footer>
        <button class="fj-button" @click="copyText(batchPrompt?.lines.join('\n') || '')">複製清單</button>
        <button class="fj-button" @click="answerBatch(false)">{{ batchPrompt?.action ? '取消' : '關閉' }}</button>
        <button v-if="batchPrompt?.action" class="fj-button fj-primary" @click="answerBatch(true)">{{ batchPrompt.action }}</button>
      </template>
    </UModal>
    <UModal v-model:open="draftsOpen" title="尚未儲存的草稿" :ui="{ content: 'rounded-none' }">
      <template #content>
        <div class="fj-dialog">
          <div class="flex items-center justify-between gap-3 mb-3">
            <h2 class="!mb-0">尚未儲存的草稿 ({{ draftList.length }})</h2>
            <button
              v-if="draftList.length"
              type="button"
              class="fj-button fj-primary"
              :disabled="!!editing || !!pendingCount || retrying"
              @click="retryAll"
            >
              全部重試儲存
            </button>
          </div>
          <button v-if="draftList.length" class="fj-link" @click="copyText(draftList.map(d => [draftLabel(d),d.value].join('\t')).join('\n'))">複製全部草稿</button>
          <p v-if="!draftList.length" class="fj-count">沒有未儲存的草稿</p>
          <article
            v-for="draft in draftList"
            :key="addressKey(draft)"
            class="fj-draft"
          >
            <div class="flex items-center gap-2 flex-wrap">
              <strong v-if="draft.representativeChar" class="jc-headword-rare-font text-base">
                {{ draft.representativeChar }}
              </strong>
              <span v-if="draft.sourceKey" class="fj-count">{{ draft.sourceKey }}</span>
              <span
                class="fj-draft-col"
                :style="columnSwatchForId(draft.columnId)"
              >
                {{ columns.find((c) => c.id === draft.columnId)?.label || draft.columnId }}
              </span>
            </div>
            <p v-if="draft.definitionSnippet" class="fj-count truncate mt-1">
              {{ draft.definitionSnippet }}
            </p>
            <span class="fj-count">{{ new Date(draft.updatedAt).toLocaleString('zh-HK') }} · {{ pending[addressKey(draft)] ? '儲存中' : workspace.sameCell(editing, draft) ? '編輯中' : draft.error ? '需處理' : '本機草稿' }}</span>
            <pre>{{ draft.value || '（清空）' }}</pre>
            <p v-if="draft.error" class="text-red-600 dark:text-red-400 text-xs mb-2">
              {{ draft.error }}
            </p>
            <div v-if="!pending[addressKey(draft)] && !workspace.sameCell(editing, draft) && !retrying" class="flex gap-2">
              <button type="button" class="fj-button fj-primary" @click="retrySingleDraft(draft)">
                重試儲存
              </button>
              <button type="button" class="fj-button" @click="restoreDraft(draft)">
                定位並編輯
              </button>
              <button type="button" class="fj-button" @click="copyText(draft.value)">
                複製
              </button>
              <button type="button" class="fj-button" @click="discardDraft(draft)">
                捨棄
              </button>
            </div>
          </article>
        </div>
      </template>
    </UModal>

    <UModal
      :open="!!conflicts"
      title="此格已有修改"
      :ui="{ content: 'rounded-none' }"
      @update:open="(v) => { if (!v) conflicts = null }"
    >
      <template #content>
        <div v-if="conflicts" class="fj-dialog">
          <h2>{{ draftLabel(conflicts) }} · 修改有衝突</h2>
          <div class="fj-diff-block">
            <div class="fj-count">他人目前值（對比原值）</div>
            <div class="fj-diff-box">
              <template
                v-for="(seg, idx) in diffStrings(conflicts.baseValue || '', cellValue(getCell(conflicts)))"
                :key="idx"
              >
                <del v-if="seg.type === 'remove'" class="fj-del">{{ seg.text }}</del>
                <ins v-else-if="seg.type === 'add'" class="fj-add">{{ seg.text }}</ins>
                <span v-else>{{ seg.text }}</span>
              </template>
            </div>
          </div>
          <div class="fj-diff-block">
            <div class="fj-count">你的草稿（對比原值）</div>
            <div class="fj-diff-box">
              <template
                v-for="(seg, idx) in diffStrings(conflicts.baseValue || '', conflicts.value || '')"
                :key="idx"
              >
                <del v-if="seg.type === 'remove'" class="fj-del">{{ seg.text }}</del>
                <ins v-else-if="seg.type === 'add'" class="fj-add">{{ seg.text }}</ins>
                <span v-else>{{ seg.text }}</span>
              </template>
            </div>
          </div>
          <div class="fj-diff-block">
            <div class="fj-count">最終合併結果（可直接編輯後儲存）</div>
            <button class="fj-link mr-2" @click="mergedConflictValue = cellValue(getCell(conflicts))">取目前值</button>
            <button class="fj-link" @click="mergedConflictValue = conflicts.value">取我的草稿</button>
            <textarea v-model="mergedConflictValue" class="fj-merge-textarea" rows="3" />
          </div>
          <div class="flex gap-2 mt-3 justify-end">
            <button type="button" class="fj-button" @click="discardConflict">
              放棄草稿採用目前值
            </button>
            <button type="button" class="fj-button" @click="conflicts = null">
              保留草稿稍後處理
            </button>
            <button type="button" class="fj-button fj-primary"  :disabled="merging" @click="saveMergedConflict">
              儲存合併結果
            </button>
          </div>
        </div>
      </template>
    </UModal>

    <UModal
      :open="!!warnings"
      title="請檢查義項引用"
      :ui="{ content: 'rounded-none' }"
      @update:open="(v) => { if (!v) confirmWarnings(false) }"
    >
      <template #content>
        <div v-if="warnings" class="fj-dialog">
          <h2>請檢查義項引用</h2>
          <ul class="list-disc pl-5 text-sm space-y-1">
            <li v-for="(warning, index) in warnings.messages" :key="index">
              {{ warningText(warning) }}
            </li>
          </ul>
          <div class="flex gap-2 mt-4 justify-end">
            <button type="button" class="fj-button" @click="returnToWarning">
              保留草稿，返回檢查
            </button>
            <button type="button" class="fj-button fj-primary" @click="confirmWarnings(true)">
              保留現有引用並儲存
            </button>
          </div>
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import type {
  CellAddress,
  CellDraft,
  ColumnFilterRule,
  WorkspaceColumn,
  WorkspaceDensity,
  WorkspacePresence,
  WorkspacePreset,
  WorkspaceSortBy,
  WorkspaceThemeOption,
} from '~/types/faanjyut-workspace'
import type { ContextMenuItem } from '~/components/faanjyut/FaanjyutContextMenu.vue'
import { useAgentPageContext } from '~/composables/useAgentPageContext'
import { useMobileBreakpoint } from '~/composables/useMobileBreakpoint'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'
import { getColumnSwatchStyle } from '~/utils/faanjyutColor'
import { copyGridText, isLanguageColumn, isThemeColumn, readGridRows } from '~/utils/faanjyutGrid'
import { diffStrings } from '~/utils/faanjyutDiff'

defineOptions({ name: 'faanjyut-matrix' })
definePageMeta({
  layout: 'default',
  middleware: ['auth'],
  name: 'faanjyut-matrix',
})
useHead({ title: '泛粵字表' })

const colorMode = useColorMode()
const isDark = computed(() => colorMode.value === 'dark')
const { isMobile } = useMobileBreakpoint()
const { bindPageContext } = useAgentPageContext()

const workspace = useFaanjyutWorkspace()
const {
  columns,
  orderedIds,
  rows,
  windowStart,
  loading,
  loadingWindow,
  error,
  connected,
  orderChanged,
  writeEnabled,
  selected,
  selectionRange,
  selectionStats,
  selectedRowMeta,
  editing,
  acquiring,
  drafts,
  pending,
  pendingCount,
  conflicts,
  warnings,
  people,
  locks,
  onlineCount,
  draftList,
  preferences,
  visibleColumns,
  query,
  sessionId,
  commentEvent,
  canUndo,
  canRedo,
  addressKey,
  cellValue,
  getCell,
  refresh,
  loadWindow,
  loadViewport,
  syncRowCommentCount,
  applyConfirmedChanges,
  changeColumns,
  queuePreferences,
  begin,
  select,
  setSelectionRange,
  getSelectedRangeCells,
  finish,
  awaitPendingSaves,
  updateValue,
  batchEdit, batchPrompt, batchBusy, batchProgress, answerBatch, stopBatch, storageError,
  retryDraft,
  retryAllDrafts,
  navigateCell,
  undo,
  redo,
  confirmWarnings,
  forgetDraft,
  isCellSearchHit,
  findNextHit,
  activate,
  deactivate,
  resetWorkspace,
} = workspace

const route = useRoute()
const router = useRouter()
const { user } = useAuth()
const toast = useToast()

const grid = ref<{
  scrollToRow: (index: number) => void
  reveal: (address: CellAddress) => void
  getAnchor: () => string | undefined
  viewportWidth: number
  orderedColumns: WorkspaceColumn[]
}>()
const panels = ref<{ reload: () => Promise<void> }>()
const formulaBar = ref<{ openJump: () => void }>()
const searchInputEl = ref<HTMLInputElement>()

const searchText = ref('')
const panelOpen = useState<boolean>('faanjyut-panel-open', () => false)
const panelTab = ref<
  'activity' | 'history' | 'comments' | 'detail' | 'phonetics' | 'trash'
>('activity')
const createOpen = ref(false)
const draftsOpen = ref(false)
const commandOpen = ref(false)
const columnSettingsOpen = ref(false)
const settingsColumn = ref<WorkspaceColumn | null>(null)
const rowOperationOpen = ref(false)
const rowTarget = ref('')
type RowAction = 'move' | 'merge' | 'split' | 'delete' | 'restore' | 'undoSplit'
const rowAction = ref<RowAction>('move')
const themeOpen = ref(false)
const themeRow = ref('')
const themeRestore = ref<{
  columnId: string
  value: string
  expectedVersion: number
} | null>(null)
const themeOptions = shallowRef<WorkspaceThemeOption[]>([])
let themeOptionsRequest: Promise<WorkspaceThemeOption[]> | undefined
const lastCreatedLexemeId = ref<string | null>(null)
const mergedConflictValue = ref('')
const conflictBase = ref({ version: 0, value: '' })
const merging = ref(false)
const copying = ref(false)
const retrying = ref(false)

const ctxOpen = ref(false)
const ctxPos = ref({ x: 0, y: 0 })
const ctxItems = ref<ContextMenuItem[]>([])

const isAdmin = computed(() => user.value?.role === 'admin')
const canCreateLexeme = computed(
  () =>
    writeEnabled.value &&
    creationColumns.value.some((column) => column.canEdit && column.dialectId),
)
const onlinePeople = computed(() => [
  ...new Map(people.value.map((person) => [person.userId, person])).values(),
])
const selectedRow = computed(
  () =>
    rows.value.find((row) => row.id === selected.value?.lexemeId) ??
    (selectedRowMeta.value?.id === selected.value?.lexemeId
      ? selectedRowMeta.value
      : undefined),
)
const selectedRowIndex = computed(() =>
  selected.value ? orderedIds.value.indexOf(selected.value.lexemeId) + 1 : 0,
)
const selectedColumn = computed(() =>
  columns.value.find((col) => col.id === selected.value?.columnId),
)
const selectedValue = computed(() =>
  selected.value ? cellValue(getCell(selected.value)) : '',
)
const creationColumns = computed(() =>
  columns.value.filter(
    (c) => c.sourceRole === 'domestic' || c.sourceRole === 'external',
  ),
)
const currentPreset = computed(() =>
  preferences.value.presets.find(
    (p) => p.id === preferences.value.currentPresetId,
  ),
)
const presetDirty = computed(
  () =>
    !!currentPreset.value &&
    (JSON.stringify(currentPreset.value.columnIds) !==
      JSON.stringify(preferences.value.matrixColumns) ||
      JSON.stringify(currentPreset.value.frozenColumnIds) !==
        JSON.stringify(preferences.value.frozenColumnIds)),
)

const syncStatus = computed(() => {
  if (storageError.value) return { tone: 'warn', label: '本機儲存失敗', title: storageError.value }
  if ((draftList.value.length && !pendingCount.value) || draftList.value.some(d => d.error) || !connected.value) {
    return {
      tone: 'warn',
      label: !connected.value
        ? `重連中${draftList.value.length ? ` · ${draftList.value.length} 草稿` : ''}`
        : `${draftList.value.length} 草稿待存`,
      title: '協作連線異常或有未儲存草稿',
    }
  }
  if (pendingCount.value > 0) {
    return {
      tone: 'busy',
      label: `儲存中 (${pendingCount.value})`,
      title: '正在儲存修改',
    }
  }
  return {
    tone: 'ok',
    label: '已同步',
    title: '協作連線正常，全部變更已同步',
  }
})

const activeFilterChips = computed(() => {
  const chips: Array<{ key: string; label: string; remove: () => void }> = []
  if (query.q) {
    chips.push({
      key: 'q',
      label: `${query.regex ? '正則' : '搜尋'}: ${query.q}`,
      remove: () => {
        searchText.value = ''
        query.q = ''
        query.regex = false
        void applySearch()
      },
    })
  }
  if (query.cellFilter) {
    const stateMap = { null: '未填', normal: '有值', absent: '無此詞', cleared: '已清空' }
    chips.push({
      key: 'cellFilter',
      label: `格狀態: ${stateMap[query.cellFilter]}`,
      remove: () => {
        query.cellFilter = ''
        void syncUrlAndRefresh()
      },
    })
  }
  for (let i = 0; i < query.columnFilters.length; i++) {
    const r = query.columnFilters[i]!
    const colName = columns.value.find((c) => c.id === r.columnId)?.label || r.columnId
    const stateLabel = { null: '未填', normal: '有值', absent: '無此詞', cleared: '已清空' }[r.state]
    chips.push({
      key: `col-${i}-${r.columnId}`,
      label: `${colName}: ${stateLabel}`,
      remove: () => {
        query.columnFilters.splice(i, 1)
        void syncUrlAndRefresh()
      },
    })
  }
  if (query.theme) {
    chips.push({
      key: 'theme',
      label: `詞場: ${query.theme}`,
      remove: () => {
        query.theme = ''
        void syncUrlAndRefresh()
      },
    })
  }
  if (query.rowMark) {
    chips.push({
      key: 'rowMark',
      label: `標記: ${query.rowMark}`,
      remove: () => {
        query.rowMark = ''
        void syncUrlAndRefresh()
      },
    })
  }
  if (query.hasComments) {
    chips.push({
      key: 'comments',
      label: '含未解決批註',
      remove: () => {
        query.hasComments = false
        void syncUrlAndRefresh()
      },
    })
  }
  if (query.source) {
    chips.push({
      key: 'source',
      label: query.source === 'platform' ? '平台新增 (JC-)' : '原表導入',
      remove: () => {
        query.source = ''
        void syncUrlAndRefresh()
      },
    })
  }
  if (query.sortBy !== 'matrixOrder' || query.sortDir !== 'asc') {
    const sortNames = {
      matrixOrder: '原表序',
      composite: '綜合音',
      headword: '代表字',
      updatedAt: '最近修改',
      completeness: '完整度',
    }
    chips.push({
      key: 'sort',
      label: `排序: ${sortNames[query.sortBy]} (${query.sortDir === 'asc' ? '升' : '降'})`,
      remove: () => {
        query.sortBy = 'matrixOrder'
        query.sortDir = 'asc'
        void syncUrlAndRefresh()
      },
    })
  }
  return chips
})

bindPageContext(() => ({
  route: route.path,
  view: 'faanjyut-matrix',
  filters: {
    query: query.q || undefined,
    dialect: selectedColumn.value?.dialectId || undefined,
    theme: query.theme || undefined,
  },
  selectedEntries: selected.value
    ? [
        `${selectedRow.value?.representativeChar?.display || selectedRow.value?.sourceKey || selected.value.lexemeId} (${selectedColumn.value?.label || selected.value.columnId}: ${selectedValue.value || '空白'})`,
      ]
    : [],
  visibleCount: rows.value.length,
  totalCount: orderedIds.value.length,
  hasAdvancedFilters: activeFilterChips.value.length > 0,
}))

let initialized = false
let navigating = false
let pageActive = false
let pageGeneration = 0
let activeUserId: string | undefined

const previousView = ref<{
  q: string
  scope: typeof query.scope
  cellFilter: typeof query.cellFilter
  columns: string[]
  anchor?: string
} | null>(null)

watch(conflicts, (c) => {
  if (!c) return
  mergedConflictValue.value = c.value
  conflictBase.value = { version: getCell(c)?.version ?? 0, value: cellValue(getCell(c)) }
})

function personColor(id: string) {
  return `hsl(${[...id].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 360, 0)} 65% 44%)`
}

function columnSwatchForId(columnId: string) {
  const col = columns.value.find((c) => c.id === columnId)
  return col ? getColumnSwatchStyle(col, isDark.value) : {}
}

function peerLocationText(person: WorkspacePresence): string {
  if (!person.selected) return '瀏覽中'
  const col = columns.value.find((c) => c.id === person.selected?.columnId)?.label || '某列'
  const row = rows.value.find((r) => r.id === person.selected?.lexemeId)
  const label = row?.representativeChar?.display || row?.sourceKey || '詞條'
  return `${label} · ${col}${person.editing ? '（編輯中）' : ''}`
}

async function followPeer(person: WorkspacePresence) {
  if (person.selected) await locate(person.selected)
}

function resetLocalState() {
  previousView.value = null
  searchText.value = ''
  panelOpen.value = false
  createOpen.value = false
  draftsOpen.value = false
  commandOpen.value = false
  columnSettingsOpen.value = false
  settingsColumn.value = null
  rowOperationOpen.value = false
  rowTarget.value = ''
  themeOpen.value = false
  themeRow.value = ''
  themeRestore.value = null
  lastCreatedLexemeId.value = null
}

function reconcileSelection() {
  if (selected.value && !orderedIds.value.includes(selected.value.lexemeId)) {
    selected.value = null
  }
}

async function refreshAtAnchor() {
  const anchor = grid.value?.getAnchor() || selected.value?.lexemeId
  await refresh(anchor, true)
  reconcileSelection()
  grid.value?.scrollToRow(
    anchor ? Math.max(0, orderedIds.value.indexOf(anchor)) : 0,
  )
}

function buildRouteQuery() {
  return {
    q: query.q || undefined,
    scope: query.scope !== 'all' ? query.scope : undefined,
    regex: query.regex ? 'true' : undefined,
    cellFilter: query.cellFilter || undefined,
    match: query.cellFilter && query.match !== 'any' ? query.match : undefined,
    theme: query.theme || undefined,
    rowMark: query.rowMark || undefined,
    hasComments: query.hasComments ? 'true' : undefined,
    source: query.source || undefined,
    sortBy: query.sortBy !== 'matrixOrder' ? query.sortBy : undefined,
    sortDir: query.sortDir !== 'asc' ? query.sortDir : undefined,
  }
}

async function syncUrlAndRefresh() {
  await finish()
  await router.replace({ query: buildRouteQuery() })
  await refresh()
  reconcileSelection()
  grid.value?.scrollToRow(0)
}

async function applySearch() {
  previousView.value = null
  query.q = searchText.value.trim()
  await syncUrlAndRefresh()
}

async function applyAdvancedFilter(payload: {
  columnFilters: ColumnFilterRule[]
  columnFilterLogic: 'and' | 'or'
  theme: string
  rowMark: string
  hasComments: boolean
  source: '' | 'platform' | 'import'
  regex: boolean
  sortBy: WorkspaceSortBy
  sortDir: 'asc' | 'desc'
}) {
  query.columnFilters = payload.columnFilters
  query.columnFilterLogic = payload.columnFilterLogic
  query.theme = payload.theme
  query.rowMark = payload.rowMark
  query.hasComments = payload.hasComments
  query.source = payload.source
  query.regex = payload.regex
  query.sortBy = payload.sortBy
  query.sortDir = payload.sortDir
  await syncUrlAndRefresh()
}

async function resetFilters() {
  searchText.value = ''
  query.q = ''
  query.cellFilter = ''
  query.scope = 'all'
  query.match = 'any'
  query.regex = false
  query.columnFilters = []
  query.theme = ''
  query.rowMark = ''
  query.hasComments = false
  query.source = ''
  query.sortBy = 'matrixOrder'
  query.sortDir = 'asc'
  previousView.value = null
  await syncUrlAndRefresh()
}

async function jumpSearchHit(direction: 1 | -1) {
  const hit = findNextHit(direction, grid.value?.orderedColumns)
  if (hit) {
    await select(hit)
    grid.value?.reveal(hit)
  }
}

async function jumpToRowNumber(target: number) {
  if (!Number.isInteger(target) || target < 1 || target > orderedIds.value.length) {
    toast.add({
      title: `請輸入 1–${orderedIds.value.length} 的行號`,
      color: 'warning',
    })
    return
  }
  await finish()
  await loadWindow(target - 1, true)
  grid.value?.scrollToRow(target - 1)
  const columnId = selected.value?.columnId || visibleColumns.value[0]?.id
  if (columnId) {
    await select({ lexemeId: orderedIds.value[target - 1]!, columnId })
  }
}

async function jumpToColumn(columnId: string) {
  if (!preferences.value.matrixColumns.includes(columnId)) {
    preferences.value.matrixColumns = [...preferences.value.matrixColumns, columnId]
    queuePreferences()
    await loadWindow(windowStart.value, true)
  }
  const targetLexemeId =
    selected.value?.lexemeId || rows.value[0]?.id || orderedIds.value[0]
  if (targetLexemeId) {
    await select({ lexemeId: targetLexemeId, columnId })
    await nextTick()
    grid.value?.reveal({ lexemeId: targetLexemeId, columnId })
  }
}

async function locate(address: CellAddress) {
  await finish()
  if (!columns.value.some((column) => column.id === address.columnId)) {
    toast.add({ title: '此列已移除，草稿仍會保留', color: 'warning' })
    return
  }
  if (
    !previousView.value &&
    (!orderedIds.value.includes(address.lexemeId) ||
      !preferences.value.matrixColumns.includes(address.columnId))
  ) {
    previousView.value = {
      q: query.q,
      scope: query.scope,
      cellFilter: query.cellFilter,
      columns: [...preferences.value.matrixColumns],
      anchor: grid.value?.getAnchor(),
    }
  }
  if (!orderedIds.value.includes(address.lexemeId)) {
    query.q = ''
    searchText.value = ''
    query.cellFilter = ''
    query.columnFilters = []
    query.theme = ''
    query.rowMark = ''
    query.hasComments = false
    await refresh(address.lexemeId)
  }
  if (!orderedIds.value.includes(address.lexemeId)) {
    await navigateTo(`/faanjyut/lexemes/${address.lexemeId}`)
    return
  }
  if (
    !preferences.value.matrixColumns.includes(address.columnId) &&
    columns.value.some((c) => c.id === address.columnId)
  ) {
    preferences.value.matrixColumns.push(address.columnId)
    queuePreferences()
  }
  const index = orderedIds.value.indexOf(address.lexemeId)
  await loadWindow(index, true)
  await select(address)
  await nextTick()
  grid.value?.scrollToRow(index)
  grid.value?.reveal(address)
}

async function locateByLexemeId(lexemeId: string) {
  const columnId = visibleColumns.value[0]?.id || columns.value[0]?.id
  if (columnId) await locate({ lexemeId, columnId })
}

async function returnToView() {
  const view = previousView.value
  if (!view) return
  await finish()
  query.q = view.q
  searchText.value = view.q
  query.scope = view.scope
  query.cellFilter = view.cellFilter
  preferences.value.matrixColumns = view.columns
  queuePreferences()
  await refresh(view.anchor)
  reconcileSelection()
  grid.value?.scrollToRow(
    view.anchor ? Math.max(0, orderedIds.value.indexOf(view.anchor)) : 0,
  )
  previousView.value = null
}

async function beginCell(address: CellAddress, replacement?: string) {
  const lock = locks.value[addressKey(address)]
  if (lock && lock.sessionId !== sessionId.value) {
    await select(address)
    toast.add({
      title: `${lock.name || '協作者'}正在編輯此格`,
      color: 'warning',
    })
    return
  }
  const column = columns.value.find((c) => c.id === address.columnId)
  if (batchBusy.value) return
  if (!rows.value.some(r => r.id === address.lexemeId) || loading.value || (loadingWindow.value && !getCell(address))) {
    toast.add({ title: '請等候資料載入後再編輯', color: 'warning' })
    return
  }
  if (
    column &&
    ['DI', 'DJ', 'DK'].includes(column.sourceColumnLetter || '') &&
    column.canEdit &&
    isAdmin.value &&
    writeEnabled.value
  ) {
    await finish()
    await select(address)
    themeRow.value = address.lexemeId
    themeRestore.value = null
    themeOpen.value = true
    return
  }
  await begin(address, replacement)
}

async function applySingleCellOp(val: string) {
  if (!selected.value) return
  await batchEdit([
    {
      lexemeId: selected.value.lexemeId,
      columnId: selected.value.columnId,
      value: val,
    },
  ])
}

async function saveMobileCell(address: CellAddress, val: string) {
  await batchEdit([{ ...address, value: val }])
}

async function pasteMatrix(start: CellAddress, matrix: string[][]) {
  const cols = grid.value?.orderedColumns ?? visibleColumns.value
  const ids = orderedIds.value
  const cells = getSelectedRangeCells(cols)
  if (matrix.length === 1 && matrix[0]?.length === 1) {
    await batchEdit(cells.map(addr => ({ ...addr, value: matrix[0]![0]! })))
    return
  }
  const first = cells[0] ?? start
  const top = ids.indexOf(first.lexemeId)
  const left = cols.findIndex(c => c.id === first.columnId)
  if (top < 0 || left < 0) return
  const items: Array<CellAddress & { value: string }> = []
  const skipped: string[] = []
  matrix.forEach((line, r) => line.forEach((value, c) => {
    const lexemeId = ids[top + r]
    const columnId = cols[left + c]?.id
    if (!lexemeId || !columnId) skipped.push('來源 ' + (r + 1) + ' 行 ' + (c + 1) + ' 列 · 超出範圍 · ' + value)
    else items.push({ lexemeId, columnId, value })
  }))
  await batchEdit(items, skipped)
}

async function navigate(dx: number, dy: number, edit = false, extendRange = false) {
  const cols = grid.value?.orderedColumns ?? visibleColumns.value
  if (!edit) {
    await navigateCell(dx, dy, false, cols, extendRange)
    return
  }
  const ids = orderedIds.value
  if (!cols.length || !ids.length) return
  let row = Math.max(0, ids.indexOf(selected.value?.lexemeId || ids[0]!))
  let col = Math.max(
    0,
    cols.findIndex((c) => c.id === selected.value?.columnId),
  )
  const direction = dx < 0 ? -1 : 1
  let position = row * cols.length + col + direction
  while (position >= 0 && position < ids.length * cols.length) {
    const candidate = {
      lexemeId: ids[Math.floor(position / cols.length)]!,
      columnId: cols[position % cols.length]!.id,
    }
    const lock = locks.value[addressKey(candidate)]
    if (
      writeEnabled.value &&
      cols[position % cols.length]?.canEdit &&
      (!lock || lock.sessionId === sessionId.value)
    ) {
      break
    }
    position += direction
  }
  if (position < 0 || position >= ids.length * cols.length) {
    await finish()
    return
  }
  row = Math.floor(position / cols.length)
  col = position % cols.length
  const address = { lexemeId: ids[row]!, columnId: cols[col]!.id }
  await select(address)
  await loadWindow(row)
  if (workspace.sameCell(selected.value, address)) await beginCell(address)
}

function openPanel(tab: typeof panelTab.value) {
  panelTab.value = tab
  panelOpen.value = true
  if (typeof window !== 'undefined' && window.innerWidth < 1360) {
    useState<boolean>('agent-sidebar-open', () => false).value = false
  }
}

async function showComments(address: CellAddress) {
  await select(address)
  openPanel('comments')
}

async function showHistory(address: CellAddress) {
  await select(address)
  openPanel('history')
}

function openMobileDetail(lexemeId: string) {
  void navigateTo(`/faanjyut/lexemes/${encodeURIComponent(lexemeId)}`)
}

function openMobileRowMenu(lexemeId: string) {
  openRowMenu(
    lexemeId,
    new MouseEvent('contextmenu', { clientX: 160, clientY: 220 }),
  )
}

function showColumnSettings(column: WorkspaceColumn) {
  if (isAdmin.value) {
    settingsColumn.value = column
    columnSettingsOpen.value = true
  }
}

function openRowOperation(action: RowAction, id: string) {
  rowTarget.value = id
  rowAction.value = action
  rowOperationOpen.value = true
}

function openCellMenu(address: CellAddress, event: MouseEvent) {
  const col = columns.value.find((c) => c.id === address.columnId)
  const rangeCells = getSelectedRangeCells(grid.value?.orderedColumns)
  const editableRange = rangeCells.filter((addr) => {
    const c = columns.value.find((item) => item.id === addr.columnId)
    return c?.canEdit && !['DI', 'DJ', 'DK'].includes(c.sourceColumnLetter || '')
  })
  const absentCount = editableRange.filter(a => isLanguageColumn(columns.value.find(c => c.id === a.columnId))).length
  const multi = rangeCells.length > 1
  const canEditSingle = writeEnabled.value && !!col?.canEdit

  ctxPos.value = { x: event.clientX, y: event.clientY }
  ctxItems.value = [
    {
      key: 'edit',
      label: multi ? `編輯此格 (${col?.label})` : '編輯此格',
      shortcut: 'Enter',
      disabled: !canEditSingle,
      action: () => void beginCell(address),
    },
    {
      key: 'absent',
      label: multi ? `批量標為無此詞 (${absentCount})` : '標為無此詞 (_)',
      shortcut: 'Ctrl+Shift+X',
      disabled: !absentCount || !writeEnabled.value,
      action: () =>
        void batchEdit(rangeCells.map((a) => ({ ...a, value: '_' }))),
    },
    {
      key: 'clear',
      label: multi ? `批量清空 (${editableRange.length})` : '清空此格',
      shortcut: 'Del',
      disabled: !editableRange.length || !writeEnabled.value,
      action: () =>
        void batchEdit(rangeCells.map((a) => ({ ...a, value: '' }))),
    },
    { key: 'd1', divider: true },
    {
      key: 'copy',
      label: multi ? `複製選區 (${rangeCells.length} 格)` : '複製內容',
      shortcut: 'Ctrl+C',
      action: () => void copyCell(address),
    },
    {
      key: 'link',
      label: '複製格直達連結',
      action: () => shareAddress(address),
    },
    { key: 'd2', divider: true },
    {
      key: 'comments',
      label: '批註',
      action: () => void showComments(address),
    },
    {
      key: 'history',
      label: '編輯歷史',
      action: () => void showHistory(address),
    },
    {
      key: 'phonetics',
      label: '本列音系說明',
      disabled: !col?.sourceMeta?.note,
      action: () => {
        void select(address).then(() => openPanel('phonetics'))
      },
    },
    {
      key: 'detail',
      label: '詞條詳情',
      action: () => void select(address).then(() => openPanel('detail')),
    },
  ]
  ctxOpen.value = true
}

function openColumnMenu(column: WorkspaceColumn, event: MouseEvent) {
  const isFrozen = preferences.value.frozenColumnIds.includes(column.id)
  ctxPos.value = { x: event.clientX, y: event.clientY }
  ctxItems.value = [
    {
      key: 'freeze',
      label: isFrozen ? '取消凍結此列' : '凍結此列',
      action: () => toggleFreeze(column.id),
    },
    {
      key: 'hide',
      label: '隱藏此列',
      disabled: preferences.value.matrixColumns.length <= 1,
      action: () => toggleColumnVisible(column.id),
    },
    { key: 'd1', divider: true },
    {
      key: 'filter-filled',
      label: '篩選：此列有值',
      action: () => {
        query.columnFilters = [{ columnId: column.id, state: 'normal' }]
        void syncUrlAndRefresh()
      },
    },
    {
      key: 'filter-null',
      label: '篩選：此列未填',
      action: () => {
        query.columnFilters = [{ columnId: column.id, state: 'null' }]
        void syncUrlAndRefresh()
      },
    },
    { key: 'd2', divider: true },
    {
      key: 'phonetics',
      label: '查看音系與記音規範',
      disabled: !column.sourceMeta?.note,
      action: () => {
        const lexemeId = selected.value?.lexemeId || rows.value[0]?.id
        if (lexemeId) {
          void select({ lexemeId, columnId: column.id }).then(() =>
            openPanel('phonetics'),
          )
        }
      },
    },
    ...(isAdmin.value
      ? [
          {
            key: 'settings',
            label: '編輯列標題、代表色與備註',
            action: () => showColumnSettings(column),
          },
        ]
      : []),
  ]
  ctxOpen.value = true
}

function openRowMenu(id: string, event: MouseEvent) {
  const row = rows.value.find((r) => r.id === id)
  const colId = selected.value?.columnId || visibleColumns.value[0]?.id
  ctxPos.value = { x: event.clientX, y: event.clientY }
  ctxItems.value = [
    {
      key: 'detail',
      label: '查看詞條詳情',
      action: () => {
        if (colId) void select({ lexemeId: id, columnId: colId }).then(() => openPanel('detail'))
      },
    },
    {
      key: 'copyKey',
      label: `複製詞條鍵 (${row?.sourceKey || id})`,
      action: () => void copyText(row?.sourceKey || id),
    },
    ...(isAdmin.value && writeEnabled.value
      ? [
          { key: 'd1', divider: true },
          {
            key: 'move',
            label: '移動詞條位置',
            action: () => openRowOperation('move', id),
          },
          {
            key: 'merge',
            label: '合併至其他詞條',
            action: () => openRowOperation('merge', id),
          },
          {
            key: 'split',
            label: '按義項拆分',
            action: () => openRowOperation('split', id),
          },
          {
            key: 'delete',
            label: '移至回收站',
            danger: true,
            action: () => openRowOperation('delete', id),
          },
        ]
      : []),
  ]
  ctxOpen.value = true
}

function undoSplit(id: string) {
  openRowOperation('undoSplit', id)
}

function restoreRow(id: string) {
  openRowOperation('restore', id)
}

async function rowsChanged() {
  await refreshAtAnchor()
  if (panelOpen.value && panelTab.value === 'trash') {
    await panels.value?.reload()
  }
}

async function created(data: { lexemeId: string; continue?: boolean }) {
  if (data.continue) {
    lastCreatedLexemeId.value = data.lexemeId
    orderChanged.value = true
    return
  }
  lastCreatedLexemeId.value = null
  await refresh(data.lexemeId)
  const columnId = visibleColumns.value[0]?.id
  if (columnId) await locate({ lexemeId: data.lexemeId, columnId })
}

watch(createOpen, async (open) => {
  if (open || !lastCreatedLexemeId.value) return
  const targetId = lastCreatedLexemeId.value
  lastCreatedLexemeId.value = null
  await refresh(targetId)
  const columnId = visibleColumns.value[0]?.id
  if (columnId) await locate({ lexemeId: targetId, columnId })
})

function resizeColumn(id: string, width: number) {
  preferences.value.widths[id] = Math.round(width)
  queuePreferences()
}

function reorderColumns(nextVisibleIds: string[]) {
  const frozenSet = new Set(preferences.value.frozenColumnIds)
  const nextFrozen = nextVisibleIds.filter((id) => frozenSet.has(id))
  void changeColumns(nextVisibleIds, nextFrozen)
}

function toggleColumnVisible(columnId: string) {
  const cur = preferences.value.matrixColumns
  const next = cur.includes(columnId)
    ? cur.filter((id) => id !== columnId)
    : [...cur, columnId]
  if (!next.length) return
  void changeColumns(
    next,
    preferences.value.frozenColumnIds.filter((id) => next.includes(id)),
  )
}

function toggleFreeze(id: string) {
  const current = preferences.value.frozenColumnIds
  const next = current.includes(id)
    ? current.filter((value) => value !== id)
    : [...current, id]
  preferences.value.frozenColumnIds = next
  queuePreferences()
}

async function applyToolbarSelection(cols: string[], frozenIds: string[]) {
  await changeColumns(cols, frozenIds)
}

async function loadPreset(id: string, builtin?: WorkspacePreset) {
  const preset =
    builtin ?? preferences.value.presets.find((p) => p.id === id)
  if (!preset) return
  const validSet = new Set(columns.value.map((c) => c.id))
  const validColumns = preset.columnIds.filter((colId) => validSet.has(colId))
  const validFrozen = preset.frozenColumnIds.filter((colId) =>
    validColumns.includes(colId),
  )
  preferences.value.currentPresetId = id
  if (preset.density) preferences.value.density = preset.density
  await changeColumns(validColumns, validFrozen)
}

function createPreset(name: string) {
  const id = crypto.randomUUID()
  preferences.value.presets.push({
    id,
    name,
    columnIds: [...preferences.value.matrixColumns],
    frozenColumnIds: [...preferences.value.frozenColumnIds],
    density: preferences.value.density,
  })
  preferences.value.currentPresetId = id
  queuePreferences()
}

function savePreset(id: string) {
  const preset = preferences.value.presets.find((p) => p.id === id)
  if (preset) {
    preset.columnIds = [...preferences.value.matrixColumns]
    preset.frozenColumnIds = [...preferences.value.frozenColumnIds]
    preset.density = preferences.value.density
    queuePreferences()
  }
}

function renamePreset(id: string, name: string) {
  const preset = preferences.value.presets.find((p) => p.id === id)
  if (preset) {
    preset.name = name
    queuePreferences()
  }
}

function deletePreset(id: string) {
  preferences.value.presets = preferences.value.presets.filter(
    (p) => p.id !== id,
  )
  if (preferences.value.currentPresetId === id) {
    preferences.value.currentPresetId = null
  }
  queuePreferences()
}

function updateDensity(density: WorkspaceDensity) {
  preferences.value.density = density
  queuePreferences()
}

function updateGroupHeaders(show: boolean) {
  preferences.value.showGroupHeaders = show
  queuePreferences()
}

async function resetColumns() {
  const leading = ['CZ', 'K', 'A', 'I'].flatMap((letter) =>
    columns.value
      .filter((c) => c.sourceColumnLetter === letter)
      .map((c) => c.id),
  )
  const domestic = columns.value
    .filter(
      (c) =>
        c.sourceRole === 'domestic' &&
        (c.canEdit || ['guangzhou', 'hongkong'].includes(c.dialectId || '')),
    )
    .map((c) => c.id)
  const defaultIds = [...new Set([...leading, ...domestic])]
  const defaultFrozen = ['CZ', 'K', 'A']
    .flatMap((letter) =>
      columns.value
        .filter((c) => c.sourceColumnLetter === letter)
        .map((c) => c.id),
    )
    .filter((id) => defaultIds.includes(id))
  preferences.value.currentPresetId = null
  await changeColumns(defaultIds, defaultFrozen)
}

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    toast.add({ title: '已複製', color: 'success' })
  } catch {
    toast.add({ title: '瀏覽器拒絕剪貼簿寫入', color: 'warning' })
  }
}

async function copyCell(address: CellAddress) {
  if (copying.value) return
  const cells = selectionRange.value ? getSelectedRangeCells() : [address]
  const ids = [...new Set(cells.map(c => c.lexemeId))]
  const cols = [...new Set(cells.map(c => c.columnId))]
  copying.value = true
  try {
    const snapshot = await readGridRows(ids, cols, rows.value)
    await copyText(copyGridText(snapshot, cells))
  } catch (e) {
    toast.add({ title: extractFaanJyutError(e, '未能複製整個選區'), color: 'error' })
  } finally {
    copying.value = false
  }
}

function shareAddress(address: CellAddress) {
  const url = new URL('/faanjyut', location.origin)
  url.searchParams.set('lexeme', address.lexemeId)
  url.searchParams.set('column', address.columnId)
  void copyText(url.href)
}

function draftLabel(draft: CellDraft) {
  const row = rows.value.find(r => r.id === draft.lexemeId)
  const col = columns.value.find(c => c.id === draft.columnId)
  return [draft.representativeChar || row?.representativeChar?.display, draft.sourceKey || row?.sourceKey || draft.lexemeId, col?.label].filter(Boolean).join(' · ')
}

function discardDraft(draft: CellDraft) {
  forgetDraft(draft)
  toast.add({ title: '已捨棄草稿', actions: [{ label: '撤回', onClick: () => workspace.recoverDraft(draft) }] })
}

async function retryAll() {
  retrying.value = true
  try { await retryAllDrafts() } finally { retrying.value = false }
}

async function returnToWarning() {
  const draft = warnings.value?.draft
  if (!draft) return
  await locate(draft)
  await confirmWarnings(false)
}

async function restoreDraft(draft: CellDraft) {
  draftsOpen.value = false
  await locate(draft)
  await begin(draft, undefined, true)
}

async function retrySingleDraft(draft: CellDraft) {
  const ok = await retryDraft(draft)
  toast.add({ title: ok ? '已儲存草稿' : '仍有草稿待處理', color: ok ? 'success' : 'warning' })
}

async function saveMergedConflict() {
  const draft = conflicts.value
  if (!draft || merging.value) return
  merging.value = true
  try {
    await locate(draft)
    await begin(draft, mergedConflictValue.value, false, conflictBase.value)
    if (workspace.sameCell(editing.value, draft) && await finish()) conflicts.value = null
  } finally {
    merging.value = false
  }
}

function discardConflict() {
  if (conflicts.value) forgetDraft(conflicts.value)
  conflicts.value = null
}

async function restoreHistory(payload: {
  target: CellAddress
  value: string
  expectedVersion: number
  restoreNull?: boolean
}) {
  await locate(payload.target)
  const column = columns.value.find(
    (item) => item.id === payload.target.columnId,
  )
  if (['DI', 'DJ', 'DK'].includes(column?.sourceColumnLetter || '')) {
    if (!isAdmin.value || !writeEnabled.value) return
    themeRow.value = payload.target.lexemeId
    themeRestore.value = {
      columnId: payload.target.columnId,
      value: payload.value,
      expectedVersion: payload.expectedVersion,
    }
    themeOpen.value = true
    return
  }
  const current = getCell(payload.target)
  if ((current?.version ?? 0) !== payload.expectedVersion || drafts.value[addressKey(payload.target)]) {
    toast.add({ title: '此格已有後續修改或草稿，請先比較內容。', color: 'warning' })
    return
  }
  await begin(payload.target, payload.value, false, {
    version: payload.expectedVersion, value: cellValue(current), restoreNull: payload.restoreNull,
  })
  if (workspace.sameCell(editing.value, payload.target) && await finish()) await panels.value?.reload()
}

function warningText(value: unknown) {
  return typeof value === 'string'
    ? value
    : (value as { message?: string }).message || JSON.stringify(value)
}

function focusSearchInput() {
  searchInputEl.value?.focus()
  searchInputEl.value?.select()
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (!pageActive) return
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    commandOpen.value = !commandOpen.value
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
    if (!isMobile.value) {
      event.preventDefault()
      focusSearchInput()
    }
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'g') {
    if (!isMobile.value) {
      event.preventDefault()
      formulaBar.value?.openJump()
    }
  }
}

function resolveColumnFromSourceCell(sourceCell: string): string | undefined {
  const cellPart = (sourceCell.includes('!') ? sourceCell.split('!').pop() : sourceCell) ?? ''
  const match = cellPart.trim().match(/^([A-Za-z]+)\d+$/)
  const letter = match?.[1]?.toUpperCase()
  const matched = letter
    ? columns.value.find((c) => c.sourceColumnLetter?.toUpperCase() === letter)
    : undefined
  return matched?.id ?? visibleColumns.value[0]?.id ?? columns.value[0]?.id
}

async function routeTarget() {
  if (navigating) return
  const lexemeId =
    typeof route.query.lexeme === 'string' ? route.query.lexeme : ''
  const columnId =
    typeof route.query.column === 'string' ? route.query.column : ''
  const cellParam =
    typeof route.query.cell === 'string' ? route.query.cell.trim() : ''

  if (lexemeId && columnId) {
    navigating = true
    try {
      await locate({ lexemeId, columnId })
    } finally {
      navigating = false
    }
    return
  }

  if (cellParam) {
    navigating = true
    try {
      const res = await $fetch<{
        data: { lexemeId: string; sourceCell: string }
      }>('/api/faanjyut/locate-cell', {
        query: { cell: cellParam },
      })
      const targetColumnId = resolveColumnFromSourceCell(
        res.data.sourceCell || cellParam,
      )
      if (res.data.lexemeId && targetColumnId) {
        await locate({ lexemeId: res.data.lexemeId, columnId: targetColumnId })
      }
    } catch (err) {
      toast.add({
        title: extractFaanJyutError(err, '找不到指定原表格'),
        color: 'warning',
      })
    } finally {
      navigating = false
    }
  }
}

function hydrateQueryFromRoute() {
  const q = route.query
  const routeQ = typeof q.q === 'string' ? q.q : ''
  query.q = routeQ
  searchText.value = routeQ
  if (typeof q.scope === 'string' && ['all', 'headword', 'definition', 'phonetic', 'key'].includes(q.scope)) {
    query.scope = q.scope as any
  }
  query.regex = q.regex === 'true'
  if (typeof q.cellFilter === 'string' && ['null', 'normal', 'absent', 'cleared'].includes(q.cellFilter)) {
    query.cellFilter = q.cellFilter as any
  }
  if (typeof q.match === 'string' && ['any', 'all'].includes(q.match)) {
    query.match = q.match as any
  }
  query.theme = typeof q.theme === 'string' ? q.theme : ''
  query.rowMark = typeof q.rowMark === 'string' ? q.rowMark : ''
  query.hasComments = q.hasComments === 'true'
  query.source = q.source === 'platform' || q.source === 'import' ? q.source : ''
  if (typeof q.sortBy === 'string' && ['matrixOrder', 'composite', 'headword', 'updatedAt', 'completeness'].includes(q.sortBy)) {
    query.sortBy = q.sortBy as WorkspaceSortBy
  }
  query.sortDir = q.sortDir === 'desc' ? 'desc' : 'asc'
}

async function start() {
  pageActive = true
  const generation = ++pageGeneration
  const currentUid = user.value?.id
  if (currentUid !== activeUserId) {
    initialized = false
    resetLocalState()
    resetWorkspace()
    activeUserId = currentUid
  }
  const activation = activate()
  if (!initialized) {
    initialized = true
    hydrateQueryFromRoute()
    await refresh()
  } else {
    const routeQ = typeof route.query.q === 'string' ? route.query.q : ''
    if (routeQ !== query.q) {
      hydrateQueryFromRoute()
      await refresh()
    }
  }
  if (!pageActive || generation !== pageGeneration) return
  await activation
  if (!pageActive || generation !== pageGeneration) return
  await routeTarget()
}

function loadThemeOptions() {
  if (themeOptions.value.length) return Promise.resolve(themeOptions.value)
  themeOptionsRequest ??= $fetch<{ data: { options: WorkspaceThemeOption[] } }>('/api/faanjyut/themes')
    .then(({ data }) => (themeOptions.value = data.options))
    .finally(() => { themeOptionsRequest = undefined })
  return themeOptionsRequest
}

onMounted(() => {
  window.addEventListener('keydown', onGlobalKeydown)
  void start()
})

onActivated(() => {
  if (user.value?.id !== activeUserId) {
    initialized = false
    resetLocalState()
    resetWorkspace()
    activeUserId = user.value?.id
  }
  if (!pageActive) void start()
})

function leavePage() {
  pageActive = false
  ++pageGeneration
  void deactivate()
}

onDeactivated(leavePage)
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown)
  leavePage()
})

onBeforeRouteLeave(async () => {
  await finish()
  await awaitPendingSaves()
  if (warnings.value || conflicts.value || batchBusy.value) return false
  return true
})

watch(
  () => [route.query.lexeme, route.query.column, route.query.cell],
  () => {
    if (pageActive && initialized) void routeTarget()
  },
)

watch(
  () => route.query.q,
  (nextQ) => {
    if (!pageActive || !initialized) return
    const normalized = typeof nextQ === 'string' ? nextQ : ''
    if (normalized !== query.q) {
      query.q = normalized
      searchText.value = normalized
      void refresh()
    }
  },
)

watch(
  () => user.value?.id,
  (nextId) => {
    if (nextId === activeUserId) return
    const wasActive = pageActive
    activeUserId = nextId
    initialized = false
    resetLocalState()
    if (!wasActive) {
      resetWorkspace()
      return
    }
    void deactivate().finally(() => {
      resetWorkspace()
      if (pageActive && nextId) void start()
    })
  },
)
</script>

<style scoped>
.fj-workspace {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  color: var(--fj-ink);
  background: var(--fj-bg);
}
.fj-topbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  border-bottom: 1px solid var(--fj-border);
  background: var(--fj-surface);
  color: var(--fj-ink);
  flex-wrap: wrap;
  flex-shrink: 0;
}
.fj-brand-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.fj-brand-meta h1 {
  font-size: 15px;
  font-weight: 700;
  font-family: var(--jc-font-serif);
}
.fj-count {
  font-size: 11px;
  color: var(--fj-muted);
  white-space: nowrap;
}
.fj-sync-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  padding: 1px 6px;
  height: 22px;
  font-size: 11px;
  cursor: pointer;
}
.fj-sync-pill.ok .fj-sync-dot {
  color: #16a34a;
}
.fj-sync-pill.busy .fj-sync-dot {
  color: #2563eb;
}
.fj-sync-pill.warn {
  border-color: #d97706;
  color: var(--fj-warn);
}
.fj-peers-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  padding: 1px 5px;
  height: 22px;
  cursor: pointer;
}
.fj-avatar {
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: white;
  font-size: 10px;
  font-weight: 700;
}
.fj-avatar-more,
.fj-peers-count {
  font-size: 11px;
  padding: 0 3px;
}
.fj-peers-popover {
  padding: 8px;
  min-width: 240px;
  max-height: 280px;
  overflow: auto;
  display: grid;
  gap: 4px;
  background: var(--fj-surface);
  color: var(--fj-ink);
}
.fj-peers-title {
  font-size: 11px;
  font-weight: 700;
  color: var(--fj-muted);
}
.fj-peer-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px;
  border-bottom: 1px solid var(--fj-hairline);
  font-size: 12px;
  cursor: pointer;
}
.fj-peer-row:hover:not(:disabled) {
  background: var(--jc-accent-soft);
}
.fj-peer-go {
  font-size: 11px;
  color: var(--jc-accent);
}
.fj-search-group {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1;
  min-width: 260px;
  flex-wrap: wrap;
}
.fj-field {
  border: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  padding: 2px 6px;
  height: 26px;
  font-size: 12px;
  min-width: 0;
}
.fj-search {
  flex: 1;
  min-width: 140px;
  max-width: 300px;
}
.fj-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  flex-shrink: 0;
}
.fj-button {
  border: 1px solid var(--fj-border);
  padding: 2px 8px;
  height: 26px;
  font-size: 12px;
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  white-space: nowrap;
  cursor: pointer;
}
.fj-button:hover {
  border-color: var(--jc-accent);
}
.fj-primary {
  background: var(--jc-accent-surface);
  color: white;
  border-color: var(--jc-accent-surface);
}
.fj-warn-btn {
  border-color: var(--jc-accent);
  color: var(--jc-accent);
}
.fj-more-menu {
  padding: 4px 0;
  min-width: 140px;
  display: grid;
  background: var(--fj-surface);
  color: var(--fj-ink);
}
.fj-more-item {
  display: block;
  width: 100%;
  text-align: left;
  padding: 6px 12px;
  font-size: 12px;
  cursor: pointer;
}
.fj-more-item:hover {
  background: var(--jc-accent-soft);
  color: var(--jc-accent);
}
.fj-chips-bar,
.fj-notice-banner {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding: 3px 8px;
  font-size: 11px;
  border-bottom: 1px solid var(--fj-border);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  flex-shrink: 0;
}
.fj-chip {
  border: 1px solid var(--jc-accent);
  background: var(--jc-accent-soft);
  color: var(--jc-accent);
  padding: 1px 6px;
  cursor: pointer;
}
.fj-chip-clear,
.fj-link {
  color: var(--jc-accent);
  text-decoration: underline;
  cursor: pointer;
}
.fj-work-area {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.fj-table-area {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
}
.fj-status-bar,
.fj-mobile-status {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 8px;
  height: 24px;
  font-size: 11px;
  color: var(--fj-muted);
  border-top: 1px solid var(--fj-border);
  background: var(--fj-surface);
  flex-shrink: 0;
  overflow-x: auto;
}
.fj-mobile-status {
  height: 40px;
}
.fj-status-hints {
  display: flex;
  align-items: center;
  gap: 8px;
}
.fj-error {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 4px 8px;
  background: rgba(220, 38, 38, 0.12);
  color: var(--fj-danger);
  font-size: 12px;
}
.fj-error button {
  text-decoration: underline;
  cursor: pointer;
}
.fj-dialog {
  padding: 18px;
  max-height: 82vh;
  overflow: auto;
  background: var(--fj-surface);
  color: var(--fj-ink);
}
.fj-dialog h2 {
  font-weight: 700;
  font-size: 16px;
  margin-bottom: 10px;
}
.fj-dialog pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
  max-height: 30vh;
  overflow: auto;
  padding: 6px 0;
}
.fj-draft {
  padding: 10px 0;
  border-bottom: 1px solid var(--fj-hairline);
}
.fj-draft-col {
  padding: 1px 6px;
  font-size: 11px;
  font-weight: 600;
  border: 1px solid rgba(15, 23, 42, 0.2);
}
.fj-diff-block {
  margin-bottom: 10px;
}
.fj-diff-box {
  border: 1px solid var(--fj-border);
  padding: 8px;
  font-size: 13px;
  margin-top: 3px;
  white-space: pre-wrap;
}
.fj-del {
  background: var(--fj-del-bg);
  color: var(--fj-del-fg);
  text-decoration: line-through;
}
.fj-add {
  background: var(--fj-add-bg);
  color: var(--fj-add-fg);
  text-decoration: none;
}
.fj-merge-textarea {
  width: 100%;
  border: 1px solid var(--jc-accent);
  background: var(--fj-surface-soft);
  color: var(--fj-ink);
  padding: 6px 8px;
  font-size: 13px;
  margin-top: 3px;
}
</style>
