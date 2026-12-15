import mongoose from 'mongoose'
import { User } from '../User'

export async function actorNames(items: Record<string, unknown>[]) {
  const ids = [...new Set(items.map(item => item.userId).filter((id): id is string => typeof id === 'string' && mongoose.isValidObjectId(id)))]
  const users = ids.length
    ? await User.find({ _id: { $in: ids } }).select('displayName username').lean()
    : []
  return new Map(users.map(user => [String(user._id), user.displayName || user.username] as const))
}
