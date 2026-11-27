import mongoose from 'mongoose'

export interface IAgentMessage {
  _id: string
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
  createdAt: Date
  updatedAt: Date
}

const AgentMessageSchema = new mongoose.Schema<IAgentMessage>({
  conversationId: { type: String, required: true },
  ownerId: { type: String, required: true },
  requestId: { type: String },
  role: {
    type: String,
    enum: ['user', 'assistant', 'tool'],
    required: true
  },
  content: { type: String, required: true, default: '' },
  toolCall: { type: mongoose.Schema.Types.Mixed },
  toolCalls: { type: [mongoose.Schema.Types.Mixed], default: undefined },
  confirmation: { type: mongoose.Schema.Types.Mixed },
  localAction: { type: mongoose.Schema.Types.Mixed },
  localActions: { type: [mongoose.Schema.Types.Mixed], default: undefined },
  metadata: { type: mongoose.Schema.Types.Mixed }
}, {
  timestamps: true,
  collection: 'agent_messages'
})

AgentMessageSchema.index({ conversationId: 1, createdAt: 1 })
AgentMessageSchema.index({ ownerId: 1, createdAt: -1 })
AgentMessageSchema.index({ requestId: 1 })

export const AgentMessage: mongoose.Model<IAgentMessage> =
  (mongoose.models.AgentMessage as mongoose.Model<IAgentMessage>)
  || mongoose.model<IAgentMessage>('AgentMessage', AgentMessageSchema)
