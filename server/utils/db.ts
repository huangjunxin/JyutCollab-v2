import mongoose from 'mongoose'

interface MongooseCache {
  conn: typeof mongoose | null
  promise: Promise<typeof mongoose> | null
}

declare global {
  // eslint-disable-next-line no-var
  var __mongooseCache: MongooseCache | undefined
}

let cached = globalThis.__mongooseCache

if (!cached) {
  cached = globalThis.__mongooseCache = { conn: null, promise: null }
}

export async function connectDB() {
  const config = useRuntimeConfig()

  if (cached!.conn && mongoose.connection.readyState === 1) {
    return cached!.conn
  }

  if (cached!.conn && mongoose.connection.readyState !== 1) {
    cached!.conn = null
  }

  if (!cached!.promise) {
    const opts = {
      bufferCommands: false,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 20000,
      maxPoolSize: 20
    }

    cached!.promise = mongoose.connect(config.mongodbUri, opts).then((instance) => {
      return instance
    })
  }

  try {
    cached!.conn = await cached!.promise
  } catch (e) {
    cached!.promise = null
    cached!.conn = null
    throw e
  }

  return cached!.conn
}

// Helper to disconnect (useful for testing)
export async function disconnectDB() {
  if (cached!.conn) {
    await cached!.conn.disconnect()
    cached!.conn = null
    cached!.promise = null
  }
}
