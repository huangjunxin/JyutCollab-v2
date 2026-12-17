import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { computed, reactive, ref, shallowRef } from 'vue'
import { useFaanjyutWorkspace } from '../useFaanjyutWorkspace'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(r => { resolve = r })
  return { promise, resolve }
}

const address = { lexemeId: 'row', columnId: 'col' }
const envelope = <T>(data: T) => ({ success: true, data })
let fetcher: ReturnType<typeof vi.fn>
let eventStream: {
  onopen: (() => void) | null
  onmessage: ((event: { data: string }) => void) | null
}

async function workspace() {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', { get length() { return store.size }, key: (i: number) => [...store.keys()][i], removeItem: (key: string) => store.delete(key), getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) })
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('EventSource', class { onopen = null; onerror = null; onmessage = null; constructor() { eventStream = this } close() {} })
  const state = useFaanjyutWorkspace()
  state.columns.value = [{ id: 'col', label: '欄', sourceRole: 'domestic', canEdit: true }]
  state.orderedIds.value = ['row']
  state.preferences.value.matrixColumns = ['col']
  state.rows.value = [{ id: 'row', cells: { col: { raw: '舊', state: 'normal', version: 1 } } }]
  state.writeEnabled.value = true
  await state.activate()
  return state
}

beforeEach(() => {
  for (const [name, value] of Object.entries({ ref, shallowRef, reactive, computed, onBeforeUnmount: () => {}, useAuth: () => ({ user: ref({ id: 'u' }) }), useToast: () => ({ add() {} }) })) vi.stubGlobal(name, value)
  fetcher = vi.fn(async (url: string) => url.endsWith('/presence') ? envelope({ users: [] }) : envelope({}))
  vi.stubGlobal('$fetch', fetcher)
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('泛粵工作區編輯', () => {
  it('提前離格仍在取得編輯權後提交原格，保留新選格', async () => {
    const state = await workspace()
    const lease = deferred<any>()
    fetcher.mockImplementation(async (url: string, options: any) => {
      if (url.endsWith('/lease')) return lease.promise
      if (url.endsWith('/edit')) return envelope({ ...options.body, version: 2, state: 'normal' })
      return envelope({})
    })
    await state.begin(address, '快')
    await state.select({ ...address, lexemeId: 'next' })
    expect(state.getCell(address)?.raw).toBe('快')
    lease.resolve(envelope({ token: 't', expiresAt: 'later', value: '舊', version: 1 }))
    await state.awaitPendingSaves()
    expect(state.selected.value?.lexemeId).toBe('next')
    expect(state.getCell(address)?.raw).toBe('快')
    expect(state.draftList.value).toHaveLength(0)
    await state.deactivate()
  })

  it('等待租約時保留連續輸入', async () => {
    const state = await workspace()
    const lease = deferred<any>()
    fetcher.mockImplementation((url: string) => url.endsWith('/lease') ? lease.promise : Promise.resolve(envelope({ users: [] })))
    const first = state.begin(address, '甲')
    await Promise.resolve()
    await state.begin(address, '乙')
    lease.resolve(envelope({ token: 't', expiresAt: 'later', value: '舊', version: 1 }))
    await first
    expect(state.editing.value?.value).toBe('甲乙')
    expect(state.drafts.value['row:col']?.value).toBe('甲乙')
    await state.deactivate()
  })

  it('滾動只載入新增行，重新同步載入整個視窗', async () => {
    const state = await workspace()
    state.orderedIds.value = Array.from({ length: 400 }, (_, i) => `r${i}`)
    const requests: string[][] = []
    const response = (ids: string[]) => envelope({
      rows: ids.map((id) => ({ id, cells: { col: { raw: '舊', version: 1 } } })),
    })
    const result = deferred<ReturnType<typeof response>>()
    fetcher.mockImplementation((url: string, options: { body: { ids: string[] } }) => {
      if (!url.endsWith('/window')) return Promise.resolve(envelope({ users: [] }))
      const { ids } = options.body
      requests.push(ids)
      return requests.length === 2 ? result.promise : Promise.resolve(response(ids))
    })

    eventStream.onopen?.()
    expect(requests).toHaveLength(0)
    await state.loadWindow(0)
    state.loadViewport(90)
    const first = state.loadWindow(90)
    const second = state.loadWindow(90)
    state.loadViewport(250)
    state.loadViewport(100)
    expect(requests).toEqual([
      state.orderedIds.value.slice(0, 120),
      state.orderedIds.value.slice(120, 165),
    ])
    expect(state.windowStart.value).toBe(0)
    eventStream.onmessage?.({ data: JSON.stringify({
      type: 'cell.changed',
      payload: { lexemeId: 'r100', columnId: 'col', value: '', version: 2 },
    }) })
    result.resolve(response(requests[1]!))
    await Promise.all([first, second])

    expect(requests).toHaveLength(2)
    expect(state.windowStart.value).toBe(45)
    expect(state.rows.value.map(({ id }) => id)).toEqual(state.orderedIds.value.slice(45, 165))
    expect(state.getCell({ lexemeId: 'r100', columnId: 'col' })).toMatchObject({
      state: 'null',
      version: 2,
    })
    await state.loadWindow(105, true)
    expect(requests[2]).toEqual(state.orderedIds.value.slice(45, 165))
    await state.deactivate()
  })

  it('加欄只抓新增欄，重排和隱藏沿用現有資料', async () => {
    const state = await workspace()
    const requests: string[][] = []
    fetcher.mockImplementation(async (url: string, options: { body: { columnIds: string[] } }) => {
      if (!url.endsWith('/window')) return envelope({})
      const { columnIds } = options.body
      requests.push(columnIds)
      return envelope({ rows: [{
        id: 'row',
        cells: Object.fromEntries(columnIds.map((id) => [id, { raw: id }])),
      }] })
    })

    await state.loadWindow(0)
    await state.changeColumns(['col', 'second'])
    expect(requests).toEqual([['col'], ['second']])
    expect(state.rows.value[0]?.cells).toEqual({ col: { raw: 'col' }, second: { raw: 'second' } })

    await state.changeColumns(['second', 'col'])
    await state.changeColumns(['second'])
    expect(requests).toHaveLength(2)
    await state.deactivate()
  })

  it('保存期間的新輸入在切換格後仍保留', async () => {
    const state = await workspace()
    const save = deferred<any>()
    fetcher.mockImplementation(async (url: string) => {
      if (url.endsWith('/lease')) return envelope({ token: 't', expiresAt: 'later', value: '舊', version: 1 })
      if (url.endsWith('/edit')) return save.promise
      return envelope({ users: [] })
    })
    await state.begin(address)
    state.updateValue('甲')
    const saving = state.finish()
    const reopening = state.begin(address, '乙')
    await state.select({ lexemeId: 'row', columnId: 'other' })
    save.resolve(envelope({ value: '甲', version: 2 }))
    await Promise.all([saving, reopening])
    expect(state.drafts.value['row:col']?.value).toBe('甲乙')
    await state.deactivate()
  })

  it('版本衝突保留草稿並顯示伺服器目前值', async () => {
    const state = await workspace()
    fetcher.mockImplementation(async (url: string, options: any) => {
      if (url.endsWith('/lease')) return envelope({ token: 't', expiresAt: 'later', value: '舊', version: 1 })
      if (url.endsWith('/edit')) throw { statusCode: 409, data: { message: '已修改' } }
      if (url.endsWith('/window')) return envelope({ rows: [{ id: 'row', cells: { col: { raw: '新', state: 'normal', version: 2 } } }] })
      return envelope({ users: [] })
    })
    await state.begin(address)
    state.updateValue('草稿')
    await state.finish()
    expect(state.conflicts.value?.value).toBe('草稿')
    expect(state.cellValue(state.getCell(address))).toBe('新')
    expect(state.drafts.value['row:col']?.value).toBe('草稿')
    await state.deactivate()
  })

  it('警告確認沿用同一修改並保留租約', async () => {
    const state = await workspace()
    const edits: any[] = []
    fetcher.mockImplementation(async (url: string, options: any) => {
      if (url.endsWith('/lease')) return envelope({ token: 't', expiresAt: 'later', value: '舊', version: 1 })
      if (url.endsWith('/edit')) {
        edits.push(options.body)
        if (!options.body.ackWarnings) throw { statusCode: 422, data: { data: { warnings: ['請檢查'] } } }
        return envelope({ value: options.body.value, version: 2 })
      }
      return envelope({ users: [] })
    })
    await state.begin(address)
    state.updateValue('草稿')
    await state.finish()
    expect(state.warnings.value?.messages).toEqual(['請檢查'])
    await state.confirmWarnings(true)
    expect(edits[1].mutationId).toBe(edits[0].mutationId)
    expect(edits[1].ackWarnings).toEqual(['請檢查'])
    expect(state.drafts.value['row:col']).toBeUndefined()
    await state.deactivate()
  })

  it('離線時保留打字內容且不取得租約', async () => {
    const state = await workspace()
    vi.stubGlobal('navigator', { onLine: false })
    await state.begin(address, '字')
    await state.begin(address, '音')
    expect(state.editing.value?.value).toBe('字音')
    await state.finish()
    expect(state.drafts.value['row:col']?.value).toBe('字音')
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/lease'))).toHaveLength(0)
    await state.deactivate()
  })

  it('接收租約事件並在保存釋放時清除鎖定', async () => {
    const state = await workspace()
    const lease = { ...address, userId: 'other', sessionId: 'other-session', name: '同事', expiresAt: new Date(Date.now() + 30000).toISOString() }
    eventStream.onmessage?.({ data: JSON.stringify({ type: 'lease.changed', payload: { ...lease, action: 'acquire' } }) })
    expect(state.locks.value['row:col']?.name).toBe('同事')
    eventStream.onmessage?.({ data: JSON.stringify({ type: 'lease.changed', payload: { ...address, userId: lease.userId, sessionId: lease.sessionId, action: 'release' } }) })
    expect(state.locks.value['row:col']).toBeUndefined()
    await state.deactivate()
  })
})
