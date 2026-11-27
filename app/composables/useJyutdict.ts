/**
 * 泛粵典查詢和發音提取邏輯
 * 用於粵拼建議功能
 */
import type {
  JyutdictGeneralCharacter,
  JyutdictSheetEntry,
  JyutdictColumn,
  JyutdictHeaderResponse,
  CharPronunciationData,
  ExtractedPronunciation
} from '~/types/jyutdict'

// 方言名稱（香港繁體）到泛粵典城市名的映射
const DIALECT_TO_CITY_MAP: Record<string, string[]> = {
  '香港': ['香港'],
  '廣州': ['廣州', '穗'],
  '澳門': ['澳門', '澳'],
  '佛山': ['佛山', '佛'],
  '順德': ['順德', '順'],
  '中山': ['中山', '香'],
  '江門': ['江門', '蓬'],
  '台山': ['台山', '台'],
  '開平': ['開平', '開'],
  '恩平': ['恩平'],
  '鶴山': ['鶴山'],
  '新會': ['新會', '岡'],
  '珠海': ['珠海'],
  '東莞': ['東莞', '莞'],
  '深圳': ['深圳'],
  '肇慶': ['肇慶', '肇'],
  '雲浮': ['雲浮'],
  '陽江': ['陽江'],
  '茂名': ['茂名'],
  '湛江': ['湛江'],
  '清遠': ['清遠'],
  '南寧': ['南寧'],
  '梧州': ['梧州'],
  '玉林': ['玉林'],
  '北海': ['北海'],
  '欽州': ['欽州'],
  '防城港': ['防城港']
}

const CHAR_CACHE_LIMIT = 500
let cachedColumns: JyutdictColumn[] | null = null
let columnsPromise: Promise<JyutdictColumn[]> | null = null
const charDataCache = new Map<string, CharPronunciationData>()

function locationMatchesCity(location: string, targetCities: string[]): boolean {
  const loc = (location || '').trim()
  if (!loc) return false
  const locPrefix = loc.split('(')[0]?.trim() || ''
  return targetCities.some(
    (city) => loc.includes(city) || (locPrefix.length > 0 && city.includes(locPrefix))
  )
}

/**
 * 獲取泛粵字表的列定義（併發去重，僅在非空時寫入緩存）
 */
async function fetchColumns(): Promise<JyutdictColumn[]> {
  if (cachedColumns && cachedColumns.length > 0) {
    return cachedColumns
  }
  if (columnsPromise) {
    return columnsPromise
  }

  columnsPromise = (async () => {
    try {
      const response = await fetch('/api/jyutdict/sheet?header')
      if (!response.ok) {
        throw new Error('Failed to fetch columns')
      }
      const data: JyutdictHeaderResponse = await response.json()
      const cols = Array.isArray(data.__valid_options) ? data.__valid_options : []
      if (cols.length > 0) {
        cachedColumns = cols
      }
      return cols
    } catch (error) {
      console.error('Failed to fetch jyutdict columns:', error)
      return []
    } finally {
      columnsPromise = null
    }
  })()

  return columnsPromise
}

/**
 * 從通用字表數據中提取發音
 */
function extractFromGeneralData(
  charData: JyutdictGeneralCharacter
): ExtractedPronunciation[] {
  const results: ExtractedPronunciation[] = []

  if (!charData.各地 || !Array.isArray(charData.各地)) {
    return results
  }

  for (const regionGroup of charData.各地) {
    if (!Array.isArray(regionGroup)) continue

    for (const region of regionGroup) {
      if (!region || typeof region !== 'object') continue

      const locationName = region.管區
        ? `${region.市}(${region.管區})`
        : region.市 || ''

      let jyutping = region.粵拼 || ''
      if (!jyutping) {
        jyutping = [
          region.聲母 || '',
          region.韻核 || '',
          region.韻尾 || '',
          region.聲調 || ''
        ].join('').trim()
      }

      if (!jyutping && region.IPA) {
        jyutping = region.IPA
      }

      if (jyutping) {
        results.push({
          char: charData.字,
          location: locationName,
          jyutping,
          color: region.色,
          note: region.註,
          source: 'general'
        })
      }
    }
  }

  return results
}

/**
 * 從泛粵字表數據中提取發音
 */
function extractFromSheetData(
  entries: JyutdictSheetEntry[],
  columns: JyutdictColumn[],
  char: string
): CharPronunciationData['sheetEntries'] {
  if (!entries || entries.length === 0) {
    return []
  }

  const dataEntries = entries.filter(
    (entry) => entry && typeof entry === 'object' && entry.id
  )

  const columnMap = new Map<string, JyutdictColumn>()
  for (const col of columns) {
    columnMap.set(col.col, col)
  }

  return dataEntries.map((entry) => {
    const pronunciations: ExtractedPronunciation[] = []

    for (const [key, value] of Object.entries(entry)) {
      const column = columnMap.get(key)
      if (!column || column.is_city !== 1) continue

      const val = typeof value === 'string' ? value.trim() : ''
      if (!val || val === '_') continue

      const locationName = column.sub
        ? `${column.city}(${column.sub})`
        : column.city || key

      pronunciations.push({
        char: entry.繁 || char,
        location: locationName,
        jyutping: val,
        color: column.color,
        source: 'sheet'
      })
    }

    return {
      summary: entry.綜 as string | undefined,
      definition: entry.釋 as string | undefined,
      pronunciations
    }
  })
}

async function fetchSingleCharData(
  char: string,
  columns: JyutdictColumn[],
  signal?: AbortSignal
): Promise<CharPronunciationData> {
  const cached = charDataCache.get(char)
  if (cached) return cached

  const charData: CharPronunciationData = {
    char,
    generalPronunciations: [],
    sheetEntries: []
  }

  const [generalRes, sheetRes] = await Promise.allSettled([
    fetch(`/api/jyutdict/general?query=${encodeURIComponent(char)}`, { signal }),
    fetch(`/api/jyutdict/sheet?query=${encodeURIComponent(char)}`, { signal })
  ])

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError')
  }

  if (generalRes.status === 'fulfilled' && generalRes.value.ok) {
    try {
      const generalData: JyutdictGeneralCharacter[] = await generalRes.value.json()
      const first = generalData?.[0]
      if (first) {
        charData.generalPronunciations = extractFromGeneralData(first)
      }
    } catch (error) {
      console.warn(`Failed to parse general data for character: ${char}`, error)
    }
  }

  if (sheetRes.status === 'fulfilled' && sheetRes.value.ok) {
    try {
      const sheetData: JyutdictSheetEntry[] = await sheetRes.value.json()
      if (Array.isArray(sheetData) && sheetData.length > 0) {
        charData.sheetEntries = extractFromSheetData(sheetData, columns, char)
      }
    } catch (error) {
      console.warn(`Failed to parse sheet data for character: ${char}`, error)
    }
  }

  if (charData.generalPronunciations.length > 0 || charData.sheetEntries.length > 0) {
    if (charDataCache.size >= CHAR_CACHE_LIMIT) {
      const oldest = charDataCache.keys().next().value
      if (oldest !== undefined) charDataCache.delete(oldest)
    }
    charDataCache.set(char, charData)
  }

  return charData
}

/**
 * 查詢泛粵典並返回發音建議數據（過濾非漢字與 □，支援單字緩存與 AbortSignal）
 */
export async function queryJyutdict(
  headword: string,
  dialectName: string,
  signal?: AbortSignal
): Promise<CharPronunciationData[]> {
  if (!headword || !dialectName) {
    return []
  }

  const hanChars = Array.from(headword).filter(ch => ch !== '□' && /\p{Script=Han}/u.test(ch))
  if (hanChars.length === 0) return []

  const columns = await fetchColumns()
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')

  const uniqueChars = [...new Set(hanChars)]
  const charMap = new Map<string, CharPronunciationData>()

  await Promise.all(
    uniqueChars.map(async (char) => {
      const data = await fetchSingleCharData(char, columns, signal)
      charMap.set(char, data)
    })
  )

  return hanChars.map(char => charMap.get(char) ?? { char, generalPronunciations: [], sheetEntries: [] })
}

/**
 * 從字符數據中提取建議發音（根據方言）
 */
export function getSuggestedPronunciation(
  charData: CharPronunciationData[],
  dialectName: string
): string {
  const targetCities = DIALECT_TO_CITY_MAP[dialectName] || [dialectName]
  const pronunciations: string[] = []

  for (const data of charData) {
    let found = false

    for (const p of data.generalPronunciations) {
      if (p.jyutping && locationMatchesCity(p.location, targetCities)) {
        pronunciations.push(p.jyutping)
        found = true
        break
      }
    }

    if (!found && data.sheetEntries.length > 0) {
      const firstSheet = data.sheetEntries[0]
      if (firstSheet?.summary) {
        pronunciations.push(firstSheet.summary)
        found = true
      } else {
        for (const entry of data.sheetEntries) {
          for (const p of entry.pronunciations) {
            if (p.jyutping && locationMatchesCity(p.location, targetCities)) {
              pronunciations.push(p.jyutping)
              found = true
              break
            }
          }
          if (found) break
        }
      }
    }

    if (!found) {
      const firstGeneral = data.generalPronunciations[0]
      const firstSheet = data.sheetEntries[0]
      const firstSheetPron = firstSheet?.pronunciations[0]
      if (firstGeneral?.jyutping) {
        pronunciations.push(firstGeneral.jyutping)
      } else if (firstSheet?.summary) {
        pronunciations.push(firstSheet.summary)
      } else if (firstSheetPron?.jyutping) {
        pronunciations.push(firstSheetPron.jyutping)
      }
    }
  }

  return pronunciations.join(' ')
}

/**
 * Composable: 使用泛粵典功能
 */
export function useJyutdict() {
  const charData = ref<CharPronunciationData[]>([])
  const isLoading = ref(false)
  const error = ref<string | null>(null)

  async function query(headword: string, dialectName: string) {
    if (!headword || !dialectName) {
      charData.value = []
      return
    }

    isLoading.value = true
    error.value = null

    try {
      charData.value = await queryJyutdict(headword, dialectName)
    } catch (e) {
      error.value = e instanceof Error ? e.message : '查詢泛粵典失敗'
      charData.value = []
    } finally {
      isLoading.value = false
    }
  }

  function getSuggestion(dialectName: string): string {
    return getSuggestedPronunciation(charData.value, dialectName)
  }

  function clear() {
    charData.value = []
    error.value = null
  }

  return {
    charData: readonly(charData),
    isLoading: readonly(isLoading),
    error: readonly(error),
    query,
    getSuggestion,
    clear
  }
}
