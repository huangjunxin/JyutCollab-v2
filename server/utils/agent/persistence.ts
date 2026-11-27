import { nanoid } from 'nanoid'
import mongoose from 'mongoose'
import type { AgentChatMessage } from '../../../shared/agent'
import { AgentAuditEvent, type AgentAuditEventType } from '../AgentAuditEvent'
import { AgentConversation } from '../AgentConversation'
import { AgentMessage } from '../AgentMessage'
import { connectDB } from '../db'
import type { AgentRunnerHistoryMessage } from './core/runner'
import { redactAgentPayload } from './tools/serializers'

export interface EnsureAgentConversationInput {
  actorId: string
  channel?: 'web' | 'telegram' | 'feishu' | 'qq' | 'mcp'
  conversationId?: string
  route?: string
  title?: string
}

export interface AgentAuditInput {
  conversationId?: string
  messageId?: string
  requestId?: string
  actorId: string
  eventType: AgentAuditEventType
  toolName?: string
  risk?: string
  input?: unknown
  outputSummary?: string
  output?: unknown
  blockedReason?: string
  metadata?: unknown
}

const DEFAULT_CONVERSATION_TITLE = '新對話'
const conversationLocks = new Map<string, Promise<unknown>>()

export async function withConversationLock<T>(conversationId: string, task: () => Promise<T>): Promise<T> {
  const previous = conversationLocks.get(conversationId) || Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const tail = previous.then(() => gate, () => gate)
  conversationLocks.set(conversationId, tail)

  try {
    await previous.catch(() => undefined)
    return await task()
  } finally {
    release()
    if (conversationLocks.get(conversationId) === tail) {
      conversationLocks.delete(conversationId)
    }
  }
}

function makeTitle(message?: string) {
  const trimmed = (message || '').trim().replace(/\s+/g, ' ')
  if (!trimmed) return DEFAULT_CONVERSATION_TITLE
  return trimmed.length > 28 ? `${trimmed.slice(0, 28)}…` : trimmed
}

export function serializeAgentMessage(message: any): AgentChatMessage {
  return {
    id: String(message._id || message.id),
    role: message.role,
    content: message.content || '',
    createdAt: new Date(message.createdAt || Date.now()).toISOString(),
    toolCall: message.toolCall,
    toolCalls: Array.isArray(message.toolCalls) ? message.toolCalls : undefined,
    localAction: message.localAction,
    localActions: Array.isArray(message.localActions) ? message.localActions : undefined,
    confirmation: message.confirmation
  }
}

export function isValidAgentConversationId(id?: string) {
  return Boolean(id && mongoose.Types.ObjectId.isValid(id))
}

function stringifyToolContext(toolCall: any) {
  if (!toolCall?.name && !toolCall?.summary) return ''
  return JSON.stringify({
    tool: toolCall.name,
    summary: toolCall.summary,
    warnings: toolCall.warnings,
    nextAction: toolCall.nextAction
  })
}

export async function loadAgentHistory(conversationId: string, ownerId: string): Promise<AgentRunnerHistoryMessage[]> {
  await connectDB()
  const records = await AgentMessage.find({ conversationId, ownerId })
    .sort({ createdAt: -1 })
    .limit(20)
    .lean()

  const selectedNewestFirst: AgentRunnerHistoryMessage[] = []
  let totalChars = 0

  for (const message of records) {
    if (message.role !== 'user' && message.role !== 'assistant') continue
    const toolEntries = Array.isArray(message.toolCalls) && message.toolCalls.length
      ? message.toolCalls
      : message.toolCall
        ? [message.toolCall]
        : []
    const toolContext = message.role === 'assistant'
      ? toolEntries.map(stringifyToolContext).filter(Boolean).join('\n')
      : ''
    const content = [message.content, toolContext ? `工具摘要：${toolContext}` : ''].filter(Boolean).join('\n').trim()
    if (!content) continue
    const clipped = content.length > 1200 ? `${content.slice(0, 1200)}…` : content
    if (totalChars + clipped.length > 8000 && selectedNewestFirst.length > 0) break
    totalChars += clipped.length
    selectedNewestFirst.push({ role: message.role, content: clipped })
  }

  return selectedNewestFirst.reverse()
}

export async function ensureAgentConversation(input: EnsureAgentConversationInput) {
  await connectDB()
  if (input.conversationId) {
    if (!isValidAgentConversationId(input.conversationId)) {
      throw createError({ statusCode: 404, message: '對話不存在或無權訪問' })
    }
    const existing = await AgentConversation.findOne({ _id: input.conversationId, ownerId: input.actorId, archivedAt: { $exists: false } })
    if (!existing) throw createError({ statusCode: 404, message: '對話不存在或無權訪問' })
    return existing
  }

  const conversation = await AgentConversation.create({
    ownerId: input.actorId,
    channel: input.channel || 'web',
    title: makeTitle(input.title),
    lastMessageAt: new Date(),
    messageCount: 0,
    metadata: input.route ? { route: input.route } : undefined
  })
  await recordAgentAuditEvent({
    conversationId: conversation._id.toString(),
    actorId: input.actorId,
    eventType: 'conversation_created',
    metadata: { channel: input.channel || 'web', route: input.route }
  })
  return conversation
}

export async function saveAgentMessage(input: {
  conversationId: string
  ownerId: string
  requestId?: string
  role: 'user' | 'assistant' | 'tool'
  content: string
  toolCall?: unknown
  toolCalls?: unknown[]
  confirmation?: unknown
  localAction?: unknown
  localActions?: unknown[]
  metadata?: unknown
}) {
  await connectDB()
  const message = await AgentMessage.create({
    conversationId: input.conversationId,
    ownerId: input.ownerId,
    requestId: input.requestId,
    role: input.role,
    content: input.content,
    toolCall: redactAgentPayload(input.toolCall),
    toolCalls: input.toolCalls?.length ? redactAgentPayload(input.toolCalls) as unknown[] : undefined,
    confirmation: redactAgentPayload(input.confirmation),
    localAction: redactAgentPayload(input.localAction),
    localActions: input.localActions?.length ? redactAgentPayload(input.localActions) as unknown[] : undefined,
    metadata: redactAgentPayload(input.metadata)
  })

  await AgentConversation.updateOne(
    { _id: input.conversationId, ownerId: input.ownerId },
    {
      $inc: { messageCount: 1 },
      $set: {
        lastMessageAt: message.createdAt,
        lastSummary: input.content.slice(0, 160)
      }
    }
  )

  if (input.role === 'user') {
    await AgentConversation.updateOne(
      {
        _id: input.conversationId,
        ownerId: input.ownerId,
        $or: [{ title: DEFAULT_CONVERSATION_TITLE }, { messageCount: { $lte: 1 } }]
      },
      { $set: { title: makeTitle(input.content) } }
    )
  }

  return message
}

export async function updateAgentMessageConfirmationStatus(input: {
  conversationId?: string
  ownerId: string
  confirmationId: string
  status: 'accepted' | 'rejected' | 'expired' | 'failed'
}, session?: mongoose.ClientSession) {
  await connectDB()
  const filter: Record<string, unknown> = {
    ownerId: input.ownerId,
    'confirmation.id': input.confirmationId
  }
  if (input.conversationId) filter.conversationId = input.conversationId
  await AgentMessage.updateMany(filter, { $set: { 'confirmation.status': input.status } }, { session })
}

export async function saveAgentMessages(input: {
  conversationId: string
  ownerId: string
  requestId?: string
  messages: AgentChatMessage[]
}) {
  const saved = []
  for (const message of input.messages) {
    const savedMessage = await saveAgentMessage({
      conversationId: input.conversationId,
      ownerId: input.ownerId,
      requestId: input.requestId,
      role: message.role,
      content: message.content,
      toolCall: message.toolCall,
      toolCalls: message.toolCalls,
      confirmation: message.confirmation,
      localAction: message.localAction,
      localActions: message.localActions
    })
    saved.push(savedMessage)
    if (message.role === 'assistant') {
      await recordAgentAuditEvent({
        conversationId: input.conversationId,
        messageId: savedMessage._id.toString(),
        requestId: input.requestId,
        actorId: input.ownerId,
        eventType: 'assistant_message',
        outputSummary: message.content,
        output: {
          toolCall: message.toolCall,
          confirmation: message.confirmation,
          localAction: message.localAction
        }
      })
    }
    if (message.role === 'tool') {
      await recordAgentAuditEvent({
        conversationId: input.conversationId,
        messageId: savedMessage._id.toString(),
        requestId: input.requestId,
        actorId: input.ownerId,
        eventType: 'tool_call_result',
        toolName: message.toolCall?.name,
        risk: message.toolCall?.risk,
        outputSummary: message.toolCall?.summary || message.content,
        output: message.toolCall
      })
    }
  }
  return saved
}

export async function recordAgentAuditEvent(input: AgentAuditInput, session?: mongoose.ClientSession) {
  await connectDB()
  return new AgentAuditEvent({
    conversationId: input.conversationId,
    messageId: input.messageId,
    requestId: input.requestId,
    actorId: input.actorId,
    eventType: input.eventType,
    toolName: input.toolName,
    risk: input.risk,
    inputRedacted: redactAgentPayload(input.input),
    outputSummary: input.outputSummary,
    outputRedacted: redactAgentPayload(input.output),
    blockedReason: input.blockedReason,
    metadata: redactAgentPayload(input.metadata)
  }).save({ session })
}

export function createAgentRequestId() {
  return nanoid(16)
}
