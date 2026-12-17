import { EntryRevision } from './EntryRevision'
import type { ClientSession, HydratedDocument } from 'mongoose'
import { AISuggestion } from './AISuggestion'
import { Entry, type IEntry } from './Entry'
import { ExternalEtymon } from './ExternalEtymon'
import { Lexeme } from './Lexeme'
import { ReferenceHelperEvent } from './ReferenceHelperEvent'
import { collectSenseImages, queueUnusedSenseImages } from './sense-images'

export async function removeEntry(entry: HydratedDocument<IEntry>, session: ClientSession) {
  const identifiers = [entry.id, entry._id.toString()]
  await queueUnusedSenseImages(collectSenseImages(entry.senses), session)
  await entry.deleteOne({ session })
  await EntryRevision.updateMany({ entryId: entry.id, status: 'pending' }, { $set: { status: 'withdrawn' } }, { session })
  await Entry.updateMany(
    { 'morphemeRefs.targetEntryId': { $in: identifiers } },
    { $unset: { 'morphemeRefs.$[ref].targetEntryId': '' }, $inc: { __v: 1 } },
    { arrayFilters: [{ 'ref.targetEntryId': { $in: identifiers } }], session }
  )
  await AISuggestion.updateMany({ entryId: { $in: identifiers } }, { $unset: { entryId: '' } }, { session, timestamps: false })
  await ReferenceHelperEvent.updateMany({ entryId: { $in: identifiers } }, { $unset: { entryId: '' } }, { session, timestamps: false })
  await ReferenceHelperEvent.updateMany({ sourceEntryId: { $in: identifiers } }, { $unset: { sourceEntryId: '' } }, { session, timestamps: false })

  if (entry.lexemeId && !await Entry.exists({ lexemeId: entry.lexemeId }).session(session)) {
    const ownsMaterials = await ExternalEtymon.exists({ lexemeId: entry.lexemeId }).session(session)
    if (!ownsMaterials) {
      await Lexeme.collection.deleteOne({
        id: entry.lexemeId,
        notes: null,
        meta: { $in: [null, {}, { keyAliases: [], sourceFlags: [] }] },
        status: { $in: [null, {}] }
      }, { session })
    }
  }
}
