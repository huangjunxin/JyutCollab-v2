import { Entry } from './Entry'
import { EditHistory } from './EditHistory'
import { convertToHongKongTraditional } from './textConversion'

export async function syncMorphemeHeadwordReferences(
  entryId: string,
  oldDisplay: string,
  newDisplayRaw: string,
  userId: string
) {
  const newDisplay = convertToHongKongTraditional((newDisplayRaw ?? '').trim())
  if (!newDisplay || oldDisplay === newDisplay) return

  const affected = await Entry.find({ 'morphemeRefs.targetEntryId': entryId, sourceBook: { $ne: 'faanjyut' } }).sort({ id: 1 }).exec()
  for (const E of affected) {
    const refs = E.morphemeRefs || []
    const matchingRefs = refs
      .map((r: { targetEntryId?: string; position?: number; char?: string }, i: number) => ({ ref: r, i }))
      .filter(({ ref }: { ref: { targetEntryId?: string } }) => ref.targetEntryId === entryId)
    if (matchingRefs.length === 0) continue

    const beforeCascade = E.toObject()

    let display = (E.headword?.display ?? '') || ''
    const normalizedWasDisplay = (E.headword?.normalized ?? '') === display

    const sorted = [...matchingRefs].sort(
      (a, b) => (a.ref.position ?? 0) - (b.ref.position ?? 0)
    )
    for (const { ref } of sorted) {
      const position = ref.position
      const oldLen = (ref.char ? String(ref.char).length : 0) || 1
      ref.char = newDisplay
      if (position != null && position >= 0) {
        const end = position + oldLen
        if (end > display.length) continue
        const newChar = newDisplay.length === oldLen
          ? newDisplay
          : (oldLen >= 1 ? newDisplay.slice(0, oldLen) : '')
        display = display.slice(0, position) + newChar + display.slice(end)
      }
    }

    if (!E.headword) {
      E.headword = { display: '', normalized: '', isPlaceholder: false, variants: [] }
    }
    E.headword.display = display
    if (normalizedWasDisplay) {
      E.headword.normalized = display
    }
    E.headword.isPlaceholder = display.includes('□')
    E.morphemeRefs = refs
    try {
      await E.save()
      await EditHistory.create({
        entryId: E._id.toString(),
        userId,
        beforeSnapshot: beforeCascade,
        afterSnapshot: E.toObject(),
        changedFields: ['headword', 'morphemeRefs'],
        action: 'update',
        comment: `詞素詞頭同步：${oldDisplay} → ${newDisplay}（源自詞條 ${entryId}）`
      })
    } catch (err: any) {
      console.error('Morpheme headword sync: failed to update entry', E.id, err?.message)
    }
  }
}
