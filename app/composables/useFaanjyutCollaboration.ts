import { computed, ref, shallowRef } from 'vue'
import type {
  CellAddress,
  CellLease,
  EditSession,
  WorkspacePresence,
} from '~/types/faanjyut-workspace'
import { addressKey, sameCell } from './useFaanjyutDrafts'

type Envelope<T> = { success: boolean; data: T }

export function useFaanjyutCollaboration(options: {
  getSelected: () => CellAddress | null
  getEditing: () => EditSession | null
  getWarningDraft: () => EditSession | null
  getCellVersion: (address: CellAddress) => number
  isPendingCell: (key: string) => boolean
  onCellPatch: (address: CellAddress, value: string, version: number) => void
  onLeaseExpired: (session: EditSession) => void
  onReconnect: () => void
  onOrderChanged: () => void
  onColumnsChanged: () => void
  onCommentChanged: (lexemeId: string, columnId?: string) => void
  onBeforeUnloadFlush: () => void
}) {
  const connected = ref(false)
  const people = shallowRef<WorkspacePresence[]>([])
  const locks = ref<Record<string, CellLease>>({})
  const sessionId = ref('')
  const commentEvent = ref<{ seq: number; lexemeId: string; columnId?: string } | null>(null)

  const onlineCount = computed(
    () => new Set(people.value.map((p) => p.userId)).size,
  )

  const leaseEvents = new Map<string, number>()
  const remoteChanges = new Map<string, { value: string; version: number }>()
  let leaseRevision = 0
  let events: EventSource | null = null
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let presenceTimer: ReturnType<typeof setTimeout> | undefined
  let leaseExpiryTimer: ReturnType<typeof setTimeout> | undefined
  let active = false
  let generation = 0
  let ticking = false

  function scheduleLeaseExpiry() {
    clearTimeout(leaseExpiryTimer)
    const now = Date.now()
    for (const [key, lease] of Object.entries(locks.value)) {
      if (
        !Number.isFinite(Date.parse(lease.expiresAt)) ||
        Date.parse(lease.expiresAt) <= now
      ) {
        delete locks.value[key]
      }
    }
    const expiries = Object.values(locks.value)
      .map((lease) => Date.parse(lease.expiresAt))
      .filter(Number.isFinite)
    if (expiries.length) {
      leaseExpiryTimer = setTimeout(
        scheduleLeaseExpiry,
        Math.max(1, Math.min(...expiries) - now),
      )
    }
  }

  function updateLease(lease: CellLease, action: string) {
    const key = addressKey(lease)
    leaseEvents.set(key, ++leaseRevision)
    if (action === 'release') {
      if (
        locks.value[key]?.sessionId === lease.sessionId &&
        locks.value[key]?.userId === lease.userId
      ) {
        delete locks.value[key]
      }
    } else if (Date.parse(lease.expiresAt) > Date.now()) {
      locks.value[key] = lease
    }
    scheduleLeaseExpiry()
  }

  function applyLeaseSnapshot(
    ids: string[],
    columnIds: string[],
    leases: CellLease[],
    requestRevision: number,
  ) {
    const incoming = new Map(leases.map((lease) => [addressKey(lease), lease]))
    for (const id of ids) {
      for (const columnId of columnIds) {
        const key = addressKey({ lexemeId: id, columnId })
        if ((leaseEvents.get(key) ?? 0) > requestRevision) continue
        const lease = incoming.get(key)
        if (lease) locks.value[key] = lease
        else delete locks.value[key]
      }
    }
    scheduleLeaseExpiry()
  }

  function applyRemote(address: CellAddress) {
    const key = addressKey(address)
    const remote = remoteChanges.get(key)
    if (!remote) return
    remoteChanges.delete(key)
    if (remote.version > options.getCellVersion(address)) {
      options.onCellPatch(address, remote.value, remote.version)
    }
  }

  function isStreamClosed(): boolean {
    if (!events || typeof events.readyState !== 'number') return false
    const closedState = typeof EventSource !== 'undefined' && typeof EventSource.CLOSED === 'number'
      ? EventSource.CLOSED
      : 2
    return events.readyState === closedState
  }

  function stopHeartbeat() {
    clearInterval(heartbeat)
    heartbeat = undefined
  }

  async function publishPresence() {
    if (!active) return
    const currentGen = generation
    const editing = options.getEditing()
    try {
      const result = await $fetch<Envelope<{ users?: WorkspacePresence[] }>>(
        '/api/faanjyut/presence',
        {
          method: 'POST',
          body: {
            sessionId: sessionId.value,
            selected: options.getSelected(),
            editing: editing
              ? { lexemeId: editing.lexemeId, columnId: editing.columnId }
              : null,
          },
        },
      )
      if (!active) {
        await $fetch('/api/faanjyut/presence', {
          method: 'POST',
          body: { action: 'leave', sessionId: sessionId.value },
        }).catch(() => {})
        return
      }
      if (currentGen !== generation) return
      if (result.data?.users) people.value = result.data.users
    } catch {
      if (active && currentGen === generation) connected.value = false
    }
  }

  function publishSelection() {
    clearTimeout(presenceTimer)
    presenceTimer = setTimeout(() => {
      presenceTimer = undefined
      void publishPresence()
    }, 100)
  }

  async function renewLease(session: EditSession) {
    try {
      const res = await $fetch<Envelope<{ expiresAt: string }>>(
        '/api/faanjyut/lease',
        {
          method: 'POST',
          body: { ...session, action: 'renew', sessionId: sessionId.value },
        },
      )
      session.expiresAt = res.data.expiresAt
    } catch {
      options.onLeaseExpired(session)
    }
  }

  async function tick() {
    if (!active || ticking) return
    if (isStreamClosed()) {
      stopHeartbeat()
      connected.value = false
      return
    }
    ticking = true
    try {
      const isHidden = typeof document !== 'undefined' && document.hidden
      const session = options.getEditing() ?? options.getWarningDraft()
      const tasks: Promise<unknown>[] = []
      if (!isHidden) tasks.push(publishPresence())
      if (session) tasks.push(renewLease(session))
      if (tasks.length) await Promise.all(tasks)
    } finally {
      ticking = false
    }
  }

  function openEventStream(currentGen: number) {
    events?.close()
    events = new EventSource(
      `/api/faanjyut/events?sessionId=${encodeURIComponent(sessionId.value)}`,
    )
    events.onopen = () => {
      if (active && currentGen === generation) {
        connected.value = true
        options.onReconnect()
        void publishPresence()
      }
    }
    events.onerror = () => {
      if (active && currentGen === generation) {
        connected.value = false
        if (isStreamClosed()) stopHeartbeat()
      }
    }
    events.onmessage = (event) => {
      if (!active || currentGen !== generation) return
      let message: { type?: string; payload?: any }
      try {
        message = JSON.parse(event.data)
      } catch {
        return
      }
      const payload = message.payload
      if (message.type === 'presence') {
        people.value = payload?.users ?? []
      } else if (message.type === 'presence.changed' && payload) {
        if (
          payload.action === 'leave' &&
          typeof payload.userId === 'string' &&
          typeof payload.sessionId === 'string'
        ) {
          people.value = people.value.filter(
            (p) => !(p.userId === payload.userId && p.sessionId === payload.sessionId),
          )
        } else if (
          payload.action === 'update' &&
          payload.user &&
          typeof payload.user.userId === 'string' &&
          typeof payload.user.sessionId === 'string'
        ) {
          const incoming = payload.user as WorkspacePresence
          const now = Date.now()
          const next = people.value.filter(
            (p) =>
              !(p.userId === incoming.userId && p.sessionId === incoming.sessionId) &&
              (!p.expiresAt || Date.parse(p.expiresAt) > now),
          )
          next.push(incoming)
          people.value = next
        }
      } else if (
        message.type === 'lease.changed' &&
        payload &&
        typeof payload.lexemeId === 'string' &&
        typeof payload.columnId === 'string' &&
        typeof payload.userId === 'string' &&
        typeof payload.sessionId === 'string' &&
        (payload.action === 'release' || typeof payload.expiresAt === 'string')
      ) {
        updateLease(
          { ...payload, expiresAt: payload.expiresAt ?? '' },
          payload.action,
        )
      } else if (
        message.type === 'cell.changed' &&
        payload &&
        typeof payload.lexemeId === 'string' &&
        typeof payload.columnId === 'string' &&
        typeof payload.value === 'string' &&
        typeof payload.version === 'number'
      ) {
        const key = addressKey(payload)
        if (
          options.isPendingCell(key) ||
          sameCell(options.getEditing(), payload) ||
          sameCell(options.getWarningDraft(), payload)
        ) {
          if (payload.version > (remoteChanges.get(key)?.version ?? -1)) {
            remoteChanges.set(key, { value: payload.value, version: payload.version })
          }
        } else if (payload.version > options.getCellVersion(payload)) {
          options.onCellPatch(payload, payload.value, payload.version)
        }
      } else if (
        message.type === 'comment.changed' &&
        payload &&
        typeof payload.lexemeId === 'string'
      ) {
        const colId = typeof payload.columnId === 'string' ? payload.columnId : undefined
        commentEvent.value = {
          seq: (commentEvent.value?.seq ?? 0) + 1,
          lexemeId: payload.lexemeId,
          columnId: colId,
        }
        options.onCommentChanged(payload.lexemeId, colId)
      } else if (
        message.type === 'order.changed' ||
        message.type === 'rows.changed'
      ) {
        options.onOrderChanged()
      } else if (message.type === 'columns.changed') {
        options.onColumnsChanged()
      } else if (message.type === 'reconnect') {
        options.onReconnect()
        void publishPresence()
      }
    }
  }

  function sendKeepalivePost(url: string, body: unknown) {
    const serialized = JSON.stringify(body)
    if (typeof fetch === 'function') {
      void fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: serialized,
        keepalive: true,
        credentials: 'same-origin',
      }).catch(() => {})
    } else if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon(url, new Blob([serialized], { type: 'application/json' }))
    }
  }

  function onPageHide() {
    if (!active) return
    const activeLease = options.getEditing() ?? options.getWarningDraft()
    if (activeLease && sessionId.value) {
      sendKeepalivePost('/api/faanjyut/lease', {
        ...activeLease,
        sessionId: sessionId.value,
        action: 'release',
      })
    }
    if (sessionId.value) {
      sendKeepalivePost('/api/faanjyut/presence', {
        action: 'leave',
        sessionId: sessionId.value,
      })
    }
    options.onBeforeUnloadFlush()
  }

  function onVisibilityChange() {
    if (!active || typeof document === 'undefined' || document.hidden) return
    if (isStreamClosed()) openEventStream(generation)
    if (!heartbeat) heartbeat = setInterval(tick, 10000)
    void tick()
  }

  async function connect() {
    if (active) return
    active = true
    const currentGen = ++generation
    sessionId.value ||= crypto.randomUUID()
    if (typeof window !== 'undefined') window.addEventListener('pagehide', onPageHide)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange)
    await publishPresence()
    if (!active || currentGen !== generation) return
    openEventStream(currentGen)
    stopHeartbeat()
    heartbeat = setInterval(tick, 10000)
  }

  async function disconnect() {
    if (!active) return
    active = false
    ++generation
    connected.value = false
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', onPageHide)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange)
    events?.close()
    events = null
    stopHeartbeat()
    clearTimeout(leaseExpiryTimer)
    leaseExpiryTimer = undefined
    clearTimeout(presenceTimer)
    presenceTimer = undefined
    locks.value = {}
    leaseEvents.clear()
    if (sessionId.value) {
      await $fetch('/api/faanjyut/presence', {
        method: 'POST',
        body: { action: 'leave', sessionId: sessionId.value },
      }).catch(() => {})
    }
  }

  function resetCollaboration() {
    ++generation
    active = false
    connected.value = false
    events?.close()
    events = null
    stopHeartbeat()
    clearTimeout(leaseExpiryTimer)
    leaseExpiryTimer = undefined
    clearTimeout(presenceTimer)
    presenceTimer = undefined
    people.value = []
    locks.value = {}
    leaseEvents.clear()
    remoteChanges.clear()
    commentEvent.value = null
    sessionId.value = ''
  }

  return {
    connected,
    people,
    locks,
    sessionId,
    onlineCount,
    commentEvent,
    isActive: () => active,
    getLeaseRevision: () => leaseRevision,
    updateLease,
    applyLeaseSnapshot,
    applyRemote,
    publishPresence,
    publishSelection,
    connect,
    disconnect,
    resetCollaboration,
  }
}
