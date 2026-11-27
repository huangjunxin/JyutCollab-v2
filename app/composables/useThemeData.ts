/**
 * 主題分類數據與檢索工具函數
 * 數據統一來自 shared/themes.ts，檢索時按需懶載入 opencc-js。
 */
import { ref } from 'vue'
import {
  getAllThemes,
  getFlatThemeList,
  getLevel1Themes,
  getLevel2ThemesByLevel1,
  getLevel3ThemesByLevel2,
  getThemeById,
  getThemeNameById,
  getThemePathById,
  getThemesByLevel1,
  normalizeThemeVariantText,
  type Level1Theme,
  type Level2Theme,
  type Level3Theme,
  type ThemeWithPath
} from '~shared/themes'

export type { Level1Theme, Level2Theme, Level3Theme, ThemeWithPath }
export {
  getAllThemes,
  getFlatThemeList,
  getLevel1Themes,
  getLevel2ThemesByLevel1,
  getLevel3ThemesByLevel2,
  getThemeById,
  getThemeNameById,
  getThemePathById,
  getThemesByLevel1
}

export interface ScoredTheme {
  theme: ThemeWithPath
  score: number
}

interface IndexedTheme {
  theme: ThemeWithPath
  normalizedName: string
  normalizedLevel2Name: string
  normalizedLevel1Name: string
  normalizedPath: string
}

type TextConverter = (text: string) => string

let converterFn: TextConverter | null = null
let converterPromise: Promise<TextConverter> | null = null
const converterReadyTick = ref(0)

function loadHongKongConverter(): Promise<TextConverter> {
  if (converterFn) return Promise.resolve(converterFn)
  if (!converterPromise) {
    converterPromise = import('opencc-js')
      .then((OpenCC) => {
        const cn2hk = OpenCC.Converter({ from: 'cn', to: 'hk' })
        const t2hk = OpenCC.Converter({ from: 't', to: 'hk' })
        const convert: TextConverter = (text: string) => {
          if (!text) return text
          try {
            return t2hk(cn2hk(text))
          } catch {
            return text
          }
        }
        converterFn = convert
        converterReadyTick.value += 1
        return convert
      })
      .catch(() => {
        const fallback: TextConverter = (text: string) => text
        converterFn = fallback
        return fallback
      })
  }
  return converterPromise
}

/**
 * 歸一化字串：統一異體字、去除標點符號和空格並轉小寫
 */
function normalize(s: string): string {
  return normalizeThemeVariantText(s)
    .replace(/[、，,.\s·•▲▼►「」『』【】（）()《》〈〉\-—/\\|@#$%^&*+=~`'"“”‘’∶：；;！!？?…<>]+/g, '')
    .toLowerCase()
}

let cachedSearchIndex: IndexedTheme[] | null = null

function getSearchIndex(): IndexedTheme[] {
  if (!cachedSearchIndex) {
    cachedSearchIndex = getFlatThemeList().map(theme => ({
      theme,
      normalizedName: normalize(theme.name),
      normalizedLevel2Name: normalize(theme.level2Name),
      normalizedLevel1Name: normalize(theme.level1Name),
      normalizedPath: normalize(theme.path)
    }))
  }
  return cachedSearchIndex
}

/**
 * 最長公共子序列 (LCS) 長度
 */
function lcsLength(a: string, b: string): number {
  const m = a.length
  const n = b.length
  let prev = new Array<number>(n + 1).fill(0)
  let curr = new Array<number>(n + 1).fill(0)

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) {
        curr[j] = (prev[j - 1] ?? 0) + 1
      } else {
        curr[j] = Math.max(prev[j] ?? 0, curr[j - 1] ?? 0)
      }
    }
    ;[prev, curr] = [curr, prev]
  }
  return prev[n] ?? 0
}

function charJaccardNormalized(qSet: Set<string>, nt: string): number {
  if (!qSet.size || !nt) return 0
  const tSet = new Set(nt)
  let intersection = 0
  qSet.forEach((c) => {
    if (tSet.has(c)) intersection++
  })
  const union = qSet.size + tSet.size - intersection
  return union === 0 ? 0 : intersection / union
}

function fieldMatchScoreNormalized(nq: string, qSet: Set<string>, nt: string): number {
  if (!nq || !nt) return 0
  if (nq === nt) return 1.0

  const lcs = lcsLength(nq, nt) / nq.length
  const jaccard = charJaccardNormalized(qSet, nt)
  let score = lcs * 0.6 + jaccard * 0.4

  if (nt.startsWith(nq)) {
    score = Math.min(1.0, score + 0.15)
  }
  return score
}

function scoreIndexedTheme(
  item: IndexedTheme,
  nq: string,
  qSet: Set<string>,
  lengthFactor: number
): number {
  const nameScore = fieldMatchScoreNormalized(nq, qSet, item.normalizedName)
  const level2Score = fieldMatchScoreNormalized(nq, qSet, item.normalizedLevel2Name)
  const level1Score = fieldMatchScoreNormalized(nq, qSet, item.normalizedLevel1Name)
  const pathScore = fieldMatchScoreNormalized(nq, qSet, item.normalizedPath)

  const total = nameScore * 1.0
    + level2Score * 0.5
    + level1Score * 0.3
    + pathScore * 0.1

  return total * lengthFactor
}

/**
 * 預載入簡繁搜尋轉換器（供搜尋框聚焦時可選預熱）
 */
export function preloadThemeSearchConverter(): Promise<TextConverter> {
  return loadHongKongConverter()
}

/**
 * 搜索主題（根據名稱或路徑），按匹配度從高到低排序。
 * 首次傳入非空查詢時懶載入 opencc-js，載入完成後自動觸發調用方 computed 重算。
 */
export function searchThemes(query: string): ScoredTheme[] {
  const trimmed = query.trim()
  if (!trimmed) return []

  void converterReadyTick.value
  if (!converterFn) {
    void loadHongKongConverter()
  }

  const convertedQuery = converterFn ? converterFn(trimmed) : trimmed
  const normalizedQuery = normalize(convertedQuery)
  if (!normalizedQuery) return []

  const indexedThemes = getSearchIndex()
  const qSet = new Set(normalizedQuery)
  const lengthFactor = Math.min(1.0, normalizedQuery.length / 2)
  const results: ScoredTheme[] = []

  for (const item of indexedThemes) {
    const score = scoreIndexedTheme(item, normalizedQuery, qSet, lengthFactor)
    if (score > 0) {
      results.push({ theme: item.theme, score })
    }
  }

  results.sort((a, b) => b.score - a.score || a.theme.id - b.theme.id)
  return results.slice(0, 50)
}

const DEFAULT_THEME_COLOR = 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300'

const LEVEL1_THEME_COLORS: Record<number, string> = {
  1: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
  2: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
  3: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
  4: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300',
  5: 'bg-pink-100 text-pink-800 dark:bg-pink-900/30 dark:text-pink-300',
  6: 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300',
  7: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
  8: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300',
  9: 'bg-teal-100 text-teal-800 dark:bg-teal-900/30 dark:text-teal-300',
  10: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900/30 dark:text-cyan-300',
  11: 'bg-slate-100 text-slate-800 dark:bg-slate-700 dark:text-slate-300'
}

/**
 * 根據主題 ID 獲取顏色類名
 */
export function getThemeColorById(themeId: number | undefined): string {
  if (!themeId) return DEFAULT_THEME_COLOR
  const theme = getThemeById(themeId)
  if (!theme) return DEFAULT_THEME_COLOR
  return LEVEL1_THEME_COLORS[theme.level1Id] ?? DEFAULT_THEME_COLOR
}
