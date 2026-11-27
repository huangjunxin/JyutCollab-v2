import { z } from 'zod'
import { connectDB } from '../../db'
import { Entry } from '../../Entry'
import { isFaanJyutEntry } from '../../../../shared/faanjyut'
import { convertToHongKongTraditional } from '../../textConversion'
import { User } from '../../User'
import { canContributeToDialect, canReviewDialect } from '../../auth'
import type { AgentToolContext, AgentToolDefinition, AgentToolResult } from '../core/contracts'
import { buildEntryVisibilityFilter, canViewEntry } from '../policies/visibility'
import { createPendingConfirmation } from '../workflows/confirmations'
import { isKnownDialectId, normalizeDialectName } from './readOnlyJyutCollab'
import { compactEntrySummary } from './serializers'

const PrepareDraftInput = z.object({
  headword: z.string().trim().min(1, '詞頭不能為空').max(200),
  dialect: z.string().trim().min(1, '方言不能為空').max(100).default('hongkong'),
  definition: z.string().trim().min(1, '釋義不能為空').max(1000).default('待補充'),
  jyutping: z.array(z.string().trim().max(100)).max(10).default([]),
  register: z.enum(['口語', '書面', '粗俗', '文雅', '中性']).optional()
})

const SubmitOrReviewInput = z.object({
  entryId: z.string().trim().min(1).max(200),
  action: z.enum(['submit', 'approve', 'reject']),
  reason: z.string().trim().max(500).optional()
})

async function buildDraftConfirmation(input: z.infer<typeof PrepareDraftInput>, ctx: AgentToolContext): Promise<AgentToolResult> {
  const actorId = ctx.actor?.id
  if (!actorId) {
    return { ok: false, summary: '需要登入才能準備草稿。' }
  }

  await connectDB()

  const dialect = normalizeDialectName(input.dialect) || input.dialect
  if (!isKnownDialectId(dialect)) {
    return {
      ok: false,
      summary: `不支援的方言點「${input.dialect}」。`,
      warnings: ['方言代碼必須屬於系統支援的方言清單。'],
      nextAction: '請提供正確的方言名稱或代碼。'
    }
  }

  const user = await User.findById(actorId).select('_id role isActive dialectPermissions').lean()
  if (!user || user.isActive === false) {
    return { ok: false, summary: '無法確認用戶身份。' }
  }

  const authUser = {
    ...user,
    id: actorId,
    dialectPermissions: (user.dialectPermissions || []) as Array<{ dialectName: string, role: string }>
  }
  if (!canContributeToDialect(authUser as any, dialect)) {
    return {
      ok: false,
      summary: `你沒有權限為「${dialect}」方言建立草稿。`,
      nextAction: '請聯繫管理員獲取方言權限。'
    }
  }

  const normalizedHeadword = convertToHongKongTraditional(input.headword)
  const headwordCandidates = [...new Set([input.headword, normalizedHeadword].filter(Boolean))]
  const headwordMatch = {
    $or: [
      { 'headword.display': { $in: headwordCandidates } },
      { 'headword.normalized': { $in: headwordCandidates } }
    ]
  }
  const visibilityFilter = buildEntryVisibilityFilter({ id: actorId, role: user.role })

  const [sameDialectRaw, otherDialectsRaw] = await Promise.all([
    Entry.find({
      'dialect.name': dialect,
      ...headwordMatch
    }).select('id headword dialect status createdBy senses').sort({ createdAt: -1 }).limit(5).lean(),
    Entry.find({
      'dialect.name': { $ne: dialect },
      $and: [headwordMatch, ...(visibilityFilter ? [visibilityFilter] : [])]
    }).select('id headword dialect status createdBy senses').sort({ createdAt: -1 }).limit(5).lean()
  ])

  const visibleSameDialect = sameDialectRaw.filter(entry => canViewEntry(entry, { id: actorId, role: user.role }))
  const hiddenSameDialectCount = sameDialectRaw.length - visibleSameDialect.length

  if (sameDialectRaw.length > 0) {
    const warnings = ['同方言重複詞條會阻礙草稿建立。']
    if (hiddenSameDialectCount > 0) {
      warnings.push(`其中包含 ${hiddenSameDialectCount} 個尚未公開的同方言詞條（基於權限已隱藏詳情）。`)
    }
    return {
      ok: false,
      summary: `「${normalizedHeadword}」在「${dialect}」已有 ${sameDialectRaw.length} 個同方言詞條，不能建立重複草稿。`,
      data: {
        duplicateRisk: true,
        sameDialectCount: sameDialectRaw.length,
        hiddenSameDialectCount,
        sameDialect: visibleSameDialect.map(compactEntrySummary),
        otherDialects: otherDialectsRaw.map(compactEntrySummary)
      },
      warnings,
      nextAction: '查看已有的同方言詞條，或選擇不同的方言點。'
    }
  }

  const normalizedDefinition = convertToHongKongTraditional(input.definition)
  const draftPayload = {
    headword: normalizedHeadword,
    dialect,
    definition: normalizedDefinition,
    jyutping: input.jyutping,
    register: input.register
  }

  const confirmation = await createPendingConfirmation({
    action: 'create_draft_entry',
    risk: 'draft_write',
    actorId,
    channel: ctx.channel,
    conversationId: ctx.conversationId,
    requestId: ctx.requestId,
    target: {
      headword: normalizedHeadword,
      label: `${normalizedHeadword} / ${dialect}`
    },
    requiredEcho: normalizedHeadword,
    summary: `建立草稿「${normalizedHeadword}」（${dialect}）— ${normalizedDefinition}`,
    consequences: [
      '會在 JyutCollab 建立一個 draft 詞條。',
      '不會自動送審，之後可在詞條列表繼續編輯或送審。'
    ],
    payload: { draft: draftPayload }
  })

  const warnings: string[] = []
  if (otherDialectsRaw.length > 0) {
    warnings.push(`其他方言已有 ${otherDialectsRaw.length} 個同形詞條可供參考。`)
  }
  if (normalizedDefinition === '待補充') {
    warnings.push('釋義為預設值「待補充」，建議補充具體釋義或建立後再編輯。')
  }

  return {
    ok: true,
    confirmation,
    data: {
      preview: {
        ...draftPayload,
        status: 'draft'
      },
      otherDialects: otherDialectsRaw.map(compactEntrySummary),
      confirmation
    },
    summary: `已準備好草稿「${normalizedHeadword}」（${dialect}），請在確認卡片中輸入「${normalizedHeadword}」並點擊確認執行。`,
    warnings,
    nextAction: '請在介面中的確認卡片內確認建立草稿。'
  }
}

async function buildSubmitOrReviewConfirmation(input: z.infer<typeof SubmitOrReviewInput>, ctx: AgentToolContext): Promise<AgentToolResult> {
  const actorId = ctx.actor?.id
  if (!actorId) {
    return { ok: false, summary: '需要登入才能執行此操作。' }
  }

  await connectDB()

  const user = await User.findById(actorId).select('_id role isActive dialectPermissions').lean()
  if (!user || user.isActive === false) {
    return { ok: false, summary: '無法確認用戶身份。' }
  }

  const dialectPermissions = (user.dialectPermissions || []) as Array<{ dialectName: string, role?: string }>
  const actorWithPermissions = { id: actorId, role: user.role, dialectPermissions }

  const conditions: Record<string, unknown>[] = [{ id: input.entryId }]
  if (/^[a-f\d]{24}$/i.test(input.entryId)) conditions.push({ _id: input.entryId })
  const entry = await Entry.findOne({ $or: conditions }).lean()

  if (!entry || !canViewEntry(entry, actorWithPermissions)) {
    return {
      ok: false,
      summary: `找不到詞條 ${input.entryId} 或無權訪問。`,
      nextAction: '確認詞條 ID 後重試。'
    }
  }

  if (isFaanJyutEntry(entry)) {
    return {
      ok: false,
      summary: '泛粵字表詞條不允許透過 AI 助手變更狀態，請前往泛粵工作台操作。'
    }
  }

  const entryPublicId = entry.id || String(entry._id)
  const headword = entry.headword?.display || entryPublicId
  const dialect = entry.dialect?.name || ''
  const currentStatus = entry.status

  if (input.action === 'submit') {
    const canSubmit = entry.createdBy === actorId || user.role === 'reviewer' || user.role === 'admin'
    if (!canSubmit) {
      return {
        ok: false,
        summary: `找不到詞條 ${input.entryId} 或無權訪問。`,
        nextAction: '只能送審本人建立的詞條。'
      }
    }
    if (currentStatus !== 'draft' && currentStatus !== 'rejected') {
      return {
        ok: false,
        summary: `「${headword}」目前狀態為「${currentStatus}」，只有草稿或已退回詞條可以送審。`
      }
    }
    if (!entry.headword?.display?.trim() || !entry.senses?.[0]?.definition?.trim()) {
      return {
        ok: false,
        summary: `「${headword}」缺少必填詞頭或釋義，無法送審。`
      }
    }

    const confirmation = await createPendingConfirmation({
      action: 'submit_entry_for_review',
      risk: 'editorial',
      actorId,
      channel: ctx.channel,
      conversationId: ctx.conversationId,
      requestId: ctx.requestId,
      target: {
        entryId: entryPublicId,
        headword,
        label: `${headword} (${entryPublicId})${dialect ? ` / ${dialect}` : ''}`
      },
      requiredEcho: headword,
      summary: `將詞條「${headword}」送交審核？`,
      consequences: ['詞條狀態會改為待審核（pending_review）。'],
      payload: { entryId: entryPublicId, headword }
    })

    return {
      ok: true,
      confirmation,
      data: {
        entry: compactEntrySummary(entry),
        action: 'submit',
        currentStatus,
        targetStatus: 'pending_review',
        confirmation
      },
      summary: `已準備好送審「${headword}」，請在確認卡片中輸入「${headword}」並確認執行。`,
      nextAction: '請在介面中的確認卡片內確認送審。'
    }
  }

  if (!canReviewDialect({ role: user.role, dialectPermissions }, dialect)) {
    return {
      ok: false,
      summary: '無權審核此方言詞條。',
      nextAction: '請聯繫管理員獲取該方言的審核員權限。'
    }
  }
  if (input.action === 'approve' && user.role !== 'admin' && entry.createdBy === actorId) {
    return {
      ok: false,
      summary: '審核員不可審批自己建立的詞條。'
    }
  }
  if (currentStatus !== 'pending_review') {
    return {
      ok: false,
      summary: `「${headword}」目前狀態為「${currentStatus}」，只有待審核詞條可以執行審核操作。`
    }
  }

  const isApprove = input.action === 'approve'
  const confirmation = await createPendingConfirmation({
    action: isApprove ? 'approve_review_entry' : 'reject_review_entry',
    risk: 'editorial',
    actorId,
    channel: ctx.channel,
    conversationId: ctx.conversationId,
    requestId: ctx.requestId,
    target: {
      entryId: entryPublicId,
      headword,
      label: `${headword} (${entryPublicId})${dialect ? ` / ${dialect}` : ''}`
    },
    requiredEcho: headword,
    summary: isApprove ? `通過詞條「${headword}」的審核並發佈？` : `拒絕詞條「${headword}」的審核申請？`,
    consequences: isApprove
      ? ['詞條狀態將改為已發佈（approved）並公開顯示。', '系統會向詞條貢獻者發送審核通過通知。']
      : ['詞條狀態將改為已拒絕（rejected），需在卡片填寫拒絕原因。', '系統會向詞條貢獻者發送審核退回通知。'],
    payload: {
      entryId: entryPublicId,
      headword,
      ...(input.reason ? { reason: input.reason } : {})
    }
  })

  return {
    ok: true,
    confirmation,
    data: {
      entry: compactEntrySummary(entry),
      action: input.action,
      currentStatus,
      targetStatus: isApprove ? 'approved' : 'rejected',
      reason: input.reason,
      confirmation
    },
    summary: `已準備好${isApprove ? '通過' : '拒絕'}「${headword}」，請在確認卡片中確認執行。`,
    nextAction: '請在介面中的確認卡片內確認審核操作。'
  }
}

export const prepareEntryDraftTool: AgentToolDefinition<z.infer<typeof PrepareDraftInput>> = {
  name: 'jyutcollab.prepare_entry_draft',
  description: '準備詞條草稿並發起確認卡片：驗證方言與權限、檢查簡繁重複並生成確認請求。不會在未經用戶確認前直接建立詞條。',
  risk: 'draft_write',
  inputSchema: PrepareDraftInput,
  async execute(input, ctx) {
    return buildDraftConfirmation(input, ctx)
  },
  async prepareConfirmation(input, ctx) {
    return buildDraftConfirmation(input, ctx)
  }
}

export const submitOrReviewEntryTool: AgentToolDefinition<z.infer<typeof SubmitOrReviewInput>> = {
  name: 'jyutcollab.submit_or_review_entry',
  description: '準備送審或審核（通過／拒絕）操作並發起確認卡片。驗證詞條所有權、狀態與權限，不會在未經用戶確認前直接更改狀態。',
  risk: 'editorial',
  inputSchema: SubmitOrReviewInput,
  async execute(input, ctx) {
    return buildSubmitOrReviewConfirmation(input, ctx)
  },
  async prepareConfirmation(input, ctx) {
    return buildSubmitOrReviewConfirmation(input, ctx)
  }
}

export function createWriteWorkflowTools() {
  return [prepareEntryDraftTool, submitOrReviewEntryTool]
}
