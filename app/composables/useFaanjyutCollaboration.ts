import { computed, ref, shallowRef } from 'vue'
import type {
  CellAddress,
  CellLease,
  EditSession,
  WorkspacePresence,
} from '~/types/faanjyut-workspace'
import { addressKey, sameCell } from './useFaanjyutDrafts'

type Envelope<T> = { success: boolean; data: T }
const PRESENCE_SNAPSHOT_INTERVAL_MS = 30_000

export function useFaanjyutCollaboration(options: {
  getSelected: () => CellAddress | null
  getEditing: () => EditSession | null
  getWarningDraft: () => EditSession | null
  getCellVersion: (address: CellAddress) => number
  isPendingCell: (key: string) => boolean
  onCellPatch: (address: CellAddress, value: string, version: number, state?: string) => void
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
  const commentEvent = ref<{ seq: number; lexemeId: string; columnId?: string; commentId?: string } | null>(null)

  const onlineCount = computed(
    () => new Set(people.value.map((p) => p.userId)).size,
  )

  const leaseEvents = new Map<string, number>()
  const remoteChanges = new Map<string, { value: string; version: number; state?: string }>()
  let leaseRevision = 0
  let events: EventSource | null = null
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let presenceTimer: ReturnType<typeof setTimeout> | undefined
  let leaseExpiryTimer: ReturnType<typeof setTimeout> | undefined
  let active = false
  let generation = 0
  let ticking = false
  let nextPresenceSnapshot = 0
  let lastSelectionKey = ''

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
      options.onCellPatch(address, remote.value, remote.version, remote.state)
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

  async function publishPresence(snapshot: boolean) {
    if (!active) return
    const currentGen = generation
    try {
      const result = await $fetch<Envelope<{ users: WorkspacePresence[] }> | undefined>(
        '/api/faanjyut/presence',
        {
          method: 'POST',
          body: {
            sessionId: sessionId.value,
            selected: options.getSelected(),
            ...(snapshot ? { snapshot: true } : {}),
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
      if (events?.readyState === 1) connected.value = true
      if (result?.data?.users) {
        people.value = result.data.users
        nextPresenceSnapshot = Date.now() + PRESENCE_SNAPSHOT_INTERVAL_MS
      }
    } catch {
      if (active && currentGen === generation) connected.value = false
    }
  }

  function publishSelection() {
    const sel = options.getSelected()
    const key = sel ? `${sel.lexemeId}:${sel.columnId}` : ''
    if (key === lastSelectionKey && connected.value) return
    clearTimeout(presenceTimer)
    presenceTimer = setTimeout(() => {
      presenceTimer = undefined
      lastSelectionKey = key
      void publishPresence(!connected.value)
    }, 250)
  }

  async function renewLease(session: EditSession) {
    try {
      const res = await $fetch<Envelope<{ expiresAt: string }>>(
        '/api/faanjyut/lease',
        {
          method: 'POST',
          body: {
            lexemeId: session.lexemeId,
            columnId: session.columnId,
            token: session.token,
            sessionId: sessionId.value,
            action: 'renew',
          },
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
      connected.value = false
      if (!document.hidden) openEventStream(generation)
    }
    ticking = true
    try {
      const isHidden = typeof document !== 'undefined' && document.hidden
      const session = options.getEditing() ?? options.getWarningDraft()
      const tasks: Promise<unknown>[] = []
      if (!isHidden) {
        tasks.push(publishPresence(!connected.value || Date.now() >= nextPresenceSnapshot))
      }
      if (session?.token) tasks.push(renewLease(session))
      if (tasks.length) await Promise.all(tasks)
    } finally {
      ticking = false
    }
  }

  function openEventStream(currentGen: number, initial = false) {
    events?.close()
    events = new EventSource(
      `/api/faanjyut/events?sessionId=${encodeURIComponent(sessionId.value)}`,
    )
    events.onopen = () => {
      if (active && currentGen === generation) {
        connected.value = true
        if (!initial) {
          options.onReconnect()
          void publishPresence(true)
        }
        initial = false
      }
    }
    events.onerror = () => {
      if (active && currentGen === generation) {
        connected.value = false
        initial = false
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
            remoteChanges.set(key, { value: payload.value, version: payload.version, state: payload.state })
          }
        } else if (payload.version > options.getCellVersion(payload)) {
          options.onCellPatch(payload, payload.value, payload.version, payload.state)
        }
      } else if (
        message.type === 'comment.changed' &&
        payload &&
        typeof payload.lexemeId === 'string'
      ) {
        if (payload.sessionId === sessionId.value) return
        const colId = typeof payload.columnId === 'string' ? payload.columnId : undefined
        commentEvent.value = {
          seq: (commentEvent.value?.seq ?? 0) + 1,
          lexemeId: payload.lexemeId,
          columnId: colId,
          commentId: payload.commentId,
        }
        if (payload.countChanged !== false) options.onCommentChanged(payload.lexemeId, colId)
      } else if (
        message.type === 'order.changed' ||
        message.type === 'rows.changed'
      ) {
        options.onOrderChanged()
      } else if (message.type === 'columns.changed') {
        options.onColumnsChanged()
      } else if (message.type === 'reconnect') {
        options.onReconnect()
        void publishPresence(true)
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
    if (activeLease?.token && sessionId.value) {
      sendKeepalivePost('/api/faanjyut/lease', {
        lexemeId: activeLease.lexemeId,
        columnId: activeLease.columnId,
        token: activeLease.token,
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
    openEventStream(currentGen, true)
    stopHeartbeat()
    heartbeat = setInterval(tick, 10000)
    await publishPresence(true)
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
    lastSelectionKey = ''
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
    publishSelection,
    connect,
    reconnect() {
      if (!active || connected.value) return
      openEventStream(generation, true)
      if (!heartbeat) heartbeat = setInterval(tick, 10000)
      void publishPresence(true)
    },
    disconnect,
    resetCollaboration,
  }
}
