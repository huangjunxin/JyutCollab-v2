import { EntryRevision } from './EntryRevision'
import mongoose from 'mongoose'
import { nanoid } from 'nanoid'
import { configureCloudinary } from './cloudinary'
import { connectDB } from './db'
import { Entry } from './Entry'

const folder = 'jyutcollab/sense-images'
const managedPrefix = folder + '/upload-'
const GRACE_PERIOD = 24 * 60 * 60 * 1000
const RETRY_PERIOD = 15 * 60 * 1000
const MAX_CLEANUP_BATCH = 50

interface SenseImage {
  _id: string
  uploadedBy?: string
  ready: boolean
  deleting?: boolean
  checkAt: Date
}

const imageSchema = new mongoose.Schema<SenseImage>({
  _id: { type: String, required: true },
  uploadedBy: String,
  ready: { type: Boolean, required: true },
  deleting: Boolean,
  checkAt: { type: Date, required: true, index: true }
}, { collection: 'sense_images', versionKey: false })

const SenseImage = (mongoose.models.SenseImage as mongoose.Model<SenseImage> | undefined)
  ?? mongoose.model<SenseImage>('SenseImage', imageSchema)

const graceDeadline = () => new Date(Date.now() + GRACE_PERIOD)

export function collectSenseImages(senses?: Array<{ images?: string[] }>) {
  return [...new Set(senses?.flatMap(sense => sense.images ?? []) ?? [])]
}

export async function reserveSenseImage(uploadedBy: string) {
  const publicId = 'upload-' + nanoid()
  const image = await SenseImage.create({
    _id: folder + '/' + publicId,
    uploadedBy,
    ready: false,
    checkAt: graceDeadline()
  })
  return { image, folder, publicId }
}

export async function protectSenseImages(images: string[]) {
  const tracked = images.filter(id => id.startsWith(managedPrefix))
  if (!tracked.length) return

  const { matchedCount } = await SenseImage.updateMany(
    { _id: { $in: tracked }, ready: true, deleting: { $ne: true } },
    { $max: { checkAt: graceDeadline() } }
  )
  if (matchedCount !== tracked.length) {
    throw createError({ statusCode: 409, message: '配圖已失效，請重新上傳' })
  }
}

export async function queueUnusedSenseImages(images: string[], session?: mongoose.ClientSession) {
  const legacyImages = images.filter(id => /^jyutcollab\/sense-images\/[A-Za-z0-9_-]+$/.test(id) && !id.startsWith(managedPrefix))
  if (!legacyImages.length) return

  await SenseImage.bulkWrite(legacyImages.map(_id => ({
    updateOne: {
      filter: { _id },
      update: { $setOnInsert: { ready: true, checkAt: graceDeadline() } },
      upsert: true
    }
  })), { session })
}

export async function cleanupSenseImages() {
  const config = useRuntimeConfig()
  if (!config.mongodbUri || !config.cloudinaryCloudName || !config.cloudinaryApiKey || !config.cloudinaryApiSecret) return 0

  const cloudinary = configureCloudinary()
  await connectDB()
  let removed = 0

  for (let i = 0; i < MAX_CLEANUP_BATCH; i++) {
    const claimUntil = new Date(Date.now() + RETRY_PERIOD)
    const image = await SenseImage.findOneAndUpdate(
      { checkAt: { $lte: new Date() } },
      { $set: { checkAt: claimUntil, deleting: true } },
      { sort: { checkAt: 1 }, returnDocument: 'after' }
    ).lean()
    if (!image) break

    const claim = { _id: image._id, checkAt: claimUntil, deleting: true }
    try {
      if (await Entry.exists({ 'senses.images': image._id })
        || await EntryRevision.exists({ status: 'pending', 'proposedData.senses.images': image._id })) {
        await SenseImage.updateOne(claim, { $set: { checkAt: graceDeadline(), deleting: false } })
        continue
      }

      const { result } = await cloudinary.uploader.destroy(image._id, { resource_type: 'image', invalidate: true })
      if (result !== 'ok' && result !== 'not found') throw new Error('Cloudinary 未完成刪除')
      const { deletedCount } = await SenseImage.deleteOne(claim)
      removed += deletedCount
    } catch (error) {
      await SenseImage.updateOne(claim, { $set: { deleting: false } })
      console.error('清理詞條配圖失敗', image._id, error)
    }
  }

  return removed
}
