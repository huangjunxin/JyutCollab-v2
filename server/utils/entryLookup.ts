import { Entry } from './Entry'

export async function findEntryByIdentifier(identifier: string) {
  let entry = await Entry.findOne({ id: identifier })
  if (!entry && /^[a-f\d]{24}$/i.test(identifier)) {
    entry = await Entry.findById(identifier)
  }
  return entry
}
