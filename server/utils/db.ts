import mongoose from 'mongoose'

interface MongooseCache {
  pending: Promise<typeof mongoose> | null
}

declare global {
  var __mongooseCache: MongooseCache | undefined
}

const cache = globalThis.__mongooseCache ??= { pending: null }

export async function connectDB() {
  if (mongoose.connection.readyState === 1) return mongoose

  if (!cache.pending) {
    const { mongodbUri } = useRuntimeConfig()
    cache.pending = mongoose.connect(mongodbUri, {
      bufferCommands: false,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 20000,
      maxPoolSize: 20
    }).finally(() => {
      cache.pending = null
    })
  }

  return cache.pending
}

export async function disconnectDB() {
  await mongoose.disconnect()
}
