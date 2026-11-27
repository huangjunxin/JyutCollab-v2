/**
 * 例句粵拼自動生成
 *
 * 與詞頭粵拼生成共用 queryJyutdict + getSuggestedPronunciation，
 * 但在逐字之間加入延遲，避免長例句發出過多請求壓垮泛粵典服務器。
 * 結果直接返回——不顯示來源、不彈出建議行。
 */
import { onUnmounted } from 'vue'
import { queryJyutdict, getSuggestedPronunciation } from './useJyutdict'

const CN_PUNCTUATION_TO_EN: Record<string, string> = {
  '，': ',',
  '。': '.',
  '！': '!',
  '？': '?',
  '；': ';',
  '：': ':',
  '、': ',',
  '（': '(',
  '）': ')',
  '【': '[',
  '】': ']',
  '「': '"',
  '」': '"',
  '『': '"',
  '』': '"',
  '…': '...',
  '—': '—',
  '～': '~',
}

const NO_SPACE_BEFORE = /^[,.!?;:)\]」』】》>%]$/

function joinJyutpingTokens(tokens: string[]): string {
  let out = ''
  for (const token of tokens) {
    if (!token) continue
    if (NO_SPACE_BEFORE.test(token)) {
      out = out.trimEnd() + token + ' '
    } else if (/^[(\[「『【《<]$/.test(token)) {
      out += token
    } else {
      out += token + ' '
    }
  }
  return out.trim()
}

export function useExampleJyutping() {
  const isLoading = ref(false)
  const error = ref<string | null>(null)

  let abortController: AbortController | null = null

  async function generate(
    text: string,
    dialectName: string,
    onProgress?: (partial: string) => void,
    delayMs: number = 400
  ): Promise<string> {
    if (!text || !dialectName) return ''

    abortController?.abort()
    const currentController = new AbortController()
    abortController = currentController
    const signal = currentController.signal

    isLoading.value = true
    error.value = null

    try {
      const chars = [...text]
      const results: string[] = []

      for (let i = 0; i < chars.length; i++) {
        if (signal.aborted) break

        const char = chars[i]!
        if (!char) continue

        if (/\p{Script=Han}/u.test(char)) {
          try {
            const charData = await queryJyutdict(char, dialectName, signal)
            if (signal.aborted) break
            const pronunciation = getSuggestedPronunciation(charData, dialectName)
            results.push(pronunciation || `[${char}]`)
          } catch (e: any) {
            if (e?.name === 'AbortError' || signal.aborted) throw e
            results.push(`[${char}]`)
          }

          if (onProgress && !signal.aborted) {
            onProgress(joinJyutpingTokens(results))
          }

          const hasRemainingHan = chars.slice(i + 1).some(c => /\p{Script=Han}/u.test(c))
          if (delayMs > 0 && hasRemainingHan) {
            await new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, delayMs)
              signal.addEventListener('abort', () => {
                clearTimeout(timer)
                resolve()
              }, { once: true })
            })
            if (signal.aborted) break
          }
        } else if (CN_PUNCTUATION_TO_EN[char] !== undefined) {
          results.push(CN_PUNCTUATION_TO_EN[char])
          if (onProgress && !signal.aborted) {
            onProgress(joinJyutpingTokens(results))
          }
        }
      }

      if (signal.aborted) return ''
      return joinJyutpingTokens(results)
    } catch (e: any) {
      if (e?.name === 'AbortError' || signal.aborted) return ''
      error.value = e instanceof Error ? e.message : '生成粵拼失敗'
      return ''
    } finally {
      if (abortController === currentController) {
        isLoading.value = false
        abortController = null
      }
    }
  }

  function cancel() {
    abortController?.abort()
    abortController = null
    isLoading.value = false
  }

  onUnmounted(cancel)

  return {
    isLoading: readonly(isLoading),
    error: readonly(error),
    generate,
    cancel
  }
}
