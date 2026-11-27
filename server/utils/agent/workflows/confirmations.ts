import { nanoid } from 'nanoid'
import { z } from 'zod'
import { DIALECT_IDS } from '../../../../shared/dialects'
import { AgentConfirmation, type AgentConfirmationAction } from '../../AgentConfirmation'
import { canContributeToDialect, canReviewDialect } from '../../auth'
import { connectDB } from '../../db'
import { EditHistory } from '../../EditHistory'
import { Entry } from '../../Entry'
import { assertNotFaanJyutEntry } from '../../faanjyut/intercept'
import { createNotificationSafely, getEntryNotificationRecipients } from '../../Notification'
import { convertToHongKongTraditional } from '../../textConversion'
import { User } from '../../User'
import type { AgentActor, AgentChannel, ConfirmationRequest, ConfirmationTarget, ToolRisk } from '../core/contracts'
import { recordAgentAuditEvent, updateAgentMessageConfirmationStatus } from '../persistence'
import { buildConfirmationRequest, confirmationMatches, isConfirmationExpired } from '../policies/confirmation'

export const DraftPayloadSchema = z.object({
  headword: z.string().trim().min(1),
  dialect: z.enum(DIALECT_IDS as unknown as [string, ...string[]]),
  definition: z.string().trim().min(1).default('待補充'),
  jyutping: z.array(z.string().trim()).default([]),
  register: z.enum(['口語', '書面', '粗俗', '文雅', '中性']).optional()
})

export type DraftPayload = z.infer<typeof DraftPayloadSchema>

export interface CreatePendingConfirmationInput {
  action: AgentConfirmationAction
  risk: Extract<ToolRisk, 'draft_write' | 'editorial' | 'destructive' | 'admin'>
  actorId: string
  channel: AgentChannel
  conversationId?: string
  requestId?: string
  target: ConfirmationTarget
  requiredEcho?: string
  summary: string
  consequences: string[]
  payload: Record<string, unknown>
  ttlMs?: number
}

export interface ResolveConfirmationInput {
  confirmationId: string
  confirmed: boolean
  echo?: string
  reason?: string
  actor: AgentActor
  conversationId?: string
  requestId: string
}

export interface ResolveConfirmationResult {
  ok: boolean
  status: 'pending' | 'accepted' | 'rejected' | 'expired' | 'failed'
  conversationId?: string
  message: string
  toolCall?: {
    name: string
    risk: string
    summary: string
    data?: unknown
    warnings?: string[]
    nextAction?: string
  }
}

function toSnapshot(doc: { toObject: () => unknown }): Record<string, unknown> {
  return doc.toObject() as Record<string, unknown>
}

export async function findEntryByAgentId(entryId: string) {
  const conditions: Record<string, unknown>[] = [{ id: entryId }]
  if (/^[a-f\d]{24}$/i.test(entryId)) conditions.push({ _id: entryId })
  return Entry.findOne({ $or: conditions })
}

export async function createPendingConfirmation(input: CreatePendingConfirmationInput): Promise<ConfirmationRequest> {
  await connectDB()
  const request = buildConfirmationRequest({
    action: input.action,
    risk: input.risk,
    actorId: input.actorId,
    channel: input.channel,
    target: input.target,
    requiredEcho: input.requiredEcho,
    summary: input.summary,
    consequences: input.consequences,
    ttlMs: input.ttlMs
  })

  await AgentConfirmation.create({
    confirmationId: request.id,
    conversationId: input.conversationId,
    requestId: input.requestId,
    actorId: input.actorId,
    channel: input.channel,
    action: input.action,
    risk: input.risk,
    target: input.target,
    requiredEcho: input.requiredEcho,
    summary: input.summary,
    consequences: input.consequences,
    payload: input.payload,
    status: 'pending',
    expiresAt: new Date(request.expiresAt)
  })

  await recordAgentAuditEvent({
    conversationId: input.conversationId,
    requestId: input.requestId,
    actorId: input.actorId,
    eventType: 'confirmation_requested',
    risk: request.risk,
    input: {
      id: request.id,
      action: request.action,
      target: request.target,
      summary: request.summary
    },
    metadata: { action: request.action }
  })

  return request
}

async function executeCreateDraft(rawDraft: unknown, actor: AgentActor): Promise<{ message: string }> {
  const parsed = DraftPayloadSchema.safeParse(rawDraft)
  if (!parsed.success) {
    throw createError({ statusCode: 400, message: '草稿參數格式無效' })
  }
  const draft = parsed.data

  await connectDB()
  const freshUser = await User.findById(actor.id).select('role isActive dialectPermissions').lean()
  if (!freshUser || freshUser.isActive === false) {
    throw createError({ statusCode: 403, message: '無法確認用戶權限' })
  }

  const auth = {
    ...actor,
    role: freshUser.role,
    dialectPermissions: (freshUser.dialectPermissions || []) as Array<{ dialectName: string, role: string }>
  }
  if (!canContributeToDialect(auth as any, draft.dialect)) {
    throw createError({ statusCode: 403, message: '你沒有權限為此方言建立草稿' })
  }

  const displayText = convertToHongKongTraditional(draft.headword)
  const normalizedText = convertToHongKongTraditional(displayText)
  const headwordCandidates = [...new Set([draft.headword, displayText, normalizedText].filter(Boolean))]

  const existingDuplicate = await Entry.findOne({
    'dialect.name': draft.dialect,
    $or: [
      { 'headword.display': { $in: headwordCandidates } },
      { 'headword.normalized': { $in: headwordCandidates } }
    ]
  }).select('_id').lean()

  if (existingDuplicate) {
    throw createError({ statusCode: 409, message: `草稿未建立：「${displayText}」在同方言已有重複詞條。` })
  }

  const lexemeId = nanoid(10)
  const definitionText = convertToHongKongTraditional((draft.definition || '').trim())
  const entry = await Entry.create({
    id: nanoid(12),
    lexemeId,
    headword: {
      display: displayText,
      normalized: normalizedText,
      isPlaceholder: displayText.includes('□'),
      variants: []
    },
    dialect: { name: draft.dialect as any },
    phonetic: { jyutping: draft.jyutping },
    entryType: 'word',
    senses: [{
      definition: definitionText,
      examples: []
    }],
    theme: {},
    meta: draft.register ? { register: draft.register } : {},
    status: 'draft',
    createdBy: actor.id,
    viewCount: 0,
    likeCount: 0
  })

  await EditHistory.create({
    entryId: entry._id.toString(),
    userId: actor.id,
    beforeSnapshot: {},
    afterSnapshot: toSnapshot(entry),
    changedFields: ['id', 'lexemeId', 'headword', 'dialect', 'phonetic', 'entryType', 'senses', 'theme', 'meta', 'status'],
    action: 'create',
    comment: 'Created via JyutCollab AI Agent'
  })

  return { message: `已建立草稿「${displayText}」，ID：${entry.id || entry._id.toString()}。` }
}

async function executeSubmitEntry(entryId: string, actor: AgentActor): Promise<{ message: string }> {
  await connectDB()
  const freshUser = await User.findById(actor.id).select('role isActive').lean()
  if (!freshUser || freshUser.isActive === false) {
    throw createError({ statusCode: 403, message: '無法確認用戶權限' })
  }

  const entry = await findEntryByAgentId(entryId)
  if (!entry) throw createError({ statusCode: 404, message: '詞條不存在' })

  assertNotFaanJyutEntry(entry)

  const isOwner = entry.createdBy === actor.id
  const canSubmit = isOwner || freshUser.role === 'admin' || freshUser.role === 'reviewer'
  if (!canSubmit) throw createError({ statusCode: 403, message: '無權提交此詞條' })

  if (entry.status !== 'draft' && entry.status !== 'rejected') {
    throw createError({ statusCode: 400, message: '只有草稿或已退回詞條可以送審' })
  }
  if (!entry.headword?.display?.trim()) {
    throw createError({ statusCode: 400, message: '詞條文本不能為空' })
  }
  if (!entry.senses?.length || !entry.senses[0]?.definition?.trim()) {
    throw createError({ statusCode: 400, message: '釋義不能為空' })
  }

  const beforeSnapshot = toSnapshot(entry)
  const updated = await Entry.findOneAndUpdate(
    { _id: entry._id, status: { $in: ['draft', 'rejected'] } },
    {
      $set: { status: 'pending_review', updatedBy: actor.id },
      $inc: { __v: 1 }
    } as Record<string, unknown>,
    { returnDocument: 'after' }
  )
  if (!updated) {
    throw createError({ statusCode: 409, message: '詞條狀態已變更，請重新整理' })
  }

  await EditHistory.create({
    entryId: updated._id.toString(),
    userId: actor.id,
    beforeSnapshot,
    afterSnapshot: toSnapshot(updated),
    changedFields: ['status', 'updatedBy'],
    action: 'status_change',
    comment: 'Submitted via JyutCollab AI Agent'
  })

  return { message: `已將「${updated.headword?.display || entryId}」送交審核。` }
}

async function executeReviewEntry(entryId: string, actor: AgentActor, approved: boolean, reason?: string): Promise<{ message: string }> {
  await connectDB()
  const freshUser = await User.findById(actor.id).select('role isActive dialectPermissions').lean()
  if (!freshUser || freshUser.isActive === false) {
    throw createError({ statusCode: 403, message: '無權執行審核操作' })
  }

  const entry = await findEntryByAgentId(entryId)
  if (!entry) throw createError({ statusCode: 404, message: '詞條不存在' })

  assertNotFaanJyutEntry(entry)

  const dialectPermissions = (freshUser.dialectPermissions || []) as Array<{ dialectName: string, role?: string }>
  if (!canReviewDialect({ role: freshUser.role, dialectPermissions }, entry.dialect?.name || '')) {
    throw createError({ statusCode: 403, message: '無權審核此方言詞條' })
  }

  // 雙人複核控制：非管理員審核員不可審批本人建立的詞條（與 SEC-28 保持一致）
  if (approved && freshUser.role !== 'admin' && entry.createdBy === actor.id) {
    throw createError({ statusCode: 403, message: '審核員不可審批自己建立的詞條' })
  }

  if (entry.status !== 'pending_review') {
    throw createError({ statusCode: 400, message: '只有待審核詞條可以執行此操作' })
  }

  const trimmedReason = reason?.trim()
  if (!approved && !trimmedReason) {
    throw createError({ statusCode: 400, message: '拒絕操作需要提供拒絕原因。' })
  }

  const beforeSnapshot = toSnapshot(entry)
  const updatedEntry = await Entry.findOneAndUpdate(
    { _id: entry._id, status: 'pending_review' },
    {
      $set: {
        status: approved ? 'approved' : 'rejected',
        reviewedBy: actor.id,
        reviewedAt: new Date(),
        ...(!approved ? { reviewNotes: trimmedReason } : {})
      },
      $inc: { __v: 1 }
    } as Record<string, unknown>,
    { returnDocument: 'after' }
  )
  if (!updatedEntry) throw createError({ statusCode: 409, message: '該詞條已被其他審核員處理' })

  await EditHistory.create({
    entryId: updatedEntry._id.toString(),
    userId: actor.id,
    beforeSnapshot,
    afterSnapshot: toSnapshot(updatedEntry),
    changedFields: approved ? ['status', 'reviewedBy', 'reviewedAt'] : ['status', 'reviewedBy', 'reviewedAt', 'reviewNotes'],
    action: 'status_change',
    comment: approved ? 'Approved via JyutCollab AI Agent' : `Rejected via JyutCollab AI Agent: ${trimmedReason}`
  })

  const recipients = getEntryNotificationRecipients(updatedEntry.toObject(), actor.id)
  const entryHeadword = updatedEntry.headword?.display || ''
  const entryDialect = updatedEntry.dialect?.name || ''
  if (approved) {
    await Promise.allSettled(
      recipients.map(uid =>
        createNotificationSafely({
          userId: uid,
          type: 'review_approved',
          title: '詞條已通過審核',
          message: `您的詞條「${entryHeadword}」已通過審核並發佈`,
          actionUrl: `/entries?search=${updatedEntry.id}`,
          metadata: { entryId: updatedEntry.id, headword: entryHeadword, dialect: entryDialect }
        })
      )
    )
  } else {
    await Promise.allSettled(
      recipients.map(uid =>
        createNotificationSafely({
          userId: uid,
          type: 'review_rejected',
          title: '詞條被拒絕',
          message: `您的詞條「${entryHeadword}」被拒絕：${trimmedReason}`,
          actionUrl: `/entries?search=${updatedEntry.id}`,
          metadata: { entryId: updatedEntry.id, headword: entryHeadword, dialect: entryDialect, reviewNotes: trimmedReason, reviewedBy: actor.id }
        })
      )
    )
  }

  return {
    message: approved
      ? `已通過「${updatedEntry.headword?.display || entryId}」。`
      : `已拒絕「${updatedEntry.headword?.display || entryId}」。`
  }
}

export async function resolveConfirmationAction(input: ResolveConfirmationInput): Promise<ResolveConfirmationResult> {
  await connectDB()
  const pending = await AgentConfirmation.findOne({ confirmationId: input.confirmationId }).lean()

  if (!pending) {
    await recordAgentAuditEvent({
      conversationId: input.conversationId,
      requestId: input.requestId,
      actorId: input.actor.id,
      eventType: 'confirmation_expired',
      blockedReason: 'pending confirmation missing',
      metadata: { confirmationId: input.confirmationId }
    })
    return {
      ok: false,
      status: 'expired',
      conversationId: input.conversationId,
      message: '確認已過期或不存在，請重新發起操作。'
    }
  }

  const targetConversationId = pending.conversationId || input.conversationId

  // Enforce actor ownership on BOTH confirm and cancel branches before mutating state
  if (pending.actorId !== input.actor.id) {
    await recordAgentAuditEvent({
      conversationId: input.conversationId,
      requestId: input.requestId,
      actorId: input.actor.id,
      eventType: 'confirmation_failed',
      blockedReason: 'actor mismatch',
      metadata: { confirmationId: input.confirmationId, action: pending.action }
    })
    throw createError({ statusCode: 403, message: '無權操作其他用戶的確認請求' })
  }

  if (pending.status !== 'pending') {
    const resolvedStatus = pending.status === 'processing' ? 'accepted' : pending.status
    return {
      ok: false,
      status: resolvedStatus,
      conversationId: targetConversationId,
      message: '此確認已處理，請勿重複提交。'
    }
  }

  if (isConfirmationExpired(pending.expiresAt)) {
    await AgentConfirmation.updateOne(
      { confirmationId: input.confirmationId, status: 'pending' },
      { $set: { status: 'expired', resolvedAt: new Date() } }
    )
    await updateAgentMessageConfirmationStatus({
      conversationId: targetConversationId,
      ownerId: input.actor.id,
      confirmationId: input.confirmationId,
      status: 'expired'
    })
    await recordAgentAuditEvent({
      conversationId: targetConversationId,
      requestId: input.requestId,
      actorId: input.actor.id,
      eventType: 'confirmation_expired',
      metadata: { confirmationId: input.confirmationId, action: pending.action }
    })
    return {
      ok: false,
      status: 'expired',
      conversationId: targetConversationId,
      message: '確認已過期，請重新發起操作。'
    }
  }

  if (!input.confirmed) {
    const cancelled = await AgentConfirmation.findOneAndUpdate(
      { confirmationId: input.confirmationId, actorId: input.actor.id, status: 'pending' },
      { $set: { status: 'rejected', resolvedAt: new Date(), resolutionMessage: '已取消操作。' } },
      { returnDocument: 'after' }
    ).lean()
    if (!cancelled) {
      return {
        ok: false,
        status: 'rejected',
        conversationId: targetConversationId,
        message: '此確認已處理，請勿重複提交。'
      }
    }
    await updateAgentMessageConfirmationStatus({
      conversationId: targetConversationId,
      ownerId: input.actor.id,
      confirmationId: input.confirmationId,
      status: 'rejected'
    })
    await recordAgentAuditEvent({
      conversationId: targetConversationId,
      requestId: input.requestId,
      actorId: input.actor.id,
      eventType: 'confirmation_rejected',
      metadata: { confirmationId: input.confirmationId, action: pending.action }
    })
    return {
      ok: true,
      status: 'rejected',
      conversationId: targetConversationId,
      message: '已取消操作。'
    }
  }

  // Validate confirmation match (actor, expiry, requiredEcho) before mutating state
  const requestObj: ConfirmationRequest = {
    id: pending.confirmationId,
    action: pending.action,
    risk: pending.risk,
    actorId: pending.actorId,
    channel: pending.channel,
    target: pending.target,
    requiredEcho: pending.requiredEcho,
    expiresAt: pending.expiresAt.toISOString(),
    summary: pending.summary,
    consequences: pending.consequences
  }
  if (!confirmationMatches(requestObj, input.actor.id, input.echo)) {
    await recordAgentAuditEvent({
      conversationId: targetConversationId,
      requestId: input.requestId,
      actorId: input.actor.id,
      eventType: 'confirmation_failed',
      blockedReason: 'echo mismatch',
      metadata: { confirmationId: input.confirmationId, action: pending.action }
    })
    return {
      ok: false,
      status: 'pending',
      conversationId: targetConversationId,
      message: '確認失敗：輸入的確認文字不匹配，請重新輸入。'
    }
  }

  // Validate reject reason before claiming / marking accepted
  const effectiveReason = input.reason?.trim() || (typeof pending.payload?.reason === 'string' ? pending.payload.reason.trim() : '')
  if (pending.action === 'reject_review_entry' && !effectiveReason) {
    await recordAgentAuditEvent({
      conversationId: targetConversationId,
      requestId: input.requestId,
      actorId: input.actor.id,
      eventType: 'confirmation_failed',
      blockedReason: 'missing rejection reason',
      metadata: { confirmationId: input.confirmationId, action: pending.action }
    })
    return {
      ok: false,
      status: 'pending',
      conversationId: targetConversationId,
      message: '拒絕操作需要提供拒絕原因。'
    }
  }

  // Atomically claim the pending confirmation to prevent concurrent replay
  const claimed = await AgentConfirmation.findOneAndUpdate(
    { confirmationId: input.confirmationId, actorId: input.actor.id, status: 'pending' },
    { $set: { status: 'processing' } },
    { returnDocument: 'after' }
  ).lean()
  if (!claimed) {
    return {
      ok: false,
      status: 'accepted',
      conversationId: targetConversationId,
      message: '此確認正在處理或已完成，請勿重複提交。'
    }
  }

  try {
    let outcome: { message: string }
    if (pending.action === 'create_draft_entry') {
      outcome = await executeCreateDraft(pending.payload?.draft, input.actor)
    } else if (pending.action === 'submit_entry_for_review') {
      outcome = await executeSubmitEntry(String(pending.payload?.entryId || ''), input.actor)
    } else if (pending.action === 'approve_review_entry') {
      outcome = await executeReviewEntry(String(pending.payload?.entryId || ''), input.actor, true)
    } else {
      outcome = await executeReviewEntry(String(pending.payload?.entryId || ''), input.actor, false, effectiveReason)
    }

    await AgentConfirmation.updateOne(
      { confirmationId: input.confirmationId },
      { $set: { status: 'accepted', resolvedAt: new Date(), resolutionMessage: outcome.message } }
    )
    await updateAgentMessageConfirmationStatus({
      conversationId: targetConversationId,
      ownerId: input.actor.id,
      confirmationId: input.confirmationId,
      status: 'accepted'
    })
    await recordAgentAuditEvent({
      conversationId: targetConversationId,
      requestId: input.requestId,
      actorId: input.actor.id,
      eventType: 'confirmation_accepted',
      risk: pending.risk,
      outputSummary: outcome.message,
      metadata: { confirmationId: input.confirmationId, action: pending.action }
    })

    return {
      ok: true,
      status: 'accepted',
      conversationId: targetConversationId,
      message: outcome.message
    }
  } catch (err: any) {
    const safeErrorMessage = (err?.statusCode && err.statusCode < 500 && typeof err.message === 'string')
      ? err.message
      : '執行確認操作時發生錯誤，請稍後重試。'

    await AgentConfirmation.updateOne(
      { confirmationId: input.confirmationId },
      { $set: { status: 'failed', resolvedAt: new Date(), resolutionMessage: safeErrorMessage } }
    )
    await updateAgentMessageConfirmationStatus({
      conversationId: targetConversationId,
      ownerId: input.actor.id,
      confirmationId: input.confirmationId,
      status: 'failed'
    })
    await recordAgentAuditEvent({
      conversationId: targetConversationId,
      requestId: input.requestId,
      actorId: input.actor.id,
      eventType: 'confirmation_failed',
      risk: pending.risk,
      blockedReason: err?.message || safeErrorMessage,
      metadata: { confirmationId: input.confirmationId, action: pending.action, statusCode: err?.statusCode }
    })

    return {
      ok: false,
      status: 'failed',
      conversationId: targetConversationId,
      message: safeErrorMessage
    }
  }
}
