import { EventEmitter } from 'node:events'
import mongoose from 'mongoose'

const emitter = new EventEmitter()
emitter.setMaxListeners(0)

const BASE_BACKOFF_MS = 1000
const MAX_BACKOFF_MS = 30000

type FaanJyutEventStream = mongoose.mongo.ChangeStream<{ type: unknown; payload: unknown }>

let stream: FaanJyutEventStream | undefined
let reconnectTimer: ReturnType<typeof setTimeout> | undefined
let resumeFrom: mongoose.mongo.ChangeStreamOptions | undefined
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

function handleDisconnect(current: FaanJyutEventStream, err?: any) {
  if (stream !== current) return
  stream = undefined
  void current.close().catch(() => {})

  if (err && isChangeStreamUnsupportedError(err)) {
    changeStreamUnsupported = true
    console.error('[faanjyut/events] MongoDB deployment does not support change streams (40573); real-time events disabled')
    return
  }

  if (err && isResumeTokenInvalidError(err)) {
    resumeFrom = undefined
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

async function consumeEvents(current: FaanJyutEventStream) {
  try {
    for await (const change of current) {
      if (stream !== current) return
      if (change.operationType === 'invalidate') {
        resumeFrom = { startAfter: change._id }
        break
      }
      if (change.operationType !== 'insert') continue
      resumeFrom = { resumeAfter: change._id }
      if (needsReconnectNotice) {
        needsReconnectNotice = false
        emitter.emit('event', { type: 'reconnect', payload: {} })
      }
      retryAttempt = 0
      emitter.emit('event', {
        type: change.fullDocument.type,
        payload: change.fullDocument.payload,
      })
    }
    handleDisconnect(current)
  } catch (error) {
    handleDisconnect(current, error)
  }
}

function watchEvents() {
  if (stream || changeStreamUnsupported || !emitter.listenerCount('event')) return
  const db = mongoose.connection.db
  if (!db) {
    scheduleReconnect()
    return
  }
  stream = db
    .collection<{ type: unknown; payload: unknown }>('faanjyut_events')
    .watch([{ $match: { operationType: { $in: ['insert', 'invalidate'] } } }], resumeFrom)
  void consumeEvents(stream)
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
      void current?.close().catch(() => {})
    }
  }
}
