import mongoose from 'mongoose'
import type { ClientSession } from 'mongoose'

export async function withAdminTransaction<T>(action: (session: ClientSession) => Promise<T>): Promise<T> {
  const coordination = mongoose.connection.collection<{ _id: string, version: number }>('coordination')
  await coordination.updateOne(
    { _id: 'active-admins' },
    { $setOnInsert: { version: 0 } },
    { upsert: true }
  )
  const session = await mongoose.connection.startSession()
  try {
    return await session.withTransaction(async () => {
      await coordination.updateOne(
        { _id: 'active-admins' },
        { $inc: { version: 1 } },
        { session }
      )
      return action(session)
    })
  } finally {
    await session.endSession()
  }
}
