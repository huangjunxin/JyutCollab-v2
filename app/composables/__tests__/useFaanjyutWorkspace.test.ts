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
let eventStream: { onmessage: ((event: { data: string }) => void) | null }

async function workspace() {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) })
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

  it('同一視窗同時請求只載入一次', async () => {
    const state = await workspace()
    state.orderedIds.value = Array.from({ length: 400 }, (_, i) => `r${i}`)
    const result = deferred<any>()
    fetcher.mockImplementation((url: string) => url.endsWith('/window') ? result.promise : Promise.resolve(envelope({ users: [] })))
    const first = state.loadWindow(250)
    const second = state.loadWindow(250)
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/window'))).toHaveLength(1)
    result.resolve(envelope({ rows: [{ id: 'r250', cells: {} }] }))
    await Promise.all([first, second])
    expect(state.rows.value[0]?.id).toBe('r250')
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
    expect(edits[1].ackWarnings).toBe(true)
    expect(state.drafts.value['row:col']).toBeUndefined()
    await state.deactivate()
  })

  it('離線時保留打字內容且不取得租約', async () => {
    const state = await workspace()
    vi.stubGlobal('navigator', { onLine: false })
    await state.begin(address, '字')
    expect(state.editing.value).toBeNull()
    expect(state.drafts.value['row:col']?.value).toBe('字')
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
