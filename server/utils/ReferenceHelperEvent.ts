import mongoose from 'mongoose'
import {
  REFERENCE_HELPER_TYPES,
  REFERENCE_HELPER_LABELS,
  type ReferenceHelperType,
  type ReferenceHelperProvider,
  type ReferenceHelperAction
} from '../../shared/reference-helpers'

export {
  REFERENCE_HELPER_TYPES,
  REFERENCE_HELPER_LABELS,
  type ReferenceHelperType,
  type ReferenceHelperProvider,
  type ReferenceHelperAction
}

export interface IReferenceHelperEvent {
  _id: string
  entryId?: string
  clientEntryKey?: string
  lexemeId?: string
  shownTo: string
  actionBy?: string
  helperType: ReferenceHelperType
  sourceProvider?: ReferenceHelperProvider
  field?: string
  sourceEntryId?: string
  sourceLexemeId?: string
  query?: string
  resultCount?: number
  originalContent?: unknown
  suggestedContent?: unknown
  acceptedContent?: unknown
  finalContent?: unknown
  userAction: ReferenceHelperAction
  acceptedAt?: Date
  rejectedAt?: Date
  modifiedAt?: Date
  metadata?: unknown
  createdAt: Date
  updatedAt: Date
}

const ReferenceHelperEventSchema = new mongoose.Schema<IReferenceHelperEvent>({
  entryId: { type: String },
  clientEntryKey: { type: String },
  lexemeId: { type: String },
  shownTo: { type: String, required: true },
  actionBy: { type: String },
  helperType: {
    type: String,
    enum: REFERENCE_HELPER_TYPES,
    required: true
  },
  sourceProvider: {
    type: String,
    enum: ['jyutdict', 'jyutjyu', 'internal', 'manual', 'morpheme', 'external_etymon']
  },
  field: { type: String },
  sourceEntryId: { type: String },
  sourceLexemeId: { type: String },
  query: { type: String },
  resultCount: { type: Number, min: 0 },
  originalContent: { type: mongoose.Schema.Types.Mixed },
  suggestedContent: { type: mongoose.Schema.Types.Mixed },
  acceptedContent: { type: mongoose.Schema.Types.Mixed },
  finalContent: { type: mongoose.Schema.Types.Mixed },
  userAction: {
    type: String,
    enum: ['accepted', 'rejected', 'modified', 'pending'],
    default: 'pending'
  },
  acceptedAt: { type: Date },
  rejectedAt: { type: Date },
  modifiedAt: { type: Date },
  metadata: { type: mongoose.Schema.Types.Mixed }
}, {
  timestamps: true,
  collection: 'reference_helper_events'
})

ReferenceHelperEventSchema.index({ shownTo: 1, createdAt: -1 })
ReferenceHelperEventSchema.index({ entryId: 1, createdAt: -1 })
ReferenceHelperEventSchema.index({ sourceEntryId: 1 }, { sparse: true })
ReferenceHelperEventSchema.index({ clientEntryKey: 1 })
ReferenceHelperEventSchema.index({ lexemeId: 1, createdAt: -1 })
ReferenceHelperEventSchema.index({ helperType: 1, userAction: 1 })
ReferenceHelperEventSchema.index({ sourceProvider: 1, userAction: 1 })

export const ReferenceHelperEvent: mongoose.Model<IReferenceHelperEvent> = (mongoose.models.ReferenceHelperEvent as mongoose.Model<IReferenceHelperEvent>) || mongoose.model<IReferenceHelperEvent>('ReferenceHelperEvent', ReferenceHelperEventSchema)
