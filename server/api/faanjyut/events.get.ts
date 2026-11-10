import { createEventStream } from 'h3'
import { subscribeFaanjyutEvents } from '../../utils/faanjyut/events'
export default defineEventHandler(async (event) => {
  if (!event.context.auth)
    throw createError({ statusCode: 401, message: '請先登錄' })
  await connectDB()
  const stream = createEventStream(event)
  const unsubscribe = subscribeFaanjyutEvents((message) => {
    void stream.push(JSON.stringify(message))
  })
  const heartbeat = setInterval(() => {
    void stream.push(JSON.stringify({ type: 'heartbeat', payload: {} }))
  }, 15000)
  stream.onClosed(() => {
    clearInterval(heartbeat)
    unsubscribe()
  })
  return stream.send()
})
