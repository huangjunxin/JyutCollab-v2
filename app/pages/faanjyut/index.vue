<template>
  <div class="fj-workspace">
      <FaanjyutMobileWorkbench
        v-if="isMobile"
        ref="mobile"
        v-model:view-mode="mobileMode"
        :selected="selected"
        :editing="editing"
        :sync-label="syncStatus.label"
        :match-columns="matchColumns"
        :row-target="unmappedRow?.id"
        :error="error"
        @reconnect="refreshAtAnchor"
        @select="select"
        @begin="beginCell"
        @input="updateValue"
        @finish="saveCard"
        @park="parkDraft"
        :rows="rows"
        :columns="columns"
        :visible-columns="visibleColumns"
        :visible-column-ids="matrixColumns"
        :window-start="windowStart"
        :total-rows="orderedIds.length"
        :search-text="searchText"
        :scope="searchScope"
        :cell-filter="query.cellFilter"
        :has-active-filters="activeFilterChips.length > 0 || !!query.q || !!query.cellFilter"
        :loading="loading || loadingWindow"
        :write-enabled="canWrite"
        :is-admin="isAdmin"
        :can-create="canCreateLexeme"
        :draft-count="draftList.length"
        :is-dark="isDark"
        @update:search-text="searchText = $event"
        @filters="(scope, state) => { searchScope = scope; query.cellFilter = state; applySearch() }"
        @search="applySearch"
        @reset-filters="resetFilters"
        @jump="jumpToRowNumber"
        @toggle-column="toggleColumnVisible"
        @open-detail="openMobileDetail"
        @open-comments="showComments"
        @open-history="showHistory"
        @open-create="createOpen = true"
        @open-drafts="draftsOpen = true"
        @open-activity="openPanel('activity')"
        @open-row-menu="openRowMenu"
      />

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
            @click="!connected ? refreshAtAnchor() : draftList.length ? (draftsOpen = true) : refreshAtAnchor()"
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
          <select v-model="searchScope" class="fj-field" aria-label="搜尋範圍">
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
            @keydown.esc="cancelSearch"
          />
          <button class="fj-button fj-primary" type="submit">篩選</button>
          <template v-if="query.q && !queryFailed">
              <span aria-live="polite" class="fj-count">{{ hitPosition }}/{{ hits.length }} {{ query.scope === 'key' ? '行' : '個命中' }} · {{ orderedIds.length }} 行</span>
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
            @change="syncUrlAndRefresh"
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
            @change="syncUrlAndRefresh"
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
        :total-rows="coverageTotal"
        :freeze-error="freezeError"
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

    </template>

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

      <div v-if="resultsStale && !error" class="fj-notice-banner">
        <span>{{ staleRows.size ? staleRows.size + ' 行有變更，' : '' }}篩選及排序待更新。</span>
        <button type="button" class="fj-link" @click="refreshAtAnchor">重新套用</button>
      </div>
      <div v-if="unmappedRow" class="fj-notice-banner" role="status">
        <span>{{ unmappedRow.cell }} 未對應至現有列，已定位至第 {{ orderedIds.indexOf(unmappedRow.id) + 1 }} 行</span>
        <button class="fj-link" @click="openMobileDetail(unmappedRow.id)">查看詞條</button>
      </div>
      <div v-if="query.q && hiddenHit && !queryFailed" class="fj-notice-banner">
        <button type="button" class="fj-link" @click="locate(hiddenHit)">查看隱藏列命中 · {{ columns.find(c => c.id === hiddenHit?.columnId)?.label }}</button>
      </div>
      <div v-if="referenceDraft && drafts[addressKey(referenceDraft)] && !workspace.sameCell(referenceDraft, editing)" class="fj-notice-banner">
        <button class="fj-link" @click="restoreDraft(drafts[addressKey(referenceDraft)]!)">返回原稿 · {{ draftLabel(drafts[addressKey(referenceDraft)]!) }}</button>
        <button class="fj-link" @click="referenceDraft = null">收起</button>
      </div>
      <div v-if="orderChanged" class="fj-notice-banner">
        <span>其他協作者已調整詞條行序或新增詞條。</span>
        <button type="button" class="fj-link" @click="refreshAtAnchor">立即重新載入</button>
      </div>

      <div v-if="previousView" class="fj-notice-banner">
        <span>已定位詞條。</span>
        <button type="button" class="fj-link" @click="returnToView">返回原來的視圖</button>
        <button type="button" class="fj-link" @click="keepView">留在此視圖</button>
      </div>

      <div v-if="storageError" class="fj-error" role="alert">
        <span>{{ storageError }}</span>
        <button type="button" @click="copyDrafts">複製全部草稿</button>
        <button type="button" @click="retryStorage">重試寫入本機</button>
      </div>
      <div v-if="preferenceError" class="fj-error" role="alert">
        <span>視圖未儲存 · {{ preferenceError }}</span>
        <button type="button" @click="workspace.savePreferences()">重試儲存視圖</button>
      </div>
      <div v-if="error" role="alert" class="fj-error">
        <span>{{ error }}</span>
        <button type="button" @click="refreshAtAnchor">重試</button>
        <button v-if="queryFailed && columns.length" type="button" @click="restoreQuery">恢復上次條件</button>
        <button v-if="!queryFailed" type="button" aria-label="關閉提示" @click="error = ''">×</button>
      </div>

      <FaanjyutFormulaBar
        v-if="!isMobile"
        ref="formulaBar"
        :selected="selected"
        :selected-row="selectedRow ?? undefined"
        :selected-column="selectedColumn"
        :row-index="selectedRowIndex"
        :total-rows="orderedIds.length"
        :value="selectedValue"
        :editing="editing"
        :write-enabled="writeEnabled"
        :blocked-reason="blockedReason"
        @next-editable="editTab()"
        :columns="columns"
        :visible-columns="visibleColumns"
        :comment-count="selected ? getCell(selected)?.commentCount : 0"
        :is-dark="isDark"
        @begin="beginCell"
        @input="updateValue"
        @finish="finish"
        @edit-tab="editTab"
        @jump-row="jumpToRowNumber"
        @mark-absent="applySingleCellOp('_')"
        @clear-cell="applySingleCellOp('')"
        @open-detail="openPanel('detail')"
        @open-comments="openPanel('comments')"
        @open-history="openPanel('history')"
        @open-phonetics="openPanel('phonetics')"
        @reference="openReference"
      />

      <div class="fj-work-area" :class="{ 'fj-cards-mode': cardsMode }">
        <div v-if="!cardsMode" class="fj-table-area">
          <FaanjyutWorkspaceGrid
            ref="grid"
            :ids="orderedIds"
            :rows="rows"
            :columns="visibleColumns"
            :widths="preferences.widths"
            :frozen-column-ids="preferences.frozenColumnIds"
            :selected="selected"
            :selection-range="selectionRange"
            :row-target="unmappedRow?.id"
            :failed="!!error"
            :editing="editing"
            :edit-value="editing?.value || ''"
            :pending="pending"
            :drafts="drafts"
            :people="people"
            :locks="locks"
            :session-id="sessionId"
            :acquiring="acquiring"
            :write-enabled="canWrite"
            :loading="loading || loadingWindow"
            :density="preferences.density"
            :show-group-headers="preferences.showGroupHeaders"
            :is-dark="isDark"
            :is-search-hit="isCellSearchHit"
            :match-columns="matchColumns"
            :searching="!!query.q"
            @locate="locate"
            @viewport="loadViewport"
            @select="select"
            @set-range="setSelectionRange"
            @begin="beginCell"
            @input="updateValue"
            @finish="finish"
            @navigate="navigateCell"
            @edit-tab="editTab"
            @undo="undo"
            @redo="redo"
            @copy="copyCell"
            @paste-matrix="pasteMatrix"
            @batch-edit="batchEdit"
            @resize="resizeColumn"
            @reorder-columns="reorderColumns"
            @toggle-freeze="toggleFreeze"
            @settings="showColumnSettings"
            @column-menu="openColumnMenu"
            @cell-menu="openCellMenu"
            @row-menu="openRowMenu"
            @comments="showComments"
            @open-search="focusSearchInput"
            @open-jump="formulaBar?.openJump()"
            @open-command-palette="commandOpen = true"
          />
          <footer class="fj-status-bar">
            <template v-if="isMobile && selected">
              <button v-for="tab in mobileTabs" :key="tab.key" type="button" class="fj-link" @click="openPanel(tab.key)">{{ tab.label }}</button>
            </template>
            <span>
              {{
                loading || loadingWindow
                  ? '載入中…'
                  : `第 ${orderedIds.length ? (grid?.visibleRange.start ?? 0) + 1 : 0}–${Math.min(orderedIds.length, grid?.visibleRange.end ?? 0)} 行 / 共 ${orderedIds.length.toLocaleString()} 行`
              }}
            </span>
            <span v-if="grid?.suspended" class="text-warning">空間不足，暫停凍結</span>
            <span v-if="selectionStats.total > 1" aria-live="polite">
              · 已選 {{ selectionStats.total }} 格
            <button v-if="selectionStats.missing" class="fj-link" :disabled="copying || loadingWindow" @click="inspectRange">統計完整選區</button>
            <template v-else>（有值 {{ selectionStats.normal }} · 未填 {{ selectionStats.empty }} · 無此詞 {{ selectionStats.absent }} · 已清空 {{ selectionStats.cleared }}）</template>
            </span>
            <span v-else-if="selectedRow?.sourceKey">
              · {{ selectedRow.sourceKey }}
            </span>
            <span class="ml-auto fj-status-hints">
              <button v-if="canUndo" type="button" class="fj-link" @click="undo">撤銷</button>
              <button v-if="canRedo" type="button" class="fj-link" @click="redo">重做</button>
              <UPopover>
                <button class="fj-link" type="button">圖例</button>
                <template #content><div class="p-3 text-xs">點擊列標題選整列 · 空格 未填 · _ 無此詞 · ∅ 已清空 · 灰條 載入中<br>無此詞複製為 _ 並視為已調查，未填和已清空均複製為空白<br>Alt+Enter 固定預覽 · Alt+Shift+F10 行選單<br>黃框 搜尋命中 · ↗ 隱藏列命中 · 黃角 未解決批註 · 灰角 已解決</div></template>
              </UPopover>
              <span class="fj-count">Ctrl+K 跳列</span>
            </span>
          </footer>
        </div>

        <FaanjyutWorkspacePanels
          ref="panels"
          v-model:open="panelOpen"
          v-model:tab="panelTab"
          :write-enabled="canWrite"
          :target="selected"
          :target-lexeme-label="selectedRow?.representativeChar?.display || selectedRow?.sourceKey"
          :columns="columns"
          :session-id="sessionId"
          :comment-event="commentEvent"
          :is-dark="isDark"
          @navigate="locate"
          @changed="syncRowCommentCount"
          @restore="restoreHistory"
          @restore-row="restoreRow"
          @undo-split="undoSplit"
        />
      </div>

    <FaanjyutContextMenu
      v-model:open="ctxOpen"
      :x="ctxPos.x"
      :y="ctxPos.y"
      :items="ctxItems"
      :title="ctxTitle"
    />

    <FaanjyutCommandPalette
      v-model:open="commandOpen"
      :columns="columns"
      :visible-column-ids="matrixColumns"
      :presets="allPresets"
      :total-rows="orderedIds.length"
      :is-dark="isDark"
      @jump-column="jumpToColumn"
      @jump-row="jumpToRowNumber"
      @load-preset="(id) => loadPreset(id)"
    />

    <FaanjyutColumnSettingsModal
      v-model:open="columnSettingsOpen"
      :column="settingsColumn"
      :write-enabled="canWrite"
      @saved="refreshAtAnchor"
    />
    <FaanjyutRowOperationsModal
      v-model:open="rowOperationOpen"
      :action="rowAction"
      :lexeme-id="rowTarget"
      :original-order="query.sortBy === 'matrixOrder' && query.sortDir === 'asc'"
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
    <UModal :open="!!pasteChoice" title="如何貼上多行文字？" @update:open="v => { if (!v) pasteChoice = null }">
      <template #body><pre class="whitespace-pre-wrap max-h-64 overflow-auto">{{ pasteChoice?.text }}</pre></template>
      <template #footer>
        <button class="fj-button" @click="pasteChoice = null">取消</button>
        <button class="fj-button" @click="choosePaste(true)">貼入一格</button>
        <button class="fj-button fj-primary" @click="choosePaste(false)">分成 {{ pasteChoice?.matrix.length }} 行</button>
      </template>
    </UModal>
    <UModal :open="!!batchPrompt" :title="batchPrompt?.title" @update:open="v => { if (!v) answerBatch(false) }">
      <template #body>
        <div v-if="batchPrompt" class="max-h-[55vh] overflow-auto text-xs whitespace-pre-wrap">
          <div v-for="(line, i) in batchPrompt.lines" :key="i">
            <button v-if="batchPrompt.targets?.[i]" class="fj-link" @click="jumpBatch(batchPrompt.targets[i]!)">{{ line }}</button>
            <span v-else>{{ line }}</span>
          </div>
        </div>
        <div v-if="batchPrompt?.retry" class="flex flex-wrap gap-2 mt-2">
          <button v-for="reason in retryReasons" :key="reason" class="fj-link" @click="retrySkipped(reason)">{{ reason === '有本機草稿' ? '另行寫入，保留本機草稿' : '重試 · ' + reason }}</button>
        </div>
      </template>
      <template #footer>
        <button v-if="batchPrompt?.source" class="fj-button" @click="copyText(batchPrompt.source)">複製原文</button>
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
          <button v-if="draftList.length" class="fj-link" @click="copyDrafts">複製全部草稿</button>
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
            <span class="fj-count">{{ draftTime(draft.updatedAt) }} · {{ pending[addressKey(draft)] ? '儲存中' : workspace.sameCell(editing, draft) ? '編輯中' : draft.conflict ? '需合併' : draft.error ? '待重試' : '本機草稿' }}</span>
            <pre>{{ draft.value || '（清空）' }}</pre>
            <p v-if="draft.error" class="text-red-600 dark:text-red-400 text-xs mb-2">
              {{ draft.error }}
            </p>
            <div class="flex gap-2 flex-wrap">
              <button type="button" class="fj-button" @click="copyText(draft.value)">複製</button>
              <template v-if="!pending[addressKey(draft)] && !workspace.sameCell(editing, draft) && !retrying">
                <button type="button" class="fj-button fj-primary" @click="retrySingleDraft(draft)">
                  重試儲存
                </button>
                <button type="button" class="fj-button" @click="restoreDraft(draft)">
                  定位並編輯
                </button>
                <button type="button" class="fj-button" @click="discardDraft(draft)">
                  捨棄
                </button>
              </template>
            </div>
          </article>
        </div>
      </template>
    </UModal>

    <FaanjyutConflictEditor
      v-if="conflicts"
      :draft="conflicts"
      :label="draftLabel(conflicts)"
      :swatch="columnSwatchForId(conflicts.columnId)"
      :current="conflictBase.value"
      :busy="merging"
      @close="conflicts = null"
      @save="saveMergedConflict"
    />

    <UModal
      :open="!!warnings"
      title="請檢查義項引用"
      :ui="{ content: 'rounded-none' }"
      @update:open="(v) => { if (!v) returnToWarning() }"
    >
      <template #content>
        <div v-if="warnings" class="fj-dialog">
          <h2>請檢查義項引用</h2>
          <ul class="list-disc pl-5 text-sm space-y-1">
            <li v-for="(warning, index) in warnings.messages" :key="index">
              <button v-if="warnings.issues?.[index]" class="fj-link" @click="openReference(warnings.issues[index]!)">{{ warningText(warning) }}</button>
              <span v-else>{{ warningText(warning) }}</span>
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
  CellDraft, CellRange, WorkspacePreferences,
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
import { useFaanjyutClipboard } from '~/composables/useFaanjyutClipboard'
import { isLanguageColumn, isThemeColumn, readGridRows } from '~/utils/faanjyutGrid'
import { builtinViews, frozenSpace, minimumViewport } from '~/utils/faanjyutView'
import { workspaceQuery, queryParams } from '~/utils/faanjyutQuery'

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

const workspace = useFaanjyutWorkspace({ currentAnchor, scrollToAnchor })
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
  writeEnabled, canWrite, filterColumns, lastQuery, hits, staleRows, queryFailed, preferenceError, retryStorage,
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
  matrixColumns, temporaryColumns, matchColumns, coverageTotal, resultsStale, reconnect, parkDraft,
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
  changeColumns: applyColumns,
  queuePreferences,
  begin,
  select,
  setSelectionRange,
  getSelectedRangeCells,
  finish,
  awaitPendingSaves,
  updateValue,
  batchEdit, batchPrompt, retryReasons, retrySkipped, batchBusy, batchProgress, answerBatch, stopBatch, storageError,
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
  scrollLeft: number
  getOffset: () => number
  restoreScroll: (x: number, offset: number) => void
  viewportWidth: number
  suspended: boolean
  visibleRange: { start: number; end: number }
  focusGrid: () => void
}>()
const panels = ref<{ reload: () => Promise<void> }>()
const formulaBar = ref<{ openJump: () => void }>()
const searchInputEl = ref<HTMLInputElement>()

const searchText = ref('')
const searchScope = ref(query.scope)
const mobileMode = ref<'cards' | 'grid'>('cards')
const cardsMode = computed(() => isMobile.value && mobileMode.value === 'cards')
const mobile = ref<{ reveal: (id: string) => void; getAnchor: () => string | undefined }>()
const mobileTabs = [{ key: 'detail', label: '詳情' }, { key: 'comments', label: '批註' }, { key: 'history', label: '歷史' }] as const
const hiddenHit = computed(() => {
  if (!query.q) return
  const shown = new Set(matrixColumns.value)
  for (const id of orderedIds.value) {
    if (staleRows.value.has(id)) continue
    const columnId = matchColumns.value[id]?.find(col => !shown.has(col))
    if (columnId) return { lexemeId: id, columnId }
  }
})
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
  restoreNull?: boolean
  columnId: string
  value: string
  expectedVersion: number
} | null>(null)
const themeOptions = shallowRef<WorkspaceThemeOption[]>([])
let themeOptionsRequest: Promise<WorkspaceThemeOption[]> | undefined
const lastCreatedLexemeId = ref<string | null>(null)
const conflictBase = ref({ version: 0, value: '' })
const merging = ref(false)
const { copying, copyText, copyCell, inspectRange, pasteChoice, choosePaste, pasteMatrix } = useFaanjyutClipboard(workspace, beginCell)
const retrying = ref(false)

const ctxOpen = ref(false)
const ctxTitle = ref('')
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
const blockedReason = computed(() => {
  if (!selected.value || editing.value) return ''
  if (!writeEnabled.value) return '字表暫停寫入'
  if (queryFailed.value) return '請先更新結果'
  if (!canWrite.value || batchBusy.value || !rows.value.some(row => row.id === selected.value?.lexemeId)) return '等候資料載入'
  if (!selectedColumn.value?.canEdit) return '此列唯讀'
  const lock = locks.value[addressKey(selected.value)]
  return lock && lock.sessionId !== sessionId.value ? (lock.name || '協作者') + ' 正在編輯' : ''
})
const selectedValue = computed(() =>
  selected.value ? cellValue(getCell(selected.value)) : '',
)
const creationColumns = computed(() =>
  columns.value.filter(
    (c) => c.sourceRole === 'domestic' || c.sourceRole === 'external',
  ),
)
const allPresets = computed(() => [...builtinViews(columns.value), ...preferences.value.presets])
const currentPreset = computed(() =>
  preferences.value.presets.find(
    (p) => p.id === preferences.value.currentPresetId,
  ),
)
const presetDirty = computed(
  () =>
    !!currentPreset.value &&
    ((currentPreset.value.density ?? 'compact') !== preferences.value.density ||
      JSON.stringify(currentPreset.value.columnIds) !==
      JSON.stringify(preferences.value.matrixColumns) ||
      JSON.stringify(currentPreset.value.frozenColumnIds) !==
        JSON.stringify(preferences.value.frozenColumnIds)),
)

const syncStatus = computed(() => {
  const saving = pendingCount.value
  const local = draftList.value.filter(d => !pending.value[addressKey(d)]).length
  const status = [connected.value ? '已連線' : '重連中']
  if (!writeEnabled.value) status.push('唯讀')
  if (saving) status.push('儲存中 ' + saving)
  if (local) status.push('本機草稿 ' + local)
  if (storageError.value) status.push('本機寫入失敗')
  const label = status.join(' · ')
  return { tone: storageError.value || local || !connected.value ? 'warn' : saving ? 'busy' : 'ok', label, title: storageError.value || label }
})

const hitPosition = computed(() => hits.value.findIndex(cell => workspace.sameCell(cell, selected.value)) + 1)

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
      label: `${query.match === 'any' ? '任一列' : '全部列'}: ${stateMap[query.cellFilter]}（${filterColumns.value.length} 列）`,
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
      label: `${i ? query.columnFilterLogic === 'and' ? '且 ' : '或 ' : ''}${colName}: ${stateLabel}`,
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
      completeness: '有讀音列數',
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

const previousView = shallowRef<{
  params: Record<string, string>
  anchor?: string
  selection: CellAddress | null
  left: number
  offset: number
  range: CellRange | null
  order: string[]
  layout: Omit<WorkspacePreferences, 'presets'>
} | null>(null)

watch(conflicts, (c) => {
  if (!c) return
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
  referenceDraft.value = null
  searchScope.value = 'all'
  mobileMode.value = 'cards'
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

function currentAnchor() {
  return grid.value?.getAnchor() ?? mobile.value?.getAnchor() ?? selected.value?.lexemeId
}

async function scrollToAnchor(anchor?: string) {
  await nextTick()
  const index = anchor && orderedIds.value.includes(anchor) ? orderedIds.value.indexOf(anchor) : windowStart.value
  grid.value?.scrollToRow(index)
  const id = orderedIds.value[index]
  if (id) mobile.value?.reveal(id)
}

async function refreshAtAnchor() {
  const retryQuery = queryFailed.value
  const retryGrid = !!error.value && !retryQuery && !!selected.value
  reconnect()
  const anchor = currentAnchor()
  await refresh(anchor, true)
  if (error.value || loading.value) return
  if (retryQuery) await router.replace({ query: queryParams(query) })
  await scrollToAnchor(anchor)
  if (retryGrid && selected.value) grid.value?.focusGrid()
}

function syncSearch() {
  searchText.value = query.q
  searchScope.value = query.scope
}

function cancelSearch(event: KeyboardEvent) {
  if (event.isComposing) return
  if (searchText.value !== query.q || searchScope.value !== query.scope) syncSearch()
  else grid.value?.focusGrid()
}

async function restoreQuery() {
  Object.assign(query, workspaceQuery(queryParams(lastQuery.value)))
  syncSearch()
  await syncUrlAndRefresh()
}

async function syncUrlAndRefresh() {
  if (!query.cellFilter) query.columns = ''
  await refresh()
  if (error.value || loading.value) return
  await router.replace({ query: queryParams(query) })
  await scrollToAnchor()
}

async function applySearch() {
  query.scope = searchScope.value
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
  Object.assign(query, payload, { q: searchText.value.trim(), scope: searchScope.value })
  await syncUrlAndRefresh()
}

async function resetFilters() {
  Object.assign(query, workspaceQuery())
  syncSearch()
  await syncUrlAndRefresh()
}

async function jumpSearchHit(direction: 1 | -1) {
  const hit = findNextHit(direction)
  if (!hit) return
  if (hitPosition.value && (direction === 1 ? hitPosition.value === hits.value.length : hitPosition.value === 1)) {
    toast.add({ title: direction === 1 ? '已回到首個命中格' : '已跳至最後一個命中格' })
  }
  await locate(hit)
}

async function jumpToRowNumber(target: number) {
  if (!Number.isInteger(target) || target < 1 || target > orderedIds.value.length) {
    toast.add({
      title: `請輸入 1–${orderedIds.value.length} 的行號`,
      color: 'warning',
    })
    return
  }
  const columnId = selected.value?.columnId || visibleColumns.value[0]?.id
  if (columnId) await locate({ lexemeId: orderedIds.value[target - 1]!, columnId })
}

async function jumpToColumn(columnId: string) {
  if (!matrixColumns.value.includes(columnId)) {
    await changeColumns([...preferences.value.matrixColumns, columnId])
  }
  const lexemeId = selected.value?.lexemeId && orderedIds.value.includes(selected.value.lexemeId)
    ? selected.value.lexemeId : rows.value[0]?.id
  if (lexemeId) await locate({ lexemeId, columnId })
}

function rememberView() {
  const { matrixColumns, frozenColumnIds, currentPresetId, density, widths, showGroupHeaders } = preferences.value
  previousView.value ??= {
    params: queryParams(query), anchor: currentAnchor(), selection: selected.value,
    left: grid.value?.scrollLeft ?? 0, offset: grid.value?.getOffset() ?? 0, range: selectionRange.value, order: orderedIds.value,
    layout: { matrixColumns: [...matrixColumns], frozenColumnIds: [...frozenColumnIds], currentPresetId, density, widths: { ...widths }, showGroupHeaders },
  }
}

async function locate(address: CellAddress) {
  if (!columns.value.some(c => c.id === address.columnId)) {
    toast.add({ title: '此列已移除', color: 'warning' })
    return
  }
  await finish()
  const missing = !orderedIds.value.includes(address.lexemeId)
  const hidden = !matrixColumns.value.includes(address.columnId)
  if (missing) {
    try {
      await readGridRows([address.lexemeId], [address.columnId], [])
    } catch (cause) {
      toast.add({ title: extractFaanJyutError(cause, '找不到詞條'), color: 'warning',
        actions: [{ label: '回收站', onClick: () => openPanel('trash') }] })
      return
    }
  }
  if (missing || hidden) {
    rememberView()
  }
  if (hidden) temporaryColumns.value = [address.columnId]
  if (missing || queryFailed.value) {
    if (missing) {
      Object.assign(query, workspaceQuery())
      syncSearch()
    }
    await refresh(address.lexemeId)
    if (error.value) return
  }
  const index = orderedIds.value.indexOf(address.lexemeId)
  if (index < 0) {
    toast.add({ title: '詞條未在字表中，請檢查回收站', color: 'warning' })
    return
  }
  await loadWindow(index)
  if (!rows.value.some(row => row.id === address.lexemeId)) return
  await select(address)
  await nextTick()
  grid.value?.reveal(address)
  mobile.value?.reveal(address.lexemeId)
}

async function locateByLexemeId(lexemeId: string) {
  const columnId = visibleColumns.value[0]?.id || columns.value[0]?.id
  if (columnId) await locate({ lexemeId, columnId })
}

async function keepView() {
  const ids = matrixColumns.value
  previousView.value = null
  await changeColumns(ids)
  await router.replace({ query: queryParams(query) })
}

async function returnToView() {
  const view = previousView.value
  if (!view) return
  await finish()
  temporaryColumns.value = []
  Object.assign(preferences.value, view.layout)
  queuePreferences()
  Object.assign(query, workspaceQuery(view.params))
  syncSearch()
  await refresh(view.anchor)
  if (error.value) return
  selected.value = null
  if (view.selection && orderedIds.value.includes(view.selection.lexemeId) && matrixColumns.value.includes(view.selection.columnId)) {
    await select(view.selection)
  }
  previousView.value = null
  await router.replace({ query: view.params })
  await scrollToAnchor(view.anchor)
  grid.value?.restoreScroll(view.left, view.offset)
  const range = view.range
  if (range && view.order.length === orderedIds.value.length && view.order.every((id, i) => orderedIds.value[i] === id) && [range.anchor, range.focus].every(c => orderedIds.value.includes(c.lexemeId) && matrixColumns.value.includes(c.columnId))) {
    setSelectionRange(range)
  }
}

watch(cardsMode, async () => {
  const anchor = editing.value?.lexemeId ?? currentAnchor()
  await nextTick()
  if (anchor) await scrollToAnchor(anchor)
  if (editing.value) grid.value?.reveal(editing.value)
})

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
  if (batchBusy.value || queryFailed.value) {
    toast.add({ title: '待資料更新後再編輯', color: 'warning' })
    return
  }
  if (loading.value) return
  const loaded = rows.value.some(r => r.id === address.lexemeId)
  if (!loaded && error.value) return
  if (loadingWindow.value || !loaded) {
    const index = orderedIds.value.indexOf(address.lexemeId)
    if (index < 0) return
    await select(address)
    await loadWindow(index)
    if (!workspace.sameCell(address, selected.value) || !rows.value.some(row => row.id === address.lexemeId)) return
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

const referenceDraft = ref<CellAddress | null>(null)

async function openReference(address: CellAddress) {
  const current = editing.value || warnings.value?.draft
  if (current) referenceDraft.value = { lexemeId: current.lexemeId, columnId: current.columnId }
  if (editing.value) await parkDraft()
  if (warnings.value) await confirmWarnings(false, false)
  await locate(address)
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

async function saveCard() {
  const session = editing.value
  if (!session) return
  const ok = await finish()
  if (!ok && !conflicts.value && !warnings.value) draftsOpen.value = true
}


function jumpBatch(address: CellAddress) {
  answerBatch(false)
  void locate({ lexemeId: address.lexemeId, columnId: address.columnId })
}

function editTab(event?: KeyboardEvent) {
  const cols = visibleColumns.value
  const direction = event?.shiftKey ? -1 : 1
  const ids = orderedIds.value
  if (!cols.length || !ids.length) return
  let row = Math.max(0, ids.indexOf(selected.value?.lexemeId || ids[0]!))
  let col = Math.max(
    0,
    cols.findIndex((c) => c.id === selected.value?.columnId),
  )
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
    if (!event) toast.add({ title: '後面沒有可寫格' })
    void finish()
    return
  }
  event?.preventDefault()
  row = Math.floor(position / cols.length)
  col = position % cols.length
  const address = { lexemeId: ids[row]!, columnId: cols[col]!.id }
  void editAt(address, row)
}

async function editAt(address: CellAddress, row: number) {
  await select(address)
  if (!rows.value.some(r => r.id === address.lexemeId)) await loadWindow(row)
  if (workspace.sameCell(selected.value, address)) await beginCell(address)
}

let panelTrigger: HTMLElement | null = null
watch(panelOpen, async open => {
  if (open) return
  await nextTick()
  if (!pageActive || editing.value || document.querySelector('[role="dialog"]')) return
  if (panelTrigger?.isConnected && panelTrigger !== document.body) panelTrigger.focus({ preventScroll: true })
  else if (cardsMode.value && selected.value) mobile.value?.reveal(selected.value.lexemeId)
  else grid.value?.focusGrid()
})

function openPanel(tab: typeof panelTab.value) {
  if (!panelOpen.value) panelTrigger = document.activeElement as HTMLElement | null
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
  const columnId = visibleColumns.value[0]?.id
  if (columnId) void select({ lexemeId, columnId }).then(() => openPanel('detail'))
}

function showColumnSettings(column: WorkspaceColumn) {
  if (isAdmin.value && writeEnabled.value) {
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
  ctxTitle.value = ''
  const col = columns.value.find((c) => c.id === address.columnId)
  const rangeCells = getSelectedRangeCells()
  const byId = new Map(columns.value.map(item => [item.id, item]))
  const editableRange = rangeCells.filter(addr => {
    const c = byId.get(addr.columnId)
    return c?.canEdit && !isThemeColumn(c)
  })
  const absentCount = editableRange.filter(a => isLanguageColumn(byId.get(a.columnId))).length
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

function filterColumn(columnId: string, state: ColumnFilterRule['state'], only = false) {
  const rules = only ? [] : query.columnFilters.filter(rule => rule.columnId !== columnId)
  if (rules.length >= 10) return toast.add({ title: '已達 10 個列條件，請先移除一項', color: 'warning' })
  query.columnFilters = [...rules, { columnId, state }]
  if (only) query.cellFilter = ''
  void syncUrlAndRefresh()
}

function openColumnMenu(column: WorkspaceColumn, event: MouseEvent) {
  ctxTitle.value = column.label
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
      action: () => filterColumn(column.id, 'normal'),
    },
    {
      key: 'filter-null',
      label: '篩選：此列未填',
      action: () => filterColumn(column.id, 'null'),
    },
    { key: 'only-normal', label: '只按此列有值', action: () => filterColumn(column.id, 'normal', true) },
    { key: 'only-null', label: '只按此列未填', action: () => filterColumn(column.id, 'null', true) },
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
            disabled: !writeEnabled.value,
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
  ctxTitle.value = [row?.representativeChar?.display, row?.sourceKey || id].filter(Boolean).join(' · ')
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

async function rowsChanged(result: { action: string; lexemeId: string; targetId?: string }) {
  const moved = ['move', 'split', 'merge'].includes(result.action)
  if (moved) {
    rememberView()
    const view = previousView.value
    if (view?.anchor === result.lexemeId) {
      const index = orderedIds.value.indexOf(result.lexemeId)
      view.anchor = orderedIds.value[index + 1] ?? orderedIds.value[index - 1]
    }
  }
  await refreshAtAnchor()
  if (result.action !== 'delete') {
    const target = ['merge', 'split'].includes(result.action) ? result.targetId : null
    await locateByLexemeId(target || result.lexemeId)
    if (moved && selectedRowIndex.value) toast.add({ title: '已定位至結果第 ' + selectedRowIndex.value + ' 行' })
  }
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
  nextVisibleIds = nextVisibleIds.filter(id => !temporaryColumns.value.includes(id))
  const frozenSet = new Set(preferences.value.frozenColumnIds)
  const nextFrozen = nextVisibleIds.filter((id) => frozenSet.has(id))
  void changeColumns(nextVisibleIds, nextFrozen)
}

function toggleColumnVisible(columnId: string) {
  if (temporaryColumns.value.includes(columnId)) {
    temporaryColumns.value = temporaryColumns.value.filter(id => id !== columnId)
    void changeColumns(preferences.value.matrixColumns)
    return
  }
  const cur = preferences.value.matrixColumns
  const next = cur.includes(columnId)
    ? cur.filter((id) => id !== columnId)
    : [...cur, columnId]
  if (!next.length) {
    toast.add({ title: '請至少保留一列', color: 'warning' })
    return
  }
  void changeColumns(
    next,
    preferences.value.frozenColumnIds.filter((id) => next.includes(id)),
  )
}

function freezeError(ids: string[], frozen: string[]) {
  if (frozen.length > 50) return '最多凍結 50 列'
  if (!grid.value || !frozen.some(id => !preferences.value.frozenColumnIds.includes(id))) return ''
  const width = frozenSpace(columns.value, preferences.value.widths, frozen)
  const missing = minimumViewport(width, ids.length === frozen.length) - grid.value.viewportWidth
  return missing > 0 ? '凍結空間尚欠 ' + missing + 'px，請減少凍結列' : ''
}

function toggleFreeze(id: string) {
  if (temporaryColumns.value.includes(id)) {
    toast.add({ title: '請先選「留在此視圖」再凍結臨時列', color: 'warning' })
    return
  }
  const current = preferences.value.frozenColumnIds
  const next = current.includes(id)
    ? current.filter((value) => value !== id)
    : [...current, id]
  const reason = freezeError(matrixColumns.value, next)
  if (reason) return toast.add({ title: reason, color: 'warning' })
  preferences.value.frozenColumnIds = next
  queuePreferences()
}

async function changeColumns(ids: string[], frozen?: string[]) {
  const hadSharedScope = !!query.columns
  await applyColumns(ids, frozen)
  if (hadSharedScope && !query.columns && !error.value && !previousView.value) {
    await router.replace({ query: queryParams(query) })
  }
}

async function applyToolbarSelection(cols: string[], frozenIds: string[]) {
  await changeColumns(cols, frozenIds)
}

async function loadPreset(id: string, builtin?: WorkspacePreset) {
  const preset =
    builtin ?? allPresets.value.find((p) => p.id === id)
  if (!preset) return
  const validSet = new Set(columns.value.map((c) => c.id))
  const validColumns = preset.columnIds.filter((colId) => validSet.has(colId))
  const validFrozen = preset.frozenColumnIds.filter((colId) =>
    validColumns.includes(colId),
  )
  if (!validColumns.length) return toast.add({ title: '此視圖沒有可用列', color: 'warning' })
  const reason = freezeError(validColumns, validFrozen)
  if (reason) return toast.add({ title: reason, color: 'warning' })
  if (presetDirty.value && !window.confirm('捨棄當前視圖未儲存的編排？')) return
  preferences.value.currentPresetId = id
  if (preset.density) preferences.value.density = preset.density
  await changeColumns(validColumns, validFrozen)
}

function createPreset(name: string) {
  if (preferences.value.presets.length >= 100) return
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
        isLanguageColumn(c) &&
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
  if (presetDirty.value && !window.confirm('捨棄當前視圖未儲存的編排？')) return
  preferences.value.currentPresetId = null
  await changeColumns(defaultIds, freezeError(defaultIds, defaultFrozen) ? [] : defaultFrozen)
}

function shareAddress(address: CellAddress) {
  const url = new URL('/faanjyut', location.origin)
  url.search = new URLSearchParams(queryParams(query)).toString()
  if (query.cellFilter) url.searchParams.set('columns', filterColumns.value.join(','))
  url.searchParams.set('lexeme', address.lexemeId)
  url.searchParams.set('column', address.columnId)
  void copyText(url.href)
}

function copyDrafts() {
  void copyText(draftList.value.map(d => [draftLabel(d), d.value].join('\t')).join('\n'))
}

function draftTime(time: number) {
  const minutes = Math.floor((Date.now() - time) / 60_000)
  const relative = minutes < 1 ? '剛剛' : minutes < 60 ? minutes + ' 分鐘前' : minutes < 1440 ? Math.floor(minutes / 60) + ' 小時前' : Math.floor(minutes / 1440) + ' 日前'
  return relative + ' · ' + new Date(time).toLocaleString('zh-HK')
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
  await confirmWarnings(false, workspace.sameCell(selected.value, draft))
}

async function restoreDraft(draft: CellDraft) {
  draftsOpen.value = false
  await locate(draft)
  if (workspace.sameCell(selected.value, draft)) await begin(draft, undefined, true)
}

async function retrySingleDraft(draft: CellDraft) {
  const ok = await retryDraft(draft)
  toast.add({ title: ok ? '已儲存草稿' : '仍有草稿待處理', color: ok ? 'success' : 'warning' })
}

async function saveMergedConflict(value: string) {
  const draft = conflicts.value
  if (!draft || merging.value) return
  merging.value = true
  try {
    await locate(draft)
    if (!workspace.sameCell(selected.value, draft)) return
    await begin(draft, value, false, conflictBase.value)
    if (workspace.sameCell(editing.value, draft) && await finish()) conflicts.value = null
  } finally {
    merging.value = false
  }
}

async function restoreHistory(payload: {
  target: CellAddress
  value: string
  expectedVersion: number
  restoreNull?: boolean
}) {
  await locate(payload.target)
  if (!workspace.sameCell(selected.value, payload.target)) return
  const column = columns.value.find(
    (item) => item.id === payload.target.columnId,
  )
  if (['DI', 'DJ', 'DK'].includes(column?.sourceColumnLetter || '')) {
    if (!isAdmin.value || !writeEnabled.value) return
    themeRow.value = payload.target.lexemeId
    themeRestore.value = {
      columnId: payload.target.columnId,
      value: payload.value,
      restoreNull: payload.restoreNull,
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
  if (!pageActive || event.defaultPrevented || event.isComposing ||
      (event.target instanceof Element && event.target.closest('[role="dialog"], [role="alertdialog"], .panel, [contenteditable="true"]'))) return
  if (event.target instanceof Element && event.target.closest('textarea, input:not(.fj-search), select')) return
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    commandOpen.value = true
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

const unmappedRow = ref<{ id: string; cell: string } | null>(null)
watch([selected, orderedIds], () => {
  if (selected.value || !orderedIds.value.includes(unmappedRow.value?.id || '')) unmappedRow.value = null
})

function resolveColumnFromSourceCell(sourceCell: string): string | undefined {
  const cellPart = (sourceCell.includes('!') ? sourceCell.split('!').pop() : sourceCell) ?? ''
  const match = cellPart.trim().match(/^([A-Za-z]+)\d+$/)
  const letter = match?.[1]?.toUpperCase()
  const matched = letter
    ? columns.value.find((c) => c.sourceColumnLetter?.toUpperCase() === letter)
    : undefined
  return matched?.id
}

async function routeTarget() {
  if (navigating) return
  const lexemeId =
    typeof route.query.lexeme === 'string' ? route.query.lexeme : ''
  const columnId =
    typeof route.query.column === 'string' ? route.query.column : ''
  const cellParam =
    typeof route.query.cell === 'string' ? route.query.cell.trim() : ''

  if (lexemeId && route.query.comment && !columnId) {
    await locateByLexemeId(lexemeId)
    if (selected.value?.lexemeId === lexemeId) openPanel('comments')
    return
  }
  if (lexemeId && columnId) {
    navigating = true
    try {
      await locate({ lexemeId, columnId })
      if (route.query.comment && workspace.sameCell(selected.value, { lexemeId, columnId })) openPanel('comments')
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
      } else {
        const id = res.data.lexemeId
        await locateByLexemeId(id)
        if (selected.value?.lexemeId === id) {
          selected.value = null
          unmappedRow.value = { id, cell: cellParam }
          await scrollToAnchor(id)
        }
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

async function hydrateRoute(initial = false) {
  const next = workspaceQuery(route.query)
  if (initial || JSON.stringify(queryParams(next)) !== JSON.stringify(queryParams(query))) {
    Object.assign(query, next)
    syncSearch()
    await refresh()
    await scrollToAnchor()
  }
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
  const initial = !initialized
  initialized = true
  await hydrateRoute(initial)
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
  const view = previousView.value
  if (view) {
    Object.assign(preferences.value, view.layout)
    temporaryColumns.value = []
    previousView.value = null
    queuePreferences()
    initialized = false
  }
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
  () => route.fullPath,
  async () => {
    if (!pageActive || !initialized || navigating || route.path !== '/faanjyut') return
    await hydrateRoute()
    await routeTarget()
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
.fj-work-area.fj-cards-mode { flex: none; }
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
  min-width: min(500px, 100%);
  overflow-x: auto;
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
  overflow-x: auto;
  white-space: nowrap;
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
@media (min-width: 1024px) {
  .fj-work-area { position: relative; container: fj-work / inline-size; }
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
.fj-status-bar {
  white-space: nowrap;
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
@media (max-width: 1023px) {
  .fj-status-bar { height: 40px; }
  .fj-work-area.fj-cards-mode { overflow: visible; }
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
</style>
