import { z } from 'zod'
import {
  createAgentRequestId,
  ensureAgentConversation,
  recordAgentAuditEvent,
  saveAgentMessages,
  withConversationLock
} from '../../../utils/agent/persistence'
import { resolveConfirmationAction } from '../../../utils/agent/workflows/confirmations'

const ConfirmBodySchema = z.object({
  confirmed: z.boolean(),
  echo: z.string().trim().max(200).optional(),
  reason: z.string().trim().max(500).optional(),
  conversationId: z.string().optional(),
  route: z.string().trim().max(500).optional()
})

export default defineEventHandler(async (event) => {
  if (!event.context.auth) {
    throw createError({ statusCode: 401, message: '請先登錄後使用 AI 助手' })
  }

  const confirmationId = getRouterParam(event, 'id')
  if (!confirmationId) {
    throw createError({ statusCode: 400, message: '缺少確認 ID' })
  }

  const parsed = ConfirmBodySchema.safeParse(await readBody(event))
  if (!parsed.success) {
    throw createError({ statusCode: 400, message: '確認請求格式無效' })
  }

  const actor = event.context.auth
  const requestId = createAgentRequestId()

  const runResolution = async (conversationId?: string) => {
    const result = await resolveConfirmationAction({
      confirmationId,
      confirmed: parsed.data.confirmed,
      echo: parsed.data.echo,
      reason: parsed.data.reason,
      actor,
      conversationId,
      requestId
    })

    const effectiveConversationId = result.conversationId || conversationId
    const conversation = await ensureAgentConversation({
      actorId: actor.id,
      channel: 'web',
      conversationId: effectiveConversationId,
      route: parsed.data.route
    })
    const targetConvId = conversation._id.toString()

    const userText = parsed.data.confirmed ? '確認執行操作' : '取消操作'
    const savedUser = await saveAgentMessages({
      conversationId: targetConvId,
      ownerId: actor.id,
      requestId,
      messages: [{
        id: crypto.randomUUID(),
        role: 'user',
        content: userText,
        createdAt: new Date().toISOString()
      }]
    })
    await recordAgentAuditEvent({
      conversationId: targetConvId,
      messageId: savedUser[0]?._id.toString(),
      requestId,
      actorId: actor.id,
      eventType: 'user_message',
      metadata: { route: parsed.data.route, confirmationId, confirmed: parsed.data.confirmed }
    })

    const assistantMessage = {
      id: crypto.randomUUID(),
      role: 'assistant' as const,
      content: result.message,
      createdAt: new Date().toISOString(),
      ...(result.toolCall ? { toolCall: result.toolCall } : {})
    }
    await saveAgentMessages({
      conversationId: targetConvId,
      ownerId: actor.id,
      requestId,
      messages: [assistantMessage]
    })

    return {
      ok: result.ok,
      confirmationId,
      confirmationStatus: result.status,
      conversationId: targetConvId,
      messages: [assistantMessage]
    }
  }

  if (parsed.data.conversationId) {
    return withConversationLock(parsed.data.conversationId, () => runResolution(parsed.data.conversationId))
  }
  return runResolution(undefined)
})
