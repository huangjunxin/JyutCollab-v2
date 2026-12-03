import mongoose from 'mongoose'
import { connectDB } from './db'

interface RateLimitBucket {
  _id: string
  count: number
  expiresAt: Date
}

const bucketSchema = new mongoose.Schema<RateLimitBucket>({
  _id: { type: String, required: true },
  count: { type: Number, required: true },
  expiresAt: { type: Date, required: true, expires: 0 }
}, { collection: 'rate_limit_buckets', versionKey: false })

const RateLimitBucket = (mongoose.models.RateLimitBucket as mongoose.Model<RateLimitBucket> | undefined)
  ?? mongoose.model<RateLimitBucket>('RateLimitBucket', bucketSchema)

export async function consumeRateLimit(key: string, windowMs: number, maxRequests: number) {
  const now = Date.now()
  const window = Math.floor(now / windowMs)
  const expiresAt = new Date((window + 1) * windowMs)
  await connectDB()
  await RateLimitBucket.init()

  const bucket = await RateLimitBucket.findOneAndUpdate(
    { _id: key + ':' + window },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
    { upsert: true, returnDocument: 'after', projection: { count: 1 } }
  ).lean().orFail()

  return {
    allowed: bucket.count <= maxRequests,
    retryAfterSec: Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / 1000))
  }
}
