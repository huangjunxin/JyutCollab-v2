import { cleanupSenseImages } from '../../utils/sense-images'

export default defineTask({
  meta: { description: '清理未使用的詞條配圖' },
  async run() {
    return { result: await cleanupSenseImages() }
  }
})
