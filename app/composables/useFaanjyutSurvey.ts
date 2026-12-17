import type { CellAddress } from '~/types/faanjyut-workspace'
import type { useFaanjyutWorkspace } from './useFaanjyutWorkspace'
import { queryParams, workspaceQuery } from '~/utils/faanjyutQuery'

interface Progress {
  columnId: string
  preset: string | null
  params: Record<string, string>
  up?: boolean
  bottom?: boolean
  cursor?: string
  next?: string
  deferred: Record<string, string>
}

export function useFaanjyutSurvey(
  workspace: ReturnType<typeof useFaanjyutWorkspace>,
  userId: () => string | undefined,
  view: {
    remember: () => void
    restore: () => Promise<void>
    locate: (address: CellAddress) => Promise<void>
    syncSearch: () => void
    focus: () => void
    discuss: (id: string) => void
  },
) {
  const { fillColumn, fillResults, orderedIds, query, selected, editing, pending, drafts, locks, columns } = workspace
  const toast = useToast()
  const recent = ref<Progress[]>([])
  const active = ref<Progress>()
  const busy = ref(false)
  const review = ref(false)
  const target = computed(() => columns.value.find(c => c.id === fillColumn.value))
  const key = () => 'faanjyut:survey:' + userId()
  const address = (lexemeId: string) => ({ lexemeId, columnId: fillColumn.value })
  const current = computed(() => selected.value?.columnId === fillColumn.value ? selected.value?.lexemeId : undefined)
  let generation = 0

  function load() {
    try {
      recent.value = JSON.parse(localStorage.getItem(key()) || '[]')
    } catch {
      recent.value = []
    }
  }

  function persist() {
    try {
      localStorage.setItem(key(), JSON.stringify(recent.value))
    } catch {
      toast.add({ title: '補錄進度只保留在本頁', color: 'warning' })
    }
  }

  function status(id: string) {
    const k = workspace.addressKey(address(id))
    if (pending.value[k]) return '待存'
    if (drafts.value[k]) return drafts.value[k]?.conflict ? '需合併' : '有草稿'
    const result = fillResults.get(id)
    if (result) return result === 'saved' ? '已存' : '他人已處理'
    const deferred = active.value?.deferred[id]
    if (deferred) return deferred === 'skip' ? '暫跳' : '待查'
    const lock = locks.value[k]
    if (lock && lock.sessionId !== workspace.sessionId.value) return '被占用'
    return '餘下'
  }

  const positions = computed(() => new Map(orderedIds.value.map((id, i) => [id, i + 1])))
  const summary = computed(() => {
    const counts = new Map<string, number>()
    const unfinished: { id: string; reason: string; row: number }[] = []
    const progress = active.value
    if (!progress) return { counts, unfinished }
    const changed = new Set([...fillResults.keys(), ...Object.keys(progress.deferred)])
    for (const record of [pending.value, drafts.value, locks.value]) {
      const suffix = ':' + progress.columnId
      for (const k of Object.keys(record)) if (k.endsWith(suffix)) changed.add(k.slice(0, -suffix.length))
    }
    let remaining = orderedIds.value.length
    for (const id of changed) {
      const row = positions.value.get(id)
      if (!row) continue
      const reason = status(id)
      if (reason === '餘下') continue
      remaining--
      counts.set(reason, (counts.get(reason) ?? 0) + 1)
      if (reason !== '已存' && reason !== '他人已處理') unfinished.push({ id, reason, row })
    }
    if (remaining) counts.set('餘下', remaining)
    unfinished.sort((a, b) => a.row - b.row)
    return { counts, unfinished }
  })

  function rememberPosition(id: string) {
    if (!active.value) return
    active.value.cursor = id
    active.value.next = orderedIds.value[(positions.value.get(id) ?? 0) - (active.value.up ? 2 : 0)]
    persist()
  }
  watch(current, id => { if (id && !busy.value) rememberPosition(id) })

  async function seek(direction = 1, start?: number) {
    if (!active.value || busy.value || workspace.loading.value || workspace.queryFailed.value) return
    const ids = orderedIds.value
    const step = active.value.up ? -direction : direction
    const currentIndex = ids.indexOf(current.value ?? active.value.cursor ?? '')
    let i = start ?? (currentIndex < 0 ? (active.value.up ? ids.length - 1 : 0) : currentIndex + step)
    const token = generation
    busy.value = true
    try {
      for (; i >= 0 && i < ids.length; i += step) {
        const id = ids[i]!
        if (direction > 0 && status(id) !== '餘下') continue
        await view.locate(address(id))
        if (token !== generation || workspace.error.value) return
        const cell = workspace.getCell(address(id))
        if (current.value !== id) return
        if (direction > 0 && cell && cell.state !== 'null' && !(cell.state === 'normal' && !cell.raw)) {
          fillResults.set(id, 'other')
          continue
        }
        if (direction > 0 && status(id) !== '餘下') continue
        rememberPosition(id)
        view.focus()
        return
      }
      if (direction > 0) {
        await workspace.awaitPendingSaves()
        if (token !== generation) return
        review.value = !!summary.value.unfinished.length && !workspace.warnings.value && !workspace.conflicts.value
      }
      toast.add({ title: !ids.length ? '當前篩選下沒有未填格' : direction < 0 ? '已到第一格' :
        summary.value.counts.has('餘下') ? '已到末尾，可從頭開始' : '本輪已走完' })
    } finally {
      if (token === generation) busy.value = false
    }
  }

  async function start(columnId: string, resume?: Progress, bottom = false) {
    const column = columns.value.find(c => c.id === columnId)
    if (!column?.canEdit || !workspace.writeEnabled.value) {
      toast.add({ title: '此列當前無法補錄，仍可查看資料', color: 'warning' })
      if (column && resume?.cursor) await view.locate({ columnId, lexemeId: resume.cursor })
      return
    }
    view.remember()
    await workspace.parkDraft()
    const up = resume?.up ?? (bottom || workspace.preferences.value.display.enterUp)
    const cursor = bottom ? undefined : resume?.cursor ?? selected.value?.lexemeId
    if (bottom) {
      query.sortBy = 'matrixOrder'
      query.sortDir = 'asc'
    }
    const before = orderedIds.value
    if (resume) {
      Object.assign(query, workspaceQuery(resume.params))
      view.syncSearch()
    }
    const preset = resume ? resume.preset : workspace.preferences.value.currentPresetId
    const params = queryParams(query)
    if (query.cellFilter) params.columns = workspace.filterColumns.value.join(',')
    const prior = recent.value.find(t => t.columnId === columnId && t.preset === preset)
    const progress = resume ?? { columnId, preset, params, up, bottom, deferred: prior?.deferred ?? {} }
    recent.value = [progress, ...recent.value.filter(t => t.columnId !== columnId || t.preset !== preset)].slice(0, 3)
    active.value = recent.value[0]
    fillResults.clear()
    workspace.temporaryColumns.value = []
    workspace.fromBottom.value = !!progress.bottom
    fillColumn.value = columnId
    persist()
    const token = ++generation
    busy.value = true
    await workspace.refresh(cursor)
    if (generation === token) busy.value = false
    if (generation !== token || workspace.error.value) return
    const ids = orderedIds.value
    let index = ids.indexOf(cursor ?? '')
    if (index < 0 && resume?.next) index = ids.indexOf(resume.next)
    if (index < 0 && cursor && !resume) {
      const candidates = new Set(ids)
      const next = (up ? before.slice(0, before.indexOf(cursor) + 1).reverse() : before.slice(before.indexOf(cursor))).find(id => candidates.has(id))
      index = next ? ids.indexOf(next) : -1
    }
    await seek(1, index >= 0 ? index : up ? ids.length - 1 : 0)
  }

  function stop() {
    generation++
    busy.value = false
    review.value = false
    active.value = undefined
    workspace.fromBottom.value = false
    fillColumn.value = ''
    fillResults.clear()
  }

  async function end() {
    await workspace.parkDraft()
    stop()
    if (query.left && query.right) {
      const anchor = selected.value?.lexemeId
      await workspace.refresh(anchor)
      if (anchor && orderedIds.value.includes(anchor)) await view.locate({ lexemeId: anchor, columnId: query.right })
    } else await view.restore()
  }

  async function skip() {
    const id = current.value
    if (!id || !active.value) return
    active.value.deferred[id] = 'skip'
    persist()
    await workspace.parkDraft()
    await seek()
  }

  function asked(id: string, columnId: string | undefined, commentId: string) {
    if (!active.value || columnId !== fillColumn.value || !positions.value.has(id)) return
    active.value.deferred[id] = commentId
    persist()
  }

  async function revisit(id: string) {
    if (!active.value) return
    review.value = false
    const deferred = active.value.deferred[id]
    await view.locate(address(id))
    if (!active.value || workspace.error.value || current.value !== id) return
    if (deferred && deferred !== 'skip') view.discuss(deferred)
    else {
      delete active.value.deferred[id]
      rememberPosition(id)
      view.focus()
    }
  }

  function advance() {
    if (!current.value || !editing.value?.value.trim()) {
      toast.add({ title: '請先輸入讀音，或選擇暫跳' })
      return
    }
    void workspace.finish()
    void seek()
  }

  function remove(item: Progress) {
    recent.value = recent.value.filter(t => t !== item)
    persist()
  }

  return { active, busy, review, recent, current, summary, target, load, start, stop, end, seek, skip, asked, revisit, advance, remove }
}
