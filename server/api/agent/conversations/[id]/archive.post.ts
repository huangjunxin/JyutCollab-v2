import { AgentConversation } from '../../../../utils/AgentConversation'
import { isValidAgentConversationId, recordAgentAuditEvent } from '../../../../utils/agent/persistence'
import { connectDB } from '../../../../utils/db'

export default defineEventHandler(async (event) => {
  if (!event.context.auth) {
    throw createError({ statusCode: 401, message: '請先登錄後封存 AI 對話' })
  }

  const id = getRouterParam(event, 'id')
  if (!isValidAgentConversationId(id)) {
    throw createError({ statusCode: 404, message: '對話不存在或無權訪問' })
  }
  await connectDB()

  const archived = await AgentConversation.findOneAndUpdate(
    { _id: id, ownerId: event.context.auth.id, archivedAt: { $exists: false } },
    { $set: { archivedAt: new Date() } },
    { returnDocument: 'after' }
  ).lean()

  if (archived) {
    await recordAgentAuditEvent({
      conversationId: archived._id.toString(),
      actorId: event.context.auth.id,
      eventType: 'conversation_archived',
      metadata: { title: archived.title }
    })
    return { ok: true }
  }

  const existing = await AgentConversation.findOne({ _id: id, ownerId: event.context.auth.id }).select('_id archivedAt').lean()
  if (!existing) {
    throw createError({ statusCode: 404, message: '對話不存在或無權訪問' })
  }

  return { ok: true, alreadyArchived: true }
})
