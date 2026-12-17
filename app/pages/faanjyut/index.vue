<template>
  <div class="fj-workspace" :class="{ 'fj-focus': focusMode && !isMobile }">
    <FaanjyutColumnPicker v-model:open="pickerOpen" :widths="pickWidths" :columns="columns" :rows="rows" :dark="isDark"
      :visible="matrixColumns" :references="preferences.references" @saved="workspace.syncColumns" @references="setReferences" />
      <FaanjyutMobileWorkbench
        v-if="isMobile"
        ref="mobile"
        :display="preferences.display" :favorites="preferences.favorites"
        @favorite="toggleFavorite" @symbols="setSymbols" @seek-blank="seekBlank"
        v-model:view-mode="mobileMode"
        :selected="selected"
        :editing="editing"
        :sync-label="syncStatus.label"
        :match-columns="found ?? matchColumns"
        :row-target="unmappedRow?.id"
        :error="error"
        @reconnect="openStatus"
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
        :access="access.items"
        :can-create="canCreateLexeme"
        :draft-count="unfinishedCount"
        :is-dark="isDark"
        @update:search-text="searchText = $event"
        @filters="(scope, state) => { searchScope = scope; query.cellFilter = state; applySearch() }"
        @reset-filters="resetFilters"
        @jump="jumpToRowNumber"
        @toggle-column="!taskColumns.length && toggleColumnVisible($event)"
        :fill-column="fillColumn" :task="!!taskColumns.length" @advance="survey.advance" @skip="survey.skip"
        @survey="(id, bottom) => survey.start(id, undefined, bottom)" @compare="chooseComparison"
        @open-detail="openMobileDetail"
        @open-comments="showComments"
        @open-history="showHistory"
        @meanings="openMeanings"
        @settings="showColumnSettings"
        @open-create="createOpen = true"
        @open-drafts="draftsOpen = true"
        @open-activity="openPanel('activity')"
        @open-row-menu="openRowMenu"
      >
        <template #find>
          <FaanjyutFindBar mobile ref="findBar" v-model="found" :ids="orderedIds" :columns="matrixColumns"
          :selected="selected" :locate="jump" @start="startFind" @close="closeFind" />
        </template>
        <template #display>
          <button class="fj-button" type="button" @click="advanced?.toggle()">高級篩選</button>
          <button v-if="isAdmin" class="fj-button" type="button" @click="permissionsOpen = true">字表權限</button>
          <button v-if="canWrite" class="fj-button" type="button" @click="openReplace()">替換</button>
          <button v-for="col in favoriteColumns" :key="col.id" type="button" class="shrink-0 px-2 min-h-9"
            :style="columnSwatchForId(col.id)" @click="jumpToColumn(col.id)">★ {{ col.label }}</button>
          <FaanjyutDisplayMenu :mobile="cardsMode" :display="preferences.display" @change="updateDisplay" />
          <button v-if="hiddenColumns.length" class="fj-button" @click="restoreHidden">恢復隱藏列</button>
          <button v-if="bookmark && !taskColumns.length" class="fj-button" @click="resumeBookmark">上次位置</button>
        </template>
      </FaanjyutMobileWorkbench>

    <template v-else>
      <header class="fj-topbar">
        <button type="button" class="fj-button" @click="focusMode = !focusMode">{{ focusMode ? '退出專注' : '專注' }}</button>
        <FaanjyutDisplayMenu :display="preferences.display" :admin="access.items.columns && canWrite" @change="updateDisplay" @widths="openPicker(true)" />
        <button v-if="!taskColumns.length && !hiddenColumns.length && collapsible.length" class="fj-button" @click="collapseFrozen">收窄凍結區</button>
        <button v-if="!taskColumns.length && hiddenColumns.length" type="button" class="fj-button" @click="restoreHidden">恢復隱藏列 ({{ hiddenColumns.length }})</button>
        <div class="fj-brand-meta">
          <h1>泛粵字表</h1>
          <span class="fj-count">
            <span>{{ orderedIds.length.toLocaleString() }} 行</span> <span class="ml-2">{{ visibleColumns.length }}/{{ columns.length }} 列</span>
          </span>
          <button
            type="button"
            class="fj-sync-pill"
            :class="syncStatus.tone"
            :title="syncStatus.title"
            @click="openStatus"
          >
            <span class="fj-sync-dot">●</span>
            <span v-for="item in syncStatus.status" :key="item">{{ item }}</span>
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

        <FaanjyutFindBar :can-replace="canWrite" @replace="openReplace" ref="findBar" v-model="found" :ids="orderedIds" :columns="matrixColumns"
          :selected="selected" :locate="jump" @start="startFind" @close="closeFind" />
        <button class="fj-button" type="button" :aria-expanded="filtersOpen" aria-controls="fj-filters"
          @click="filtersOpen = !filtersOpen">{{ filtersOpen ? '收起篩選' : '篩選' }}</button>

        <button type="button" class="fj-button" title="拖入列標題添加條件"
          :class="{ 'fj-primary': draggingColumn }" @dragover.prevent="draggingColumn = true"
          @dragleave="draggingColumn = false" @drop.prevent="dropFilter" @click="advanced?.toggle()">高級篩選{{ query.columnFilters.length ? ' (' + query.columnFilters.length + ')' : '' }}</button>

        <form id="fj-filters" v-show="filtersOpen" class="fj-search-group" @submit.prevent="applySearch">
          <select v-model="searchScope" class="fj-field" aria-label="搜索範圍">
            <option value="all">全部內容</option>
            <option value="headword">字頭</option>
            <option value="definition">釋義</option>
            <option value="phonetic">方音</option>
            <option value="literal">方音（嚴格原文）</option>
            <option value="key">詞條鍵</option>
          </select>
          <input
            v-model="searchText"
            class="fj-field fj-search"
            placeholder="篩選字頭、釋義、方音…"
            aria-label="篩選字表"
            maxlength="100"
            @keydown.esc="cancelSearch"
          />
          <button class="fj-button fj-primary" type="submit">應用篩選</button>
          <template v-if="query.q && !queryFailed">
              <span aria-live="polite" class="fj-count">{{ hitPosition }}/{{ hits.length }} {{ query.scope === 'key' ? '行' : '個命中' }}</span>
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
            草稿與待辦<template v-if="unfinishedCount"> ({{ unfinishedCount }})</template>
          </button>
          <button type="button" class="fj-button" @click="openPanel('activity')">
            最近修改
          </button>
          <UPopover>
            <button type="button" class="fj-button">更多 ▾</button>
            <template #content>
              <div class="fj-more-menu">
                <button type="button" class="fj-more-item" :disabled="queryFailed" @click="shareAddress()">複製當前篩選</button>
                <button type="button" class="fj-more-item" @click="openPanel('trash')">
                  回收站
                </button>
                <button v-if="isAdmin" class="fj-more-item" type="button" @click="permissionsOpen = true">字表權限</button>
                <NuxtLink v-if="isAdmin" class="fj-more-item" to="/faanjyut/import-batches">
                  導入報告
                </NuxtLink>
                <NuxtLink v-if="isAdmin" class="fj-more-item" to="/faanjyut/export">
                  導出
                </NuxtLink>
                <button type="button" class="fj-more-item" @click="refreshAtAnchor">
                  刷新字表
                </button>
              </div>
            </template>
          </UPopover>
        </div>
      </header>

      <FaanjyutWorkspaceToolbar v-if="!taskColumns.length && !focusMode"
        @pin="pinPreset"
        :columns="columns"
        :model-value="preferences.matrixColumns"
        :frozen-column-ids="preferences.frozenColumnIds"
        :presets="preferences.presets"
        :current-preset-id="preferences.currentPresetId"
        :dirty="presetDirty"
        :density="preferences.density"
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
        @open-command-palette="commandOpen = true"
      >
        <button v-for="col in favoriteColumns" :key="col.id" type="button" class="fj-button shrink-0"
          :style="columnSwatchForId(col.id)" :title="'跳到' + col.label" @click="jumpToColumn(col.id)">★ {{ col.label }}</button>
      </FaanjyutWorkspaceToolbar>

    </template>

    <FaanjyutFilterPanel ref="advanced" :selected="headerId || selected?.columnId"
      :columns="columns"
      :column-filters="query.columnFilters"
      :column-filter-logic="query.columnFilterLogic"
      :theme="query.theme"
      :row-mark="query.rowMark"
      :has-comments="query.hasComments"
      :source="query.source"
      :regex="query.regex" :literal="searchScope === 'literal'"
      :sort-by="query.sortBy"
      :sort-dir="query.sortDir"
      :theme-options="themeOptions"
      :load-theme-options="loadThemeOptions"
      @apply="applyAdvancedFilter"
    />

    <FaanjyutTaskBar
      v-model="query.compare" :survey="survey" :mobile="isMobile" :columns="columns" :presets="allPresets"
      :total="orderedIds.length" :editing="!!editing" :dark="isDark" :write-enabled="writeEnabled"
      :left="columns.find(c => c.id === query.left)" :right="columns.find(c => c.id === query.right)"
      @filter="syncUrlAndRefresh" @exit="exitComparison" @ask="askSurvey"
    >
      <template #references><button @click="openPicker(false)">參考列 ({{ preferences.references.length }})</button></template>
    </FaanjyutTaskBar>
    <UModal v-model:open="comparePicker" title="選擇另一個地名">
      <template #body>
        <input v-model="compareText" autofocus class="fj-field w-full" placeholder="搜索地名、簡稱或原表列" />
        <div class="mt-2 max-h-[55vh] overflow-auto grid grid-cols-2 gap-1">
          <button v-for="col in compareChoices" :key="col.id" type="button" class="px-3 py-2 text-left"
            :style="columnSwatchForId(col.id)" @click="compareWith(col.id)">{{ col.label }}</button>
        </div>
      </template>
    </UModal>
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
        <button type="button" class="fj-link" @click="refreshAtAnchor">重新應用</button>
      </div>
      <div v-if="unmappedRow" class="fj-notice-banner" role="status">
        <span>{{ unmappedRow.cell }} 未對應至現有列，已定位至第 {{ orderedIds.indexOf(unmappedRow.id) + 1 }} 行</span>
        <button class="fj-link" @click="openMobileDetail(unmappedRow.id)">查看詞條</button>
      </div>
      <div v-if="query.q && hiddenHit && !queryFailed" class="fj-notice-banner">
        <button type="button" class="fj-link" @click="locate(hiddenHit)">查看隱藏列「{{ columns.find(c => c.id === hiddenHit?.columnId)?.label }}」</button>
      </div>
      <div v-if="referenceDraft && drafts[addressKey(referenceDraft)] && !workspace.sameCell(referenceDraft, editing)" class="fj-notice-banner">
        <button class="fj-link" @click="restoreDraft(drafts[addressKey(referenceDraft)]!)">返回原稿 <strong>{{ draftLabel(drafts[addressKey(referenceDraft)]!) }}</strong></button>
        <button class="fj-link" @click="referenceDraft = null">收起</button>
      </div>
      <div v-if="orderChanged" class="fj-notice-banner">
        <span>其他協作者已調整詞條行序或新增詞條。</span>
        <button type="button" class="fj-link" @click="refreshAtAnchor">立即重新加載</button>
      </div>

      <div v-if="previousView && !taskColumns.length" class="fj-notice-banner">
        <span v-if="temporaryColumns.length">已暫時顯示{{ columns.find(c => c.id === temporaryColumns[0])?.label }}</span>
        <span v-else>已定位詞條</span>
        <button type="button" class="fj-link" @click="returnToView">返回原來的視圖</button>
        <button type="button" class="fj-link" @click="keepView">留在此視圖</button>
      </div>

      <div v-if="storageError" class="fj-error" role="alert">
        <span>{{ storageError }}</span>
        <button type="button" @click="copyDrafts">複製全部草稿</button>
        <button type="button" @click="retryStorage">重試寫入本地</button>
      </div>
      <div v-if="preferenceError" class="fj-error" role="alert">
        <span>視圖未保存。{{ preferenceError }}</span>
        <button type="button" @click="workspace.savePreferences()">重試保存視圖</button>
      </div>
      <div v-if="error" role="alert" class="fj-error">
        <span>{{ error }}</span>
        <button type="button" @click="refreshAtAnchor">重試</button>
        <button v-if="queryFailed && columns.length" type="button" @click="restoreQuery">恢復上次條件</button>
        <button v-if="!queryFailed" type="button" aria-label="關閉提示" @click="error = ''">×</button>
      </div>

      <FaanjyutQuickNote v-if="!isMobile" ref="quickNote" :columns="columns" :session-id="sessionId" :write-enabled="canWrite && access.items.comment"
        :comment-event="commentEvent" @focus="grid?.focusGrid()" @open="showComments" @changed="syncRowCommentCount" />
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
        :blocked-reason="blockedReason" :source-cell="selected ? getCell(selected)?.sourceCell : undefined"
        :survey="fillColumn"
        :favorite="!!selectedColumn && preferences.favorites.includes(selectedColumn.id)"
        :symbols="preferences.display.symbols" @symbols="setSymbols"
        @favorite="toggleFavorite" @seek-blank="seekBlank"
        :enter-up="preferences.display.enterUp" @compare="chooseComparison"
        @survey-start="(id, bottom) => survey.start(id, undefined, bottom)"
        @copy-original="copyText(selectedValue)"
        :columns="columns"
        :visible-columns="visibleColumns"
        :comment-count="selected ? getCell(selected)?.commentCount : 0"
        :is-dark="isDark"
        @begin="beginCell"
        @input="updateValue"
        @finish="finish"
        @commit="commitCell" @edit-tab="editTab"
        @coordinate="jumpCoordinate"
        @mark-absent="applySingleCellOp('_')"
        @clear-cell="applySingleCellOp('')"
        @open-detail="openPanel('detail')"
        @open-comments="openPanel('comments')"
        @open-history="openPanel('history')"
        @meanings="openMeanings"
        @open-phonetics="openPanel('phonetics')"
        @reference="openReference" @sense="sense = $event"
      />

      <div class="fj-work-area" :class="{ 'fj-cards-mode': cardsMode }">
        <div v-if="!cardsMode" class="fj-table-area">
          <FaanjyutWorkspaceGrid
            ref="grid"
            v-model:header-id="headerId"
            :ids="orderedIds"
            :rows="rows"
            :columns="visibleColumns"
            :widths="preferences.widths"
            :frozen-column-ids="taskColumns.length ? workspace.taskFrozen.value : preferences.frozenColumnIds"
            :selected="selected"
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
            :display="preferences.display"
            :density="preferences.density"
            :is-dark="isDark"
            :is-search-hit="found ? (row, col) => !!found?.[row.id]?.includes(col.id) : isCellSearchHit" :sense="sense"
            :match-columns="found ?? matchColumns"
            :searching="!!query.q && !found"
            @locate="locate"
            @viewport="loadViewport"
            @select="select"
            @begin="beginCell"
            @input="updateValue"
            @finish="finish"
            @navigate="navigateCell"
            @commit="commitCell" @edit-tab="editTab"
            @undo="undo"
            @redo="redo"
            @copy="copyCell"
            @paste-matrix="pasteMatrix"
            @set-cell="applySingleCellOp" @seek-blank="seekBlank"
            @resize="(id, width) => { if (!taskColumns.length) resizeColumn(id, width) }"
            @reorder-columns="!taskColumns.length && reorderColumns($event)"
            @toggle-freeze="!taskColumns.length && toggleFreeze($event)"
            @settings="showColumnSettings"
            @column-menu="openColumnMenu"
            @cell-menu="openCellMenu"
            @row-menu="openRowMenu"
            @note="openQuickNote" @leave-note="quickNote?.leave()" @close-note="quickNote?.close()"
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
                  ? '加載中…'
                  : `第 ${orderedIds.length ? (grid?.visibleRange.start ?? 0) + 1 : 0}–${Math.min(orderedIds.length, grid?.visibleRange.end ?? 0)} 行 / 共 ${orderedIds.length.toLocaleString()} 行`
              }}
            </span>
            <button v-if="bookmark && !taskColumns.length" class="fj-link" @click="resumeBookmark">回到上次位置</button>
            <button v-if="beforeJump && !previousView && !taskColumns.length" class="fj-link" @click="backToPosition">跳轉前位置</button>
            <span v-if="grid?.suspended" class="text-warning">空間不足，暫停凍結</span>
            <button v-if="selectedRow?.sourceKey" class="fj-link" title="複製詞條鍵" @click="copyText(selectedRow.sourceKey)">
              詞條鍵 {{ selectedRow.sourceKey }}
            </button>
            <span v-if="selectedRowIndex">結果行 #{{ selectedRowIndex }}</span>
            <button v-if="lastBatch" class="fj-link truncate max-w-[35%]" :disabled="batchBusy" @click="showLastBatch">{{ lastBatch.title }}</button>
            <span class="ml-auto fj-status-hints">
              <button v-if="canUndo" type="button" class="fj-link" @click="undo">撤銷</button>
              <button v-if="canRedo" type="button" class="fj-link" @click="redo">重做</button>
              <UPopover>
                <button class="fj-link" type="button">圖例</button>
                <template #content>
                  <div class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 p-3 text-xs">
                    <strong>空格</strong><span>未填</span><strong>灰條</strong><span>加載中</span>
                    <strong>_</strong><span>無此詞</span><strong>藍框</strong><span>當前選中的單元格</span>
                    <strong>黃框</strong><span>搜索命中，↗ 表示隱藏列命中</span>
                    <strong>右上角</strong><span>黃色為批註，灰色為已歸檔批註</span>
                    <kbd>Enter / Shift+Enter</kbd><span>保存後移動，Shift 反向</span>
                    <kbd>Ctrl+Enter</kbd><span>原格保存，補錄時前往下一未填格</span>
                    <kbd>Alt+↑ / Alt+↓</kbd><span>跳到本列上一個或下一個未填格</span>
                    <kbd>Backspace / Delete</kbd><span>清空並恢復未填</span>
                    <kbd>Alt+Enter</kbd><span>格內換行</span>
                    <kbd>Ctrl+H</kbd><span>在當前結果中查找和替換</span>
                    <kbd>Ctrl+Alt+M</kbd><span>寫備註</span>
                    <kbd>Alt+Shift+F10</kbd><span>行選單</span>
                  </div>
                </template>
              </UPopover>
              <span class="fj-count">Ctrl+K 定位</span>
            </span>
          </footer>
        </div>

        <FaanjyutWorkspacePanels
          ref="panels" :access="access.items"
          :heading="panelPin?.tab === 'phonetics' ? panelPin.columnId : headerId"
          @meanings="openMeanings"
          @settings="showColumnSettings"
          v-model:open="panelOpen"
          v-model:tab="panelTab"
          :write-enabled="canWrite"
          :target="pinnedComment?.address ?? selected"
          :target-lexeme-label="panelTab === 'phonetics' ? '' : pinnedComment?.label ?? panelLabel"
          :pinned="panelPin?.tab === panelTab"
          @pin="togglePin" @copy="copyText" @ask-link="openPanel('comments')"
          :columns="columns"
          :session-id="sessionId"
          :comment-event="commentEvent"
          :is-dark="isDark"
          @navigate="locate"
          @changed="syncRowCommentCount" @posted="survey.asked"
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
      :presets="taskColumns.length ? [] : allPresets"
      :total-rows="orderedIds.length"
      :is-dark="isDark"
      :actions="columnActions(selectedColumn)"
      @jump-column="jumpToColumn" @coordinate="jumpCoordinate"
      @jump-row="jumpToRowNumber"
      @load-preset="(id) => loadPreset(id)"
    />

    <FaanjyutColumnSettingsModal
      v-model:open="columnSettingsOpen"
      :column="settingsColumn"
      :density="preferences.density"
      :write-enabled="canWrite"
      :is-admin="access.items.columns" :notation="access.items.notation"
      :width="settingsColumn ? preferences.widths[settingsColumn.id] : undefined"
      @resize="resizeColumn"
      @saved="workspace.syncColumns"
    />
    <UModal :open="!!meaning" title="釋義與語法" :description="meaning?.row.sourceKey"
      :dismissible="!batchBusy" :ui="{ content: 'sm:max-w-3xl', footer: 'justify-end' }"
      @update:open="open => { if (!open) meaning = null }">
      <template #body>
        <FaanjyutMeaningFields v-if="meaning" v-model:definition="meaning.definition" v-model:grammar="meaning.grammar"
          :definition-readonly="!canWrite || !definitionColumn?.canEdit"
          :grammar-readonly="!canWrite || !grammarColumn?.canEdit" :show-grammar="!!grammarColumn" />
      </template>
      <template #footer>
        <UButton color="neutral" variant="ghost" :disabled="batchBusy" @click="() => { meaning = null }">關閉</UButton>
        <UButton v-if="canWrite && (definitionColumn?.canEdit || grammarColumn?.canEdit)"
          :disabled="!meaningChanges.length" :loading="batchBusy" @click="saveMeanings">保存</UButton>
      </template>
    </UModal>
    <FaanjyutRowOperationsModal
      v-model:open="rowOperationOpen"
      :action="rowAction"
      :lexeme-id="rowTarget"
      :original-order="query.sortBy === 'matrixOrder' && query.sortDir === 'asc'"
      :columns="columns"
      @committed="rowsChanged"
      @history="showHistory"
    />
    <FaanjyutPermissionModal v-if="permissionsOpen && isAdmin" v-model:open="permissionsOpen" :columns="columns" :write-enabled="writeEnabled" @saved="permissionsChanged" />
    <FaanjyutReplaceModal v-if="replaceOpen" v-model:open="replaceOpen" :initial="replaceTerm" :column-id="replaceColumn" :workspace="workspace" @replaced="resetFind" />
    <FaanjyutCreateLexemeModal
      v-model:open="createOpen"
      :columns="creationColumns" :access="access.items"
      :show-grammar="!!grammarColumn && access.items.definition"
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
      {{ copying ? '正在複製…' : batchProgress }}
      <button v-if="batchProgress" class="fj-link" @click="stopBatch">完成這批後停止</button>
    </div>
    <UModal :open="!!pasteChoice" title="如何粘貼多行文本？" @update:open="v => { if (!v) pasteChoice = null }">
      <template #body><pre class="whitespace-pre-wrap max-h-64 overflow-auto">{{ pasteChoice?.text }}</pre></template>
      <template #footer>
        <button class="fj-button" @click="pasteChoice = null">取消</button>
        <button class="fj-button" @click="choosePaste(true)">粘貼到一格</button>
        <button class="fj-button fj-primary" @click="choosePaste(false)">分成 {{ pasteChoice?.matrix.length }} 行</button>
      </template>
    </UModal>
    <FaanjyutKeyPaste v-if="keyColumn" :column="keyColumn" :workspace="workspace"
      @close="keyColumn = null" @copy="copyText" @switch="openKeyPaste" @locate="locate" />
    <FaanjyutBatchDialog v-if="batchPrompt" :workspace="workspace" @copy="copyText" @locate="jumpBatch" />
    <FaanjyutUnfinishedPanel v-if="draftsOpen" v-model:open="draftsOpen" :workspace="workspace"
      :unsent="unsent" :swatch="columnSwatchForId" @copy="copyText" @copy-all="copyDrafts"
      @restore="restoreDraft" @reconnect="refreshAtAnchor" />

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
              保留現有引用並保存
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
  CellDraft, WorkspacePreferences, WorkspaceRow,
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
import { useCommentDrafts } from '~/composables/useFaanjyutDrafts'
import { useFaanjyutSurvey } from '~/composables/useFaanjyutSurvey'
import { useFaanjyutClipboard } from '~/composables/useFaanjyutClipboard'
import { filterLabel, type FilterCondition } from '~shared/faanjyut-filter'
import { isLanguageColumn, isThemeColumn, readGridRows } from '~/utils/faanjyutGrid'
import { defaultMatrix, resolveFaanjyutColumnMeta } from '~shared/faanjyut-columns'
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
  access, writeEnabled, canWrite, filterColumns, lastQuery, hits, staleRows, queryFailed, preferenceError, retryStorage,
  selected,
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
  fillColumn, taskColumns, matrixColumns, hiddenColumns, temporaryColumns, matchColumns, coverageTotal, resultsStale, reconnect, parkDraft,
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
  finish,
  awaitPendingSaves,
  updateValue,
  batchEdit, batchPrompt, lastBatch, showLastBatch, batchBusy, batchProgress, answerBatch, stopBatch, storageError,
  navigateCell,
  undo,
  redo,
  confirmWarnings,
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
const panels = ref<{ reload: () => Promise<void>; showComment: (id: string) => void }>()
const formulaBar = ref<{ openJump: () => void }>()

const filtersOpen = ref(false)
const advanced = ref<{ addColumn: (id: string) => void; toggle: () => void }>()
const draggingColumn = ref(false)
function dropFilter(event: DragEvent) {
  draggingColumn.value = false
  const id = event.dataTransfer?.getData('application/x-faanjyut-column')
  if (id && columns.value.some(c => c.id === id)) advanced.value?.addColumn(id)
}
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
watch(isMobile, () => {
  finding.value = false
  found.value = null
})
const focusMode = useState('faanjyut-focus', () => false)
const pickerOpen = ref(false)
const pickWidths = ref(false)
function openPicker(widths: boolean) {
  pickWidths.value = widths
  pickerOpen.value = true
}
function updateDisplay(display: WorkspacePreferences['display']) {
  preferences.value.display = display
  queuePreferences()
}
function setSymbols(symbols: boolean) {
  updateDisplay({ ...preferences.value.display, symbols })
}
const favoriteColumns = computed(() => preferences.value.favorites.flatMap(id => {
  const col = columns.value.find(c => c.id === id)
  return col && isLanguageColumn(col) ? [col] : []
}))
function toggleFavorite(id: string) {
  const favorites = preferences.value.favorites
  preferences.value.favorites = favorites.includes(id) ? favorites.filter(col => col !== id) : [...favorites, id]
  queuePreferences()
}
async function setReferences(ids: string[]) {
  preferences.value.references = ids
  queuePreferences()
  await loadWindow(Math.max(0, orderedIds.value.indexOf(selected.value?.lexemeId ?? currentAnchor() ?? '')), true)
}
function pinPreset(id: string) {
  const preset = preferences.value.presets.find(p => p.id === id)
  if (preset) preset.pinned = !preset.pinned
  queuePreferences()
}
const createOpen = ref(false)
const draftsOpen = ref(false)
const commandOpen = ref(false)
const headerId = ref('')
watch(selected, cell => {
  if (cell) headerId.value = ''
})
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
const conflictBase = ref({ version: 0, value: '' })
const merging = ref(false)
const { keyColumn, openKeyPaste, copyColumn, copying, copyText, copyCell, pasteChoice, choosePaste, pasteMatrix } = useFaanjyutClipboard(workspace, beginCell)
const commentDrafts = useCommentDrafts()
const unsent = computed(() => Array.from(commentDrafts, ([key, item]) => ({ key, ...item }))
  .filter(item => item.userId === user.value?.id))
const unfinishedCount = computed(() => draftList.value.length + unsent.value.length +
  Object.keys(pending.value).filter(key => !drafts.value[key]).length)
function openStatus() {
  if (unfinishedCount.value) draftsOpen.value = true
  else void refreshAtAnchor()
}

const ctxOpen = ref(false)
const ctxTitle = ref('')
const ctxPos = ref({ x: 0, y: 0 })
const ctxItems = ref<ContextMenuItem[]>([])

const isAdmin = computed(() => user.value?.role === 'admin')
const canCreateLexeme = computed(() => access.value.items.create && writeEnabled.value)
const permissionsOpen = ref(false)
async function permissionsChanged() {
  await workspace.syncColumns()
  await loadWindow(Math.max(0, selectedRowIndex.value - 1), true)
}
const onlinePeople = computed(() => [
  ...new Map(people.value.map((person) => [person.userId, person])).values(),
].sort((a, b) => (a.name || a.displayName || '').localeCompare(b.name || b.displayName || '', 'zh-CN')
  || a.userId.localeCompare(b.userId)))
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
const sense = shallowRef<{ row: string; symbol: string; columns: string[] } | null>(null)
const selectedColumn = computed(() =>
  columns.value.find((col) => col.id === selected.value?.columnId),
)
const blockedReason = computed(() => {
  if (!selected.value || editing.value) return ''
  if (!writeEnabled.value) return '字表暫停寫入'
  if (queryFailed.value) return '請先更新結果'
  if (!canWrite.value || batchBusy.value || !rows.value.some(row => row.id === selected.value?.lexemeId)) return '等待數據加載'
  if (!selectedColumn.value?.canEdit) return '此列只讀'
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
  const status = [connected.value ? '已連接' : '重連中']
  if (!writeEnabled.value) status.push('只讀')
  if (saving) status.push(acquiring.value && pending.value[acquiring.value] && !storageError.value
    ? '已保存在本地，正在申請編輯權限' : '保存中 ' + saving)
  if (workspace.savedAt.value && !saving && !local && !editing.value) status.push('已保存')
  if (local) status.push('本地草稿 ' + local)
  if (storageError.value) status.push('本地寫入失敗')
  if (unsent.value.length) status.push('未發批註 ' + unsent.value.length)
  const label = status.join('，')
  return { status, tone: storageError.value || local || !connected.value ? 'warn' : saving ? 'busy' : 'ok', label, title: storageError.value || label }
})

const hitPosition = computed(() => hits.value.findIndex(cell => workspace.sameCell(cell, selected.value)) + 1)

const activeFilterChips = computed(() => {
  const chips: Array<{ key: string; label: string; remove: () => void }> = []
  if (query.q) {
    chips.push({
      key: 'q',
      label: `${query.scope === 'literal' ? '嚴格原文' : query.regex ? '正則' : '搜索'}: ${query.q}`,
      remove: () => {
        searchText.value = ''
        query.q = ''
        query.regex = false
        void applySearch()
      },
    })
  }
  if (query.cellFilter) {
    const stateMap = { null: '未填', normal: '有值', absent: '無此詞' }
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
    const label = filterLabel(r, id => columns.value.find(c => c.id === id)?.label || id)
    chips.push({
      key: 'column-' + i,
      label: (i ? query.columnFilterLogic === 'and' ? '且 ' : '或 ' : '') + label,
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
      label: '含未歸檔批註',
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
      matrixOrder: '原表順序',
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

const previousView = shallowRef<Position & {
  resumeEdit?: CellAddress
  layout: Pick<WorkspacePreferences, 'matrixColumns' | 'frozenColumnIds' | 'density' | 'currentPresetId'>
} | null>(null)

const survey = useFaanjyutSurvey(workspace, () => user.value?.id, {
  remember: rememberView, restore: returnToView, locate, syncSearch,
  focus: () => grid.value?.focusGrid(),
  discuss: async (id) => {
    openPanel('comments')
    await nextTick()
    panels.value?.showComment(id)
  },
})
const comparePicker = ref(false)
const compareSource = ref('')
const compareText = ref('')
const compareChoices = computed(() => columns.value.filter(c =>
  isLanguageColumn(c) && c.id !== compareSource.value &&
  [c.label, c.fullName, c.sourceColumnLetter].some(text => text?.toLowerCase().includes(compareText.value.trim().toLowerCase()))))

function columnActions(col?: WorkspaceColumn) {
  if (!col || !isLanguageColumn(col) || fillColumn.value) return []
  const actions = [
    { key: 'favorite', label: preferences.value.favorites.includes(col.id) ? '取消收藏此列' : '收藏此列', action: () => toggleFavorite(col.id) },
    { key: 'compare', label: '與另一地比較', action: () => chooseComparison(col.id) },
  ]
  if (col.canEdit && writeEnabled.value) {
    actions.push({ key: 'paste-key', label: '按詞條鍵粘貼到此列', action: () => openKeyPaste(col.id) })
    actions.unshift({ key: 'bottom', label: '從表底往上填', action: () => { void survey.start(col.id, undefined, true) } })
    actions.unshift({ key: 'survey', label: '補錄此列', action: () => { void survey.start(col.id) } })
  }
  return actions
}

function chooseComparison(id: string) {
  compareSource.value = id
  compareText.value = ''
  comparePicker.value = true
}

async function compareWith(id: string) {
  comparePicker.value = false
  rememberView()
  await parkDraft()
  temporaryColumns.value = []
  Object.assign(query, { left: compareSource.value, right: id, compare: 'all' })
  await syncUrlAndRefresh()
}

async function exitComparison() {
  if (previousView.value) await returnToView()
  else {
    Object.assign(query, { left: '', right: '', compare: 'all' })
    await syncUrlAndRefresh()
  }
}

async function askSurvey() {
  await parkDraft()
  if (selected.value) await showComments(selected.value)
}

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
  const pos = orderedIds.value.indexOf(person.selected.lexemeId)
  const label = row?.compositePronunciation?.raw || row?.sourceKey || ''
  return [col, pos < 0 ? '篩選以外' : '第 ' + (pos + 1) + ' 行', label, person.editing ? '編輯中' : ''].filter(Boolean).join(' ')
}

async function followPeer(person: WorkspacePresence) {
  if (person.selected) await jump(person.selected)
}

function resetLocalState() {
  survey.stop()
  filtersOpen.value = false
  replaceOpen.value = false
  permissionsOpen.value = false
  findBar.value?.clear()
  finding.value = false
  found.value = null
  survey.recent.value = []
  panelPin.value = undefined
  comparePicker.value = false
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
  headerId.value = ''
  meaning.value = null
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
  if (retryQuery && !fillColumn.value) await router.replace({ query: queryParams(query) })
  await scrollToAnchor(anchor)
  if (fillColumn.value && !survey.current.value) await survey.seek(1, Math.max(0, orderedIds.value.indexOf(anchor ?? '')))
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
  if (fillColumn.value) survey.stop()
  if (query.scope === 'literal') query.regex = false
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
  await jump(hit)
}

async function jumpCoordinate(input: string) {
  let text = input.trim()
  if (/^https?:\/\//i.test(text)) {
    const gid = text.match(/[?#&]gid=(\d+)/)?.[1]
    const range = text.match(/[?#&]range=([a-z]+\d+)/i)?.[1]
    if (!range || (gid && gid !== '344769099') || !text.includes('/d/1OfMO2517Bcz-Yz4PbHL9p7KBuU4nuZD0gCrrsObvJZY/')) {
      toast.add({ title: '請使用主表的單元格鏈接', color: 'warning' })
      return
    }
    text = range
    toast.add({ title: '按導入時座標定位，原表的行列可能已移動' })
  }
  if (/^[:#]\d+$/.test(text)) return jumpToRowNumber(Number(text.slice(1)))
  const coordinate = /^([a-z]+)?(\d+)$/i.exec(text)
  const key = /^(>|JC-)/i.test(text)
  const name = coordinate?.[1] || text
  const col = columns.value.find(c => c.sourceColumnLetter === name.toUpperCase())
    ?? columns.value.find(c => [c.label, c.shortLabel, c.fullName, c.rawLabel, ...resolveFaanjyutColumnMeta(c).aliases].includes(name))
  if (!key && !coordinate && col) return jumpToColumn(col.id)
  if (!key && (!coordinate || (coordinate[1] && !col))) {
    toast.add({ title: '請輸入導入時原表座標、列名、詞條鍵或 #結果行', color: 'warning' })
    return
  }
  const columnId = col?.id || selected.value?.columnId || visibleColumns.value[0]?.id
  if (!columnId) return
  try {
    const { data } = await $fetch<{ data: { lexemeId: string } }>('/api/faanjyut/locate-cell', { query: { cell: text.toUpperCase() } })
    await jump({ lexemeId: data.lexemeId, columnId })
    grid.value?.focusGrid()
  } catch (cause) {
    toast.add({ title: extractFaanJyutError(cause, '找不到指定詞條'), color: 'warning' })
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
  const columnId = selected.value?.columnId || visibleColumns.value[0]?.id
  if (!columnId) return
  await jump({ lexemeId: orderedIds.value[target - 1]!, columnId })
  if (!error.value) grid.value?.focusGrid()
}

const seekingBlank = ref(false)
async function seekBlank(direction: -1 | 1) {
  if (seekingBlank.value || fillColumn.value || !isLanguageColumn(selectedColumn.value)) return
  seekingBlank.value = true
  try {
    if (editing.value && !await finish()) return
    const target = await workspace.findBlank(direction)
    if (target) await jump(target)
    grid.value?.focusGrid()
  } catch (cause) {
    toast.add({ title: extractFaanJyutError(cause, '未能查找未填格'), color: 'warning' })
  } finally {
    seekingBlank.value = false
  }
}

async function jumpToColumn(columnId: string) {
  const lexemeId = selected.value?.lexemeId && orderedIds.value.includes(selected.value.lexemeId)
    ? selected.value.lexemeId : rows.value[0]?.id
  if (lexemeId) await jump({ lexemeId, columnId })
  grid.value?.focusGrid()
}

function rememberView() {
  const { matrixColumns, frozenColumnIds, currentPresetId, density } = preferences.value
  previousView.value ??= {
    ...position(),
    resumeEdit: editing.value ? { lexemeId: editing.value.lexemeId, columnId: editing.value.columnId } : undefined,
    layout: { matrixColumns: [...matrixColumns], frozenColumnIds: [...frozenColumnIds], currentPresetId, density },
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
  if (missing && fillColumn.value) survey.stop()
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
  await restorePosition(view, true)
  if (error.value) return
  previousView.value = null
  if (view.resumeEdit && drafts.value[addressKey(view.resumeEdit)] && workspace.sameCell(view.resumeEdit, selected.value)) {
    await begin(view.resumeEdit, undefined, { restore: true })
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
    toast.add({ title: '數據更新後即可編輯', color: 'warning' })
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

async function applySingleCellOp(value: string, address = selected.value) {
  if (!address || !canWrite.value || batchBusy.value || pending.value[addressKey(address)]) return
  const column = columns.value.find(c => c.id === address.columnId)
  if (isThemeColumn(column) || value === '_' && !isLanguageColumn(column)) return
  if (workspace.sameCell(editing.value, address)) {
    updateValue(value)
    await finish()
    return
  }
  if (drafts.value[addressKey(address)]) {
    toast.add({ title: '此格有本地草稿，請先處理草稿', color: 'warning' })
    return
  }
  if (!rows.value.some(r => r.id === address.lexemeId) || cellValue(getCell(address)) === value) return
  await begin(address, value, { commit: true })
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

function commitCell(event: KeyboardEvent) {
  if (survey.current.value && !event.shiftKey) {
    survey.advance()
    return
  }
  void finish()
  if (!event.ctrlKey && !event.metaKey) {
    const up = survey.active.value?.up ?? preferences.value.display.enterUp
    void navigateCell(0, !!up !== event.shiftKey ? -1 : 1)
  }
  void nextTick(() => grid.value?.focusGrid())
}

function editTab(event: KeyboardEvent) {
  const delta = event.shiftKey ? -1 : 1
  const index = visibleColumns.value.findIndex(c => c.id === selected.value?.columnId)
  void finish()
  if (!visibleColumns.value[index + delta]) return
  event.preventDefault()
  void navigateCell(delta, 0)
  void nextTick(() => grid.value?.focusGrid())
}

let panelTrigger: HTMLElement | null = null
watch(panelOpen, async open => {
  if (open) return
  panelPin.value = undefined
  await nextTick()
  if (!pageActive || editing.value || document.querySelector('[role="dialog"]')) return
  if (panelTrigger?.isConnected && panelTrigger !== document.body) panelTrigger.focus({ preventScroll: true })
  else if (cardsMode.value && selected.value) mobile.value?.reveal(selected.value.lexemeId)
  else grid.value?.focusGrid()
})

const panelPin = shallowRef<
  | { tab: 'comments'; address: CellAddress; label: string }
  | { tab: 'phonetics'; columnId: string }
>()
const pinnedComment = computed(() =>
  panelTab.value === 'comments' && panelPin.value?.tab === 'comments' ? panelPin.value : undefined,
)
const panelLabel = computed(() => [selectedRow.value?.representativeChar?.display, selectedRow.value?.sourceKey].filter(Boolean).join(' '))
function togglePin() {
  if (panelPin.value?.tab === panelTab.value) panelPin.value = undefined
  else if (panelTab.value === 'phonetics') {
    const columnId = headerId.value || selected.value?.columnId
    if (columnId) panelPin.value = { tab: 'phonetics', columnId }
  } else if (selected.value) {
    panelPin.value = { tab: 'comments', address: { ...selected.value }, label: panelLabel.value }
  }
}

function openPanel(tab: typeof panelTab.value) {
  const pin = panelPin.value
  if (pin?.tab === tab) {
    const same = pin.tab === 'comments'
      ? workspace.sameCell(pin.address, selected.value)
      : pin.columnId === (headerId.value || selected.value?.columnId)
    if (!same) panelPin.value = undefined
  }
  if (!panelOpen.value) panelTrigger = document.activeElement as HTMLElement | null
  panelTab.value = tab
  panelOpen.value = true
  if (typeof window !== 'undefined' && window.innerWidth < 1360) {
    useState<boolean>('agent-sidebar-open', () => false).value = false
  }
}

const quickNote = ref<{ open: (cell: CellAddress, label?: string, preview?: boolean) => void; leave: () => void; close: () => void }>()
function openQuickNote(address: CellAddress, preview = false) {
  if (isMobile.value) {
    if (!preview) void showComments(address)
    return
  }
  const row = rows.value.find(r => r.id === address.lexemeId)
  if (!preview) void select(address)
  quickNote.value?.open(address, row?.compositePronunciation?.display || row?.sourceKey, preview)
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
  settingsColumn.value = column
  columnSettingsOpen.value = true
}

const definitionColumn = computed(() => columns.value.find(c => c.sourceColumnLetter === 'CZ'))
const grammarColumn = computed(() => columns.value.find(c => c.sourceColumnLetter === 'DD'))
const meaning = ref<{ row: WorkspaceRow; definition: string; grammar: string } | null>(null)

async function openMeanings(id: string) {
  const definition = definitionColumn.value
  const grammar = grammarColumn.value
  if (!definition || !await finish()) return
  await awaitPendingSaves()
  try {
    const result = await readGridRows([id], grammar ? [definition.id, grammar.id] : [definition.id], [])
    const row = result.get(id)!
    meaning.value = {
      row, definition: cellValue(row.cells[definition.id]),
      grammar: grammar ? cellValue(row.cells[grammar.id]) : '',
    }
  } catch (cause) {
    toast.add({ title: extractFaanJyutError(cause), color: 'error' })
  }
}

const meaningChanges = computed(() => {
  if (!meaning.value) return []
  const { row, definition, grammar } = meaning.value
  return ([ [definitionColumn.value, definition], [grammarColumn.value, grammar] ] as const).flatMap(([column, value]) => {
    if (!column?.canEdit) return []
    const cell = row.cells[column.id]
    return value === cellValue(cell) ? [] : [{ lexemeId: row.id, columnId: column.id, value, baseVersion: cell?.version ?? 0 }]
  })
})

async function saveMeanings() {
  if (!meaning.value) return
  const { row } = meaning.value
  const saved = await batchEdit(meaningChanges.value, [], undefined, {
    rows: new Map([[row.id, row]]), same: 0, omitted: [],
  })
  if (saved) {
    if (!lastBatch.value?.skipped) meaning.value = null
    if (panelOpen.value && panelTab.value === 'detail') await panels.value?.reload()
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
  const canEditSingle = canWrite.value && !!col?.canEdit

  ctxPos.value = { x: event.clientX, y: event.clientY }
  ctxItems.value = [
    {
      key: 'edit',
      label: '編輯此格',
      shortcut: 'Enter',
      disabled: !canEditSingle,
      action: () => void beginCell(address),
    },
    {
      key: 'absent',
      label: '標為無此詞 (_)',
      shortcut: 'Ctrl+Shift+X',
      disabled: !canEditSingle || !isLanguageColumn(col),
      action: () => void applySingleCellOp('_', address),
    },
    {
      key: 'clear',
      label: '清空此格',
      shortcut: 'Del',
      disabled: !canEditSingle || isThemeColumn(col),
      action: () => void applySingleCellOp('', address),
    },
    ...(['CZ', 'DD'].includes(col?.sourceColumnLetter ?? '') ? [{
      key: 'meanings', label: '釋義與語法', action: () => void openMeanings(address.lexemeId),
    }] : []),
    ...columnActions(col),
    { key: 'd1', divider: true },
    {
      key: 'copy',
      label: '複製原文',
      shortcut: 'Ctrl+C',
      action: () => void copyCell(address),
    },
    {
      key: 'display', label: '複製顯示文本', action: () => void copyCell(address, 'display'),
    },
    {
      key: 'keyed', label: '連同詞條鍵複製',
      action: () => void copyCell(address, 'keyed'),
    },
    {
      key: 'link',
      label: '複製單元格鏈接',
      action: () => shareAddress(address),
    },
    { key: 'd2', divider: true },
    {
      key: 'quick-note', label: '寫備註 Ctrl+Alt+M', disabled: !canWrite || !access.value.items.comment,
      action: () => openQuickNote(address),
    },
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
      key: 'detail',
      label: '詞條詳情',
      action: () => void select(address).then(() => openPanel('detail')),
    },
  ]
  ctxOpen.value = true
}

function filterColumn(columnId: string, state: FilterCondition['state'], only = false) {
  const rules = only ? [] : query.columnFilters.filter(rule =>
    'rules' in rule || rule.ids.length !== 1 || rule.ids[0] !== columnId || ['contains', 'regex'].includes(rule.state))
  query.columnFilters = [...rules, { ids: [columnId], state }]
  if (only) query.cellFilter = ''
  void syncUrlAndRefresh()
}

function openColumnMenu(column: WorkspaceColumn, event: MouseEvent) {
  ctxTitle.value = column.label
  const isFrozen = preferences.value.frozenColumnIds.includes(column.id)
  ctxPos.value = { x: event.clientX, y: event.clientY }
  ctxItems.value = [
    ...columnActions(column),
    { key: 'copy-keys', label: '連同詞條鍵複製本列', action: () => void copyColumn(column.id) },
    {
      key: 'freeze',
      disabled: !!taskColumns.value.length,
      label: isFrozen ? '取消凍結此列' : '凍結此列',
      action: () => toggleFreeze(column.id),
    },
    {
      key: 'hide',
      label: '暫時隱藏此列',
      disabled: !!taskColumns.value.length || matrixColumns.value.length <= 1,
      action: () => hideColumn(column.id),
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
    ...(column.canEdit && !isThemeColumn(column) && canWrite.value ? [{
      key: 'replace', label: '在此列中替換', action: () => void openReplace(undefined, column.id),
    }] : []),
    { key: 'filter-text', label: '在此列中搜索', action: () => advanced.value?.addColumn(column.id) },
    { key: 'only-normal', label: '只按此列有值', action: () => filterColumn(column.id, 'normal', true) },
    { key: 'only-null', label: '只按此列未填', action: () => filterColumn(column.id, 'null', true) },
    { key: 'd2', divider: true },
    ...(isLanguageColumn(column) || column.sourceMeta?.note ? [{
      key: 'phonetics', label: isLanguageColumn(column) ? '音系與記音規則' : '列說明',
      action: () => openPanel('phonetics'),
    }] : []),
    { key: 'settings', label: '列設置', action: () => showColumnSettings(column) },
  ]
  ctxOpen.value = true
}

function openRowMenu(id: string, event: MouseEvent) {
  const row = rows.value.find((r) => r.id === id)
  ctxTitle.value = [row?.representativeChar?.display, row?.sourceKey || id].filter(Boolean).join(' ')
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
    ...(['move', 'merge', 'split', 'delete'] as const).filter(action => writeEnabled.value &&
      (access.value.items[action] || (action === 'delete' && row?.canWithdraw && access.value.items.withdraw))
    ).map(action => ({
      key: action, danger: action === 'delete',
      label: { move: '移動詞條位置', merge: '合併到其他詞條', split: '按義項拆分',
        delete: access.value.items.delete ? '移到回收站' : '撤回我新增的詞條' }[action],
      action: () => openRowOperation(action, id),
    })),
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

function resizeColumn(id: string, width: number | null) {
  if (width === null) delete preferences.value.widths[id]
  else preferences.value.widths[id] = Math.round(width)
  queuePreferences()
}

function reorderColumns(nextVisibleIds: string[]) {
  const visible = nextVisibleIds.filter(id => !temporaryColumns.value.includes(id))
  let index = 0
  nextVisibleIds = preferences.value.matrixColumns.map(id => hiddenColumns.value.includes(id) ? id : visible[index++]!)
  const frozenSet = new Set(preferences.value.frozenColumnIds)
  const nextFrozen = nextVisibleIds.filter((id) => frozenSet.has(id))
  void changeColumns(nextVisibleIds, nextFrozen)
}

const collapsible = computed(() => visibleColumns.value.filter(c =>
  preferences.value.frozenColumnIds.includes(c.id) && c.sourceColumnLetter !== 'A'))
function collapseFrozen() {
  if (collapsible.value.length < matrixColumns.value.length) {
    for (const c of collapsible.value) hideColumn(c.id)
  }
}

function hideColumn(id: string) {
  if (temporaryColumns.value.includes(id)) return toggleColumnVisible(id)
  hiddenColumns.value.push(id)
  if (selected.value?.columnId === id) void select(null)
}
function restoreHidden() {
  hiddenColumns.value = []
  void loadWindow(Math.max(0, orderedIds.value.indexOf(currentAnchor() ?? '')), true)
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
  const width = frozenSpace(columns.value, preferences.value.widths, frozen, preferences.value.density)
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
  if (presetDirty.value && !window.confirm('放棄當前視圖未保存的編排？')) return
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

async function resetColumns() {
  const { matrixColumns: defaultIds, frozenColumnIds: defaultFrozen } = defaultMatrix(columns.value)
  if (presetDirty.value && !window.confirm('放棄當前視圖未保存的編排？')) return
  preferences.value.currentPresetId = null
  await changeColumns(defaultIds, freezeError(defaultIds, defaultFrozen) ? [] : defaultFrozen)
}

function shareAddress(address?: CellAddress) {
  const url = new URL('/faanjyut', location.origin)
  url.search = new URLSearchParams(queryParams(query)).toString()
  if (query.cellFilter) url.searchParams.set('columns', filterColumns.value.join(','))
  if (address) {
    url.searchParams.set('lexeme', address.lexemeId)
    url.searchParams.set('column', address.columnId)
  }
  void copyText(url.href)
}

function copyDrafts() {
  void copyText(draftList.value.map(d => [draftLabel(d), d.value].join('\t')).join('\n'))
}

function draftLabel(draft: CellDraft) {
  const row = rows.value.find(r => r.id === draft.lexemeId)
  const col = columns.value.find(c => c.id === draft.columnId)
  return [draft.representativeChar || row?.representativeChar?.display, draft.sourceKey || row?.sourceKey || draft.lexemeId, col?.label].filter(Boolean).join(' ')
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
  if (workspace.sameCell(selected.value, draft)) await begin(draft, undefined, { restore: true })
}

async function saveMergedConflict(value: string) {
  const draft = conflicts.value
  if (!draft || merging.value) return
  merging.value = true
  try {
    await locate(draft)
    if (!workspace.sameCell(selected.value, draft)) return
    await begin(draft, value, { expected: conflictBase.value })
    if (workspace.sameCell(editing.value, draft) && await finish()) conflicts.value = null
  } finally {
    merging.value = false
  }
}

async function restoreHistory(payload: {
  target: CellAddress
  value: string
  expectedVersion: number
}) {
  await locate(payload.target)
  if (!workspace.sameCell(selected.value, payload.target)) return
  const column = columns.value.find(
    (item) => item.id === payload.target.columnId,
  )
  if (['DI', 'DJ', 'DK'].includes(column?.sourceColumnLetter || '')) {
    if (!column?.canEdit || !writeEnabled.value) return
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
  await begin(payload.target, payload.value, {
    expected: { version: payload.expectedVersion, value: cellValue(current) },
  })
  if (workspace.sameCell(editing.value, payload.target) && await finish()) await panels.value?.reload()
}

function warningText(value: unknown) {
  return typeof value === 'string'
    ? value
    : (value as { message?: string }).message || JSON.stringify(value)
}

const finding = ref(false)
const replaceOpen = ref(false)
const replaceTerm = ref('')
const replaceColumn = ref<string>()
async function openReplace(term = findBar.value?.term ?? '', columnId = selected.value?.columnId) {
  if (!canWrite.value || batchBusy.value || !await finish()) return
  replaceColumn.value = columnId
  replaceTerm.value = term
  replaceOpen.value = true
}
const findBar = ref<{ term: string; focus: () => void; clear: () => void }>()
const found = shallowRef<Record<string, string[]> | null>(null)
function startFind() {
  if (!finding.value) beforeJump.value = undefined
  finding.value = true
}
function focusSearchInput() {
  findBar.value?.focus()
}
function resetFind() {
  findBar.value?.clear()
  finding.value = false
  found.value = null
}
function closeFind() {
  resetFind()
  grid.value?.focusGrid()
}
function position() {
  return { anchor: currentAnchor(), selection: selected.value, params: queryParams(query),
    left: grid.value?.scrollLeft ?? 0, offset: grid.value?.getOffset() ?? 0 }
}
type Position = ReturnType<typeof position>
const beforeJump = shallowRef<Position>()
const bookmark = shallowRef<Position>()
const bookmarkKey = () => 'faanjyut:position:' + activeUserId
function rememberPosition() {
  if (!pageActive || !activeUserId || taskColumns.value.length || previousView.value || !currentAnchor()) return
  try { localStorage.setItem(bookmarkKey(), JSON.stringify(position())) } catch {
    toast.add({ title: '無法記住本次位置', color: 'warning' })
  }
}
async function jump(target: CellAddress) {
  if (!taskColumns.value.length && !previousView.value && (!finding.value || !beforeJump.value)) {
    beforeJump.value = position()
  }
  await locate(target)
}
async function restorePosition(saved: Position, reload = false) {
  if (reload || JSON.stringify(saved.params) !== JSON.stringify(queryParams(query))) {
    Object.assign(query, workspaceQuery(saved.params))
    syncSearch()
    await refresh(saved.anchor)
    if (error.value) return
    await router.replace({ query: saved.params })
  }
  const index = orderedIds.value.indexOf(saved.anchor ?? '')
  if (index < 0 && saved.anchor) toast.add({ title: '原來的行已移除' })
  if (!reload && index >= 0) await loadWindow(index)
  const cell = saved.selection
  await select(cell && matrixColumns.value.includes(cell.columnId) && orderedIds.value.includes(cell.lexemeId) ? cell : null)
  await scrollToAnchor(saved.anchor)
  grid.value?.restoreScroll(saved.left, saved.offset)
}
async function resumeBookmark() {
  if (!bookmark.value) return
  beforeJump.value = position()
  await restorePosition(bookmark.value)
  bookmark.value = undefined
}
async function backToPosition() {
  if (beforeJump.value) await restorePosition(beforeJump.value)
  beforeJump.value = undefined
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (!pageActive || event.defaultPrevented || event.isComposing) return
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [contenteditable="true"]')) return
  if (event.key === 'Escape' && panelOpen.value && !editing.value && !ctxOpen.value &&
      !target?.closest('input, textarea:not(.fj-input-proxy), select') &&
      !document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) {
    event.preventDefault()
    panelOpen.value = false
    return
  }
  if (target?.closest('.panel')) return
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'h' && !editing.value && canWrite.value) {
    event.preventDefault()
    void openReplace()
    return
  }
  if (event.key === 'Escape' && finding.value && !editing.value) {
    closeFind()
    return
  }
  if (event.target instanceof Element && event.target.closest('textarea, input:not(.fj-search), select')) return
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    commandOpen.value = true
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
    event.preventDefault()
    focusSearchInput()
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
    survey.stop()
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
  if (!initialized) {
    beforeJump.value = undefined
    try { bookmark.value = JSON.parse(localStorage.getItem(bookmarkKey()) || 'null') } catch { bookmark.value = undefined }
  }
  survey.load()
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
  window.addEventListener('pagehide', rememberPosition)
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
  focusMode.value = false
  rememberPosition()
  pageActive = false
  ++pageGeneration
  const view = previousView.value
  survey.stop()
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
  window.removeEventListener('pagehide', rememberPosition)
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
  isolation: isolate;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  color: var(--fj-ink);
  background: var(--fj-bg);
}
.fj-focus .fj-topbar > :not(button, .fj-brand-meta, .fj-find, .fj-search-group, [data-state]), .fj-focus .fj-brand-meta h1 { display: none; }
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
  order: 1;
  flex: 1 0 100%;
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
</style>
