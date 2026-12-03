import { User } from './User'
import { isValidObjectId } from './validation'

export async function loadEntryCreators(creatorIds: string[]) {
  const identifiers = [...new Set(creatorIds.filter(Boolean))]
  const names = new Map<string, string>()
  if (!identifiers.length) return names

  const objectIds = identifiers.filter(isValidObjectId)
  const users = await User.find({
    $or: [{ _id: { $in: objectIds } }, { username: { $in: identifiers } }]
  }).select('username displayName').lean()

  for (const user of users) names.set(user.username, user.displayName || user.username)
  for (const user of users) names.set(user._id.toString(), user.displayName || user.username)
  return names
}
