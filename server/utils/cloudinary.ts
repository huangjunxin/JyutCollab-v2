import { v2 as cloudinary } from 'cloudinary'

export function getCloudinaryConfig() {
  const config = useRuntimeConfig()
  return {
    cloudName: config.cloudinaryCloudName,
    apiKey: config.cloudinaryApiKey,
    apiSecret: config.cloudinaryApiSecret
  }
}

/** 確保 Cloudinary 已配置並返回配置好的實例（僅在需要上傳時調用） */
export function configureCloudinary() {
  const { cloudName, apiKey, apiSecret } = getCloudinaryConfig()
  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error('Cloudinary 未配置：請設置 NUXT_CLOUDINARY_CLOUD_NAME、NUXT_CLOUDINARY_API_KEY、NUXT_CLOUDINARY_API_SECRET')
  }
  cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret })
  return cloudinary
}

/**
 * 上傳 buffer 到 Cloudinary，返回 public_id 與原始 URL。
 * 建議前端展示時使用 getOptimizedImageUrl(public_id) 取得優化後 URL。
 */
export async function uploadImageBuffer(
  buffer: Buffer,
  options: { folder?: string; publicId?: string } = {}
): Promise<{ public_id: string; secure_url: string }> {
  const cld = configureCloudinary()
  return new Promise((resolve, reject) => {
    const uploadStream = cld.uploader.upload_stream(
      {
        folder: options.folder || 'jyutcollab/sense-images',
        resource_type: 'image',
        ...(options.publicId ? { public_id: options.publicId } : {})
      },
      (err, result) => {
        if (err) return reject(err)
        if (!result?.secure_url || !result?.public_id) {
          return reject(new Error('Cloudinary 上傳返回數據不完整'))
        }
        resolve({ public_id: result.public_id, secure_url: result.secure_url })
      }
    )
    uploadStream.end(buffer)
  })
}

/**
 * 根據 public_id 生成優化後的圖片 URL（auto format、auto quality，可選縮放）。
 * 僅需 cloudName，可從 runtimeConfig.public 取得，供前端或服務端使用。
 */
export function getOptimizedImageUrl(
  publicId: string,
  options: { width?: number; height?: number; crop?: string } = {}
): string {
  const config = useRuntimeConfig()
  const cloudName = config.public?.cloudinaryCloudName || config.cloudinaryCloudName
  if (!cloudName) {
    return ''
  }
  const baseUrl = `https://res.cloudinary.com/${cloudName}/image/upload`
  const transforms: string[] = ['f_auto', 'q_auto']
  if (options.width ?? options.height) {
    if (options.crop) transforms.push(`c_${options.crop}`)
    if (options.width) transforms.push(`w_${options.width}`)
    if (options.height) transforms.push(`h_${options.height}`)
  }
  const prefix = transforms.join(',') + '/'
  return `${baseUrl}/${prefix}${publicId}`
}

const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'heif'])

/**
 * 透過檔案魔數字節識別真實圖片 MIME 類型，不信任客戶端傳入的 Content-Type。
 */
export function detectImageMime(buffer: Buffer): string | null {
  if (!buffer || buffer.length < 12) return null

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg'
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
    && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) {
    return 'image/png'
  }

  // GIF: GIF87a / GIF89a
  const gifSig = buffer.subarray(0, 6).toString('ascii')
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return 'image/gif'
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF'
    && buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp'
  }

  // HEIC/HEIF: ISO BMFF ftyp box
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const majorBrand = buffer.subarray(8, 12).toString('ascii')
    if (HEIF_BRANDS.has(majorBrand)) {
      return majorBrand.startsWith('hei') ? 'image/heic' : 'image/heif'
    }
    const boxSize = Math.min(buffer.readUInt32BE(0), buffer.length, 64)
    for (let offset = 16; offset + 4 <= boxSize; offset += 4) {
      const brand = buffer.subarray(offset, offset + 4).toString('ascii')
      if (HEIF_BRANDS.has(brand)) {
        return brand.startsWith('hei') ? 'image/heic' : 'image/heif'
      }
    }
  }

  return null
}

/**
 * 刪除 Cloudinary 上的孤兒圖片資源（忽略未配置或遠端刪除錯誤，不阻斷主流程）。
 */
export async function deleteImage(publicId: string): Promise<void> {
  if (!publicId) return
  const { cloudName, apiKey, apiSecret } = getCloudinaryConfig()
  if (!cloudName || !apiKey || !apiSecret) return
  try {
    const cld = configureCloudinary()
    await cld.uploader.destroy(publicId, { resource_type: 'image' })
  } catch (err) {
    console.error('[Cloudinary] 刪除圖片失敗:', publicId, err)
  }
}
