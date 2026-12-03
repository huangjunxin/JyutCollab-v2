import { z } from 'zod'
import { createDefaultAgentToolRegistry, runAgent } from '../../utils/agent'
import {
  createAgentRequestId,
  ensureAgentConversation,
  loadAgentHistory,
  recordAgentAuditEvent,
  saveAgentMessages,
  withConversationLock
} from '../../utils/agent/persistence'
import { resolveConfirmationAction } from '../../utils/agent/workflows/confirmations'

const ChatSchema = z.object({
  message: z.string().trim().max(2000).default(''),
  route: z.string().trim().max(500).optional(),
  conversationId: z.string().optional(),
  pageContext: z.record(z.string(), z.unknown()).optional(),
  confirmation: z.object({
    id: z.string(),
    confirmed: z.boolean(),
    echo: z.string().optional(),
    reason: z.string().optional()
  }).optional()
})

function buildMessage(content: string, role: 'user' | 'assistant' | 'tool' = 'assistant', extra: Record<string, unknown> = {}) {
  return {
    id: crypto.randomUUID(),
    role,
    content,
    createdAt: new Date().toISOString(),
    ...extra
  }
}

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

function agentProgress(toolCalls: Awaited<ReturnType<typeof runAgent>>['toolCalls']) {
  return [
    { label: '理解你的請求', status: 'completed' as const },
    { label: toolCalls.length ? `已調用 ${toolCalls.map(call => call.name).join('、')}` : '未需調用工具', status: 'completed' as const },
    { label: '整理回覆', status: 'completed' as const }
  ]
}

export default defineEventHandler(async (event) => {
  if (!event.context.auth) {
    throw createError({ statusCode: 401, message: '請先登錄後使用 AI Agent' })
  }

  const parsed = ChatSchema.safeParse(await readBody(event))
  if (!parsed.success) {
    throw createError({ statusCode: 400, message: 'Agent 請求格式無效' })
  }

  const actor = event.context.auth
  const { message: userMessage, confirmation } = parsed.data

  if (!confirmation && !userMessage.trim()) {
    throw createError({ statusCode: 400, message: '訊息不能為空' })
  }

  const conversation = await ensureAgentConversation({
    actorId: actor.id,
    channel: 'web',
    conversationId: parsed.data.conversationId,
    route: parsed.data.route,
    title: userMessage
  })
  const conversationId = conversation._id.toString()
  const requestId = createAgentRequestId()

  return withConversationLock(conversationId, async (signal) => {
    const history = confirmation ? undefined : await loadAgentHistory(conversationId, actor.id)
    const persistResponse = async (messages: ReturnType<typeof buildMessage>[], extra: Record<string, unknown> = {}) => {
      await saveAgentMessages({ conversationId, ownerId: actor.id, requestId, messages: messages as any })
      return { conversationId, messages, ...extra }
    }

    if (userMessage.trim()) {
      const savedUserMessages = await saveAgentMessages({
        conversationId,
        ownerId: actor.id,
        requestId,
        messages: [buildMessage(userMessage, 'user') as any]
      })
      await recordAgentAuditEvent({
        conversationId,
        messageId: savedUserMessages[0]?._id.toString(),
        requestId,
        actorId: actor.id,
        eventType: 'user_message',
        metadata: { route: parsed.data.route, confirmation: Boolean(confirmation) }
      })
    }

    if (confirmation) {
      const resolved = await resolveConfirmationAction({
        confirmationId: confirmation.id,
        confirmed: confirmation.confirmed,
        echo: confirmation.echo,
        reason: confirmation.reason,
        actor,
        conversationId,
        requestId
      })
      const messages = [buildMessage(resolved.message, 'assistant', resolved.toolCall ? { toolCall: resolved.toolCall } : {})]
      const extra = { confirmationStatus: resolved.status }
      try {
        return await persistResponse(messages, extra)
      } catch (error) {
        console.error('[agent/chat] 保存確認回應失敗:', error)
        return { conversationId, messages, ...extra }
      }
    }

    const agentResult = await runAgent({
      message: userMessage.trim(),
      route: parsed.data.route,
      actor,
      channel: 'web',
      conversationId,
      requestId,
      signal,
      history,
      pageContext: parsed.data.pageContext as Record<string, unknown> | undefined,
      registry: createDefaultAgentToolRegistry()
    })

    for (const toolCall of agentResult.toolCalls) {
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
    }

    const toolCallPayloads = agentResult.toolCalls.map(toolResultPayload)
    const localActions = agentResult.toolCalls
      .map(call => (call.result.data as any)?.action)
      .filter(Boolean)

    return persistResponse([buildMessage(agentResult.content, 'assistant', {
      progress: agentProgress(agentResult.toolCalls),
      localAction: localActions.at(-1),
      localActions: localActions.length ? localActions : undefined,
      toolCall: toolCallPayloads.at(-1),
      toolCalls: toolCallPayloads.length ? toolCallPayloads : undefined,
      confirmation: agentResult.confirmation
    })])
  })
})
