import { z } from 'zod'
import { createDefaultAgentToolRegistry, runAgent, type ConfirmationRequest } from '../../utils/agent'
import {
  createAgentRequestId,
  ensureAgentConversation,
  loadAgentHistory,
  recordAgentAuditEvent,
  saveAgentMessage,
  withConversationLock
} from '../../utils/agent/persistence'

const StreamChatSchema = z.object({
  message: z.string().trim().min(1, '訊息不能為空').max(2000),
  route: z.string().trim().max(500).optional(),
  conversationId: z.string().optional(),
  pageContext: z.record(z.string(), z.unknown()).optional()
})

function toolResultPayload(toolCall: Awaited<ReturnType<typeof runAgent>>['toolCalls'][number]) {
  return {
    name: toolCall.name,
    risk: toolCall.risk,
    summary: toolCall.result.summary,
    data: toolCall.result.data,
    warnings: toolCall.result.warnings,
    nextAction: toolCall.result.nextAction
  }
}

function toSafeStreamErrorMessage(error: any): string {
  const statusCode = Number(error?.statusCode || error?.status)
  if (statusCode === 401) return '請先登錄後再試。'
  if (statusCode === 403) return '你沒有權限執行此操作。'
  if (statusCode === 429) return '請求過於頻繁，請稍後再試。'
  return 'AI 助手暫時無法回應，請稍後再試。'
}

export default defineEventHandler(async (event) => {
  if (!event.context.auth) {
    throw createError({ statusCode: 401, message: '請先登錄後使用 AI 助手' })
  }

  const parsed = StreamChatSchema.safeParse(await readBody(event))
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      message: parsed.error.issues[0]?.message || '助手請求格式無效'
    })
  }

  const requestData = parsed.data
  const encoder = new TextEncoder()
  const actor = event.context.auth
  const conversation = await ensureAgentConversation({
    actorId: actor.id,
    channel: 'web',
    conversationId: requestData.conversationId,
    route: requestData.route,
    title: requestData.message
  })
  const conversationId = conversation._id.toString()
  const requestId = createAgentRequestId()

  let statusTimer: NodeJS.Timeout | undefined
  let timeoutTimer: NodeJS.Timeout | undefined
  let closed = false
  let abortedByTimeout = false
  const abortController = new AbortController()

  function clearStatusTimer() {
    if (statusTimer) {
      clearInterval(statusTimer)
      statusTimer = undefined
    }
  }

  function clearAllTimers() {
    clearStatusTimer()
    if (timeoutTimer) {
      clearTimeout(timeoutTimer)
      timeoutTimer = undefined
    }
  }

  function abortRun(reason: string) {
    clearAllTimers()
    if (!abortController.signal.aborted) {
      abortController.abort(new Error(reason))
    }
  }

  const onResClose = () => {
    if (!event.node.res.writableEnded) {
      closed = true
      abortRun('client_disconnected')
    }
  }
  event.node.res.on('close', onResClose)

  const stream = new ReadableStream({
    start(controller) {
      function safeClose() {
        clearAllTimers()
        event.node.res.off('close', onResClose)
        if (closed) return
        closed = true
        try {
          controller.close()
        } catch {
          // Stream already closed by client/runtime
        }
      }

      function send(type: string, payload: Record<string, unknown> = {}) {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(`event: ${type}\ndata: ${JSON.stringify({ conversationId, requestId, ...payload })}\n\n`))
        } catch {
          closed = true
          abortRun('stream_enqueue_failed')
        }
      }

      async function run() {
        try {
          send('STATUS_UPDATE', { label: '正在等待對話中其他請求完成' })
          statusTimer = setInterval(() => send('STATUS_UPDATE', { label: '正在等待對話中其他請求完成' }), 3000)
          await withConversationLock(conversationId, async (signal) => {
            clearStatusTimer()
            if (signal.aborted) return

            const history = await loadAgentHistory(conversationId, actor.id)
            const userMessage = await saveAgentMessage({
              conversationId,
              ownerId: actor.id,
              requestId,
              role: 'user',
              content: requestData.message,
              metadata: { route: requestData.route }
            })
            await recordAgentAuditEvent({
              conversationId,
              messageId: userMessage._id.toString(),
              requestId,
              actorId: actor.id,
              eventType: 'user_message',
              metadata: { route: requestData.route }
            })

            let textStarted = false
            send('STATUS_UPDATE', { label: '已連接 AI 助手，等待模型回應' })
            statusTimer = setInterval(() => {
              send('STATUS_UPDATE', { label: '模型仍在處理，尚未返回第一個輸出片段' })
            }, 3000)
            timeoutTimer = setTimeout(() => {
              abortedByTimeout = true
              send('ERROR', { message: 'AI 助手等待模型回應逾時，請稍後再試。' })
              abortRun('stream_timeout')
              safeClose()
            }, 90_000)

            let toolCallCount = 0
            let assistantContent = ''
            const recordedToolCalls: ReturnType<typeof toolResultPayload>[] = []
            const recordedLocalActions: Record<string, unknown>[] = []
            let pendingConfirmation: ConfirmationRequest | undefined

            const result = await runAgent({
              message: requestData.message,
              route: requestData.route,
              actor,
              channel: 'web',
              conversationId,
              requestId,
              registry: createDefaultAgentToolRegistry(),
              history,
              pageContext: requestData.pageContext as Record<string, unknown> | undefined,
              signal,
              async onTextStart() {
                clearStatusTimer()
                if (!textStarted) {
                  textStarted = true
                  send('TEXT_MESSAGE_START', {})
                }
              },
              async onTextDelta(delta) {
                clearStatusTimer()
                if (!textStarted) {
                  textStarted = true
                  send('TEXT_MESSAGE_START', {})
                }
                assistantContent += delta
                send('TEXT_MESSAGE_CONTENT', { content: delta })
              },
              async onToolCallDelta(delta) {
                clearStatusTimer()
                send('TOOL_CALL_DELTA', delta as unknown as Record<string, unknown>)
              },
              async onToolCallStart(toolCall) {
                clearStatusTimer()
                toolCallCount += 1
                await recordAgentAuditEvent({
                  conversationId,
                  requestId,
                  actorId: actor.id,
                  eventType: 'tool_call_started',
                  toolName: toolCall.name,
                  input: toolCall.input
                })
                send('TOOL_CALL_START', toolCall as unknown as Record<string, unknown>)
              },
              async onToolResult(toolCall) {
                const payload = toolResultPayload(toolCall)
                recordedToolCalls.push(payload)
                const localAction = (toolCall.result.data as any)?.action
                if (localAction) recordedLocalActions.push(localAction)
                await recordAgentAuditEvent({
                  conversationId,
                  requestId,
                  actorId: actor.id,
                  eventType: toolCall.result.ok ? 'tool_call_result' : 'blocked_action',
                  toolName: toolCall.name,
                  risk: toolCall.risk,
                  input: toolCall.input,
                  outputSummary: toolCall.result.summary,
                  output: toolCall.result.data,
                  blockedReason: toolCall.result.ok ? undefined : toolCall.result.warnings?.join('；')
                })
                send('TOOL_CALL_RESULT', { toolCall: payload, localAction })
              },
              async onConfirmationRequired(confirmation) {
                clearStatusTimer()
                pendingConfirmation = confirmation
                send('CONFIRMATION_REQUIRED', { confirmation })
              }
            })

            clearAllTimers()
            if (signal.aborted) return

            if (!pendingConfirmation && result.confirmation) {
              pendingConfirmation = result.confirmation
              send('CONFIRMATION_REQUIRED', { confirmation: pendingConfirmation })
            }

            if (!result.content && result.toolCalls.length) {
              if (!textStarted) {
                textStarted = true
                send('TEXT_MESSAGE_START', {})
              }
              const fallbackContent = result.toolCalls.at(-1)?.result.summary || ''
              assistantContent += fallbackContent
              send('TEXT_MESSAGE_CONTENT', { content: fallbackContent })
            } else if (result.content && !textStarted) {
              textStarted = true
              assistantContent += result.content
              send('TEXT_MESSAGE_START', {})
              send('TEXT_MESSAGE_CONTENT', { content: result.content })
            }

            const finalContent = assistantContent || result.content || ''
            const lastToolCall = recordedToolCalls.at(-1)
            const lastLocalAction = recordedLocalActions.at(-1)

            const assistantMessage = await saveAgentMessage({
              conversationId,
              ownerId: actor.id,
              requestId,
              role: 'assistant',
              content: finalContent,
              toolCall: lastToolCall,
              toolCalls: recordedToolCalls.length ? recordedToolCalls : undefined,
              localAction: lastLocalAction,
              localActions: recordedLocalActions.length ? recordedLocalActions : undefined,
              confirmation: pendingConfirmation
            })
            await recordAgentAuditEvent({
              conversationId,
              messageId: assistantMessage._id.toString(),
              requestId,
              actorId: actor.id,
              eventType: 'assistant_message',
              outputSummary: finalContent
            })
            send('DONE', { toolCallCount })
          }, abortController.signal)
        } catch (error: any) {
          if (abortController.signal.aborted && !abortedByTimeout) {
            return
          }
          console.error('[Agent Stream Error]', error)
          await recordAgentAuditEvent({
            conversationId,
            requestId,
            actorId: actor.id,
            eventType: 'model_error',
            blockedReason: error?.message || 'AI 助手暫時無法回應。'
          }).catch(() => undefined)
          if (!closed) {
            send('ERROR', { message: toSafeStreamErrorMessage(error) })
          }
        } finally {
          safeClose()
        }
      }

      void run()
    },
    cancel() {
      closed = true
      event.node.res.off('close', onResClose)
      abortRun('stream_cancelled')
    }
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive'
    }
  })
})
