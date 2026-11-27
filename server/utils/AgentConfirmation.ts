import mongoose from 'mongoose'

export type AgentConfirmationAction =
  | 'create_draft_entry'
  | 'submit_entry_for_review'
  | 'approve_review_entry'
  | 'reject_review_entry'

export type AgentConfirmationStatus =
  | 'pending'
  | 'processing'
  | 'accepted'
  | 'rejected'
  | 'expired'
  | 'failed'

export interface IAgentConfirmation {
  _id: string
  confirmationId: string
  conversationId?: string
  requestId?: string
  actorId: string
  channel: 'web' | 'telegram' | 'feishu' | 'qq' | 'mcp'
  action: AgentConfirmationAction
  risk: 'draft_write' | 'editorial' | 'destructive' | 'admin'
  target: {
    entryId?: string
    userId?: string
    headword?: string
    label: string
  }
  requiredEcho?: string
  summary: string
  consequences: string[]
  payload: Record<string, unknown>
  status: AgentConfirmationStatus
  resolvedAt?: Date
  resolutionMessage?: string
  expiresAt: Date
  createdAt: Date
  updatedAt: Date
}

const AgentConfirmationSchema = new mongoose.Schema<IAgentConfirmation>({
  confirmationId: { type: String, required: true, unique: true },
  conversationId: { type: String },
  requestId: { type: String },
  actorId: { type: String, required: true },
  channel: {
    type: String,
    enum: ['web', 'telegram', 'feishu', 'qq', 'mcp'],
    default: 'web',
    required: true
  },
  action: {
    type: String,
    enum: ['create_draft_entry', 'submit_entry_for_review', 'approve_review_entry', 'reject_review_entry'],
    required: true
  },
  risk: {
    type: String,
    enum: ['draft_write', 'editorial', 'destructive', 'admin'],
    required: true
  },
  target: {
    entryId: { type: String },
    userId: { type: String },
    headword: { type: String },
    label: { type: String, required: true }
  },
  requiredEcho: { type: String },
  summary: { type: String, required: true },
  consequences: { type: [String], default: [] },
  payload: { type: mongoose.Schema.Types.Mixed, default: {} },
  status: {
    type: String,
    enum: ['pending', 'processing', 'accepted', 'rejected', 'expired', 'failed'],
    default: 'pending',
    required: true
  },
  resolvedAt: { type: Date },
  resolutionMessage: { type: String },
  expiresAt: { type: Date, required: true }
}, {
  timestamps: true,
  collection: 'agent_confirmations'
})

AgentConfirmationSchema.index({ actorId: 1, status: 1, createdAt: -1 })
AgentConfirmationSchema.index({ conversationId: 1, createdAt: -1 })
AgentConfirmationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 })

export const AgentConfirmation: mongoose.Model<IAgentConfirmation> =
  (mongoose.models.AgentConfirmation as mongoose.Model<IAgentConfirmation>)
  || mongoose.model<IAgentConfirmation>('AgentConfirmation', AgentConfirmationSchema)
