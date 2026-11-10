import { EventEmitter } from 'node:events'
import mongoose from 'mongoose'

const emitter = new EventEmitter()
emitter.setMaxListeners(0)
let stream: any
let reconnect: ReturnType<typeof setTimeout> | undefined

function watchEvents() {
  if (stream || !emitter.listenerCount('event')) return
  stream = mongoose.connection
    .db!.collection('faanjyut_events')
    .watch([{ $match: { operationType: 'insert' } }])
  stream.on('change', (change: any) =>
    emitter.emit('event', {
      type: change.fullDocument.type,
      payload: change.fullDocument.payload,
    }),
  )
  stream.on('error', () => {
    void stream?.close()
    stream = undefined
    emitter.emit('event', { type: 'reconnect', payload: {} })
    if (emitter.listenerCount('event'))
      reconnect = setTimeout(watchEvents, 1000)
  })
}
export function subscribeFaanjyutEvents(listener: (event: unknown) => void) {
  emitter.on('event', listener)
  watchEvents()
  return () => {
    emitter.off('event', listener)
    if (!emitter.listenerCount('event')) {
      if (reconnect) clearTimeout(reconnect)
      void stream?.close()
      stream = undefined
    }
  }
}
