import { createEventStream } from 'h3'
import { subscribeFaanjyutEvents } from '../../utils/faanjyut/events'

export default defineEventHandler(async (event) => {
  if (!event.context.auth)
    throw createError({ statusCode: 401, message: '請先登錄' })
  await connectDB()
  const stream = createEventStream(event)
  let closed = false

  const cleanup = () => {
    if (closed) return
    closed = true
    clearInterval(heartbeat)
    unsubscribe()
  }

  const safePush = (payload: unknown) => {
    if (closed) return
    void stream.push(JSON.stringify(payload)).catch(() => {
      cleanup()
      void stream.close().catch(() => {})
    })
  }

  const unsubscribe = subscribeFaanjyutEvents((message) => {
    safePush(message)
  })

  const ping = () => safePush({ type: 'heartbeat' })
  const heartbeat = setInterval(ping, 15000)

  stream.onClosed(cleanup)
  ping()
  return stream.send()
})
