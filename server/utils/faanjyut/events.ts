import { EventEmitter } from 'node:events'
import mongoose from 'mongoose'

const emitter = new EventEmitter()
emitter.setMaxListeners(0)

const BASE_BACKOFF_MS = 1000
const MAX_BACKOFF_MS = 30000

let stream: any
let reconnectTimer: ReturnType<typeof setTimeout> | undefined
let lastResumeToken: unknown
let retryAttempt = 0
let changeStreamUnsupported = false
let needsReconnectNotice = false

function isChangeStreamUnsupportedError(err: any): boolean {
  return err?.code === 40573 || err?.codeName === 'Location40573'
}

function isResumeTokenInvalidError(err: any): boolean {
  return err?.code === 286 || err?.codeName === 'ChangeStreamHistoryLost'
}

function scheduleReconnect() {
  if (reconnectTimer || changeStreamUnsupported || !emitter.listenerCount('event')) return
  const delay = Math.min(BASE_BACKOFF_MS * 2 ** retryAttempt, MAX_BACKOFF_MS)
  retryAttempt += 1
  reconnectTimer = setTimeout(() => {
    reconnectTimer = undefined
    watchEvents()
  }, delay)
}

function handleDisconnect(current: any, err?: any) {
  if (stream !== current) return
  stream = undefined
  void current?.close?.().catch(() => {})

  if (err && isChangeStreamUnsupportedError(err)) {
    changeStreamUnsupported = true
    console.error('[faanjyut/events] MongoDB deployment does not support change streams (40573); real-time events disabled')
    return
  }

  if (err && isResumeTokenInvalidError(err)) {
    lastResumeToken = undefined
  }

  if (err) {
    console.error('[faanjyut/events] change stream disconnected:', err?.message ?? err)
  }

  // 僅在首輪斷開時通知客戶端一次，避免數據庫不可用期間每秒風暴廣播
  if (retryAttempt === 0) {
    needsReconnectNotice = true
    emitter.emit('event', { type: 'reconnect', payload: {} })
  }

  scheduleReconnect()
}

function watchEvents() {
  if (stream || changeStreamUnsupported || !emitter.listenerCount('event')) return
  const db = mongoose.connection.db
  if (!db) {
    scheduleReconnect()
    return
  }

  const options = lastResumeToken ? { resumeAfter: lastResumeToken } : undefined
  const current = db
    .collection('faanjyut_events')
    .watch([{ $match: { operationType: 'insert' } }], options)
  stream = current

  current.on('change', (change: any) => {
    if (change?.operationType === 'invalidate') {
      lastResumeToken = undefined
      handleDisconnect(current)
      return
    }
    if (change?.operationType !== 'insert' || !change.fullDocument) return
    if (change._id !== undefined) {
      lastResumeToken = change._id
    }
    if (needsReconnectNotice) {
      needsReconnectNotice = false
      emitter.emit('event', { type: 'reconnect', payload: {} })
    }
    retryAttempt = 0
    emitter.emit('event', {
      type: change.fullDocument.type,
      payload: change.fullDocument.payload,
    })
  })

  current.on('error', (err: any) => handleDisconnect(current, err))
  current.on('close', () => handleDisconnect(current))
  current.on('end', () => handleDisconnect(current))
}

export function subscribeFaanjyutEvents(listener: (event: unknown) => void) {
  emitter.on('event', listener)
  watchEvents()
  return () => {
    emitter.off('event', listener)
    if (!emitter.listenerCount('event')) {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer)
        reconnectTimer = undefined
      }
      const current = stream
      stream = undefined
      void current?.close?.().catch(() => {})
    }
  }
}
