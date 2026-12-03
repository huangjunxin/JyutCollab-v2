import { z } from 'zod'
import { AgentConfirmation } from '../../../utils/AgentConfirmation'
import { connectDB } from '../../../utils/db'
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

    const assistantMessage = {
      id: crypto.randomUUID(),
      role: 'assistant' as const,
      content: result.message,
      createdAt: new Date().toISOString(),
      ...(result.toolCall ? { toolCall: result.toolCall } : {})
    }
    let targetConvId = result.conversationId || conversationId
    try {
      const conversation = await ensureAgentConversation({
        actorId: actor.id,
        channel: 'web',
        conversationId: targetConvId,
        route: parsed.data.route
      })
      targetConvId = conversation._id.toString()
      const savedMessages = await saveAgentMessages({
        conversationId: targetConvId,
        ownerId: actor.id,
        requestId,
        messages: [{
          id: crypto.randomUUID(),
          role: 'user',
          content: parsed.data.confirmed ? '確認執行操作' : '取消操作',
          createdAt: new Date().toISOString()
        }, assistantMessage]
      })
      await recordAgentAuditEvent({
        conversationId: targetConvId,
        messageId: savedMessages[0]?._id.toString(),
        requestId,
        actorId: actor.id,
        eventType: 'user_message',
        metadata: { route: parsed.data.route, confirmationId, confirmed: parsed.data.confirmed }
      })
    } catch (error) {
      console.error('[agent/confirmations] 保存對話紀錄失敗:', error)
    }

    return {
      ok: result.ok,
      confirmationId,
      confirmationStatus: result.status,
      conversationId: targetConvId,
      messages: [assistantMessage]
    }
  }

  await connectDB()
  const confirmation = await AgentConfirmation.findOne({ confirmationId, actorId: actor.id }).select('conversationId').lean()
  const targetConversationId = confirmation?.conversationId || parsed.data.conversationId
  if (targetConversationId) {
    const conversation = await ensureAgentConversation({ actorId: actor.id, conversationId: targetConversationId })
    const id = conversation._id.toString()
    return withConversationLock(id, () => runResolution(id))
  }
  return runResolution(undefined)
})
