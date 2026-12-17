import mongoose from 'mongoose'
import { nanoid } from 'nanoid'

export type EntryRevisionStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn'

export interface IEntryRevision {
  _id: string
  id: string
  entryId: string
  baseVersion: number
  proposedData: Record<string, any>
  changedFields: string[]
  note?: string
  status: EntryRevisionStatus
  submittedBy: string
  submittedAt: Date
  reviewedBy?: string
  reviewedAt?: Date
  reviewNotes?: string
  createdAt: Date
  updatedAt: Date
}

const EntryRevisionSchema = new mongoose.Schema<IEntryRevision>({
  id: {
    type: String,
    required: true,
    unique: true,
    default: () => nanoid(14)
  },
  entryId: {
    type: String,
    required: true,
    index: true
  },
  baseVersion: {
    type: Number,
    required: true
  },
  proposedData: {
    type: mongoose.Schema.Types.Mixed,
    required: true
  },
  changedFields: [{
    type: String
  }],
  note: {
    type: String,
    maxlength: 500
  },
  status: {
    type: String,
    enum: ['pending', 'approved', 'rejected', 'withdrawn'],
    default: 'pending',
    required: true
  },
  submittedBy: {
    type: String,
    required: true
  },
  submittedAt: {
    type: Date,
    required: true
  },
  reviewedBy: {
    type: String
  },
  reviewedAt: {
    type: Date
  },
  reviewNotes: {
    type: String,
    maxlength: 500
  }
}, {
  timestamps: true,
  collection: 'entry_revisions'
})

EntryRevisionSchema.index({ entryId: 1, status: 1 })
EntryRevisionSchema.index(
  { entryId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'pending' },
    name: 'one_pending_revision_per_entry'
  }
)

export const EntryRevision: mongoose.Model<IEntryRevision> = mongoose.models.EntryRevision as mongoose.Model<IEntryRevision> || mongoose.model<IEntryRevision>('EntryRevision', EntryRevisionSchema)
