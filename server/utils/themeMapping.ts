/**
 * 《實用廣州話分類詞典》分類映射表
 *
 * 將 CSV 中的 category_1/2/3 文字分類映射到 JyutCollab 的數字主題 ID，
 * 數據統一來自 shared/themes.ts。
 */
import {
  LEVEL1_MAP,
  THEME_ID_MAP,
  getThemeById,
  normalizeThemeVariantText
} from '../../shared/themes'

export { THEME_ID_MAP, LEVEL1_MAP }

/**
 * 從 CSV 分類字串解析主題 ID
 * @param category1 - 一級分類（如 "一、人物"）
 * @param category2 - 二級分類（如 "一A泛稱"）
 * @param category3 - 三級分類（如 "一A1人稱、指代"）
 * @returns 主題 ID 物件或 null
 */
export function parseThemeFromCategories(
  category1: string | undefined,
  category2: string | undefined,
  category3: string | undefined
): { level1Id?: number; level2Id?: number; level3Id?: number; level1?: string; level2?: string; level3?: string } | null {
  if (!category3) return null

  const cleanCat3 = category3.trim()
  const normalizedCat3 = normalizeThemeVariantText(cleanCat3)
  let level3Id = THEME_ID_MAP[cleanCat3] ?? THEME_ID_MAP[normalizedCat3]

  if (!level3Id) {
    const punctNormalizedCat3 = normalizedCat3.replace(/[，、]/g, '、')
    for (const [key, id] of Object.entries(THEME_ID_MAP)) {
      if (key.includes(punctNormalizedCat3) || punctNormalizedCat3.includes(key)) {
        level3Id = id
        break
      }
    }
  }

  if (!level3Id) return null

  const theme = getThemeById(level3Id)
  return {
    level1Id: theme?.level1Id,
    level2Id: theme?.level2Id,
    level3Id,
    level1: category1?.trim() || theme?.level1Name,
    level2: category2?.trim() || theme?.level2Name,
    level3: cleanCat3
  }
}

/**
 * 獲取所有已映射的分類（用於驗證）
 */
export function getAllMappedCategories(): string[] {
  return Object.keys(THEME_ID_MAP)
}

/**
 * 檢查分類是否已映射
 */
export function isCategoryMapped(category3: string): boolean {
  const cleanCat3 = category3.trim()
  return cleanCat3 in THEME_ID_MAP || normalizeThemeVariantText(cleanCat3) in THEME_ID_MAP
}
