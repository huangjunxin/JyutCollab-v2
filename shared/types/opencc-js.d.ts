declare module 'opencc-js' {
  export type Locale = 'cn' | 'hk' | 'tw' | 'twp' | 'jp' | 't'
  export type DictLike = string | string[][]
  export type DictGroup = DictLike[]

  export interface ConverterOptions {
    from: Locale
    to: Locale
  }

  export type ConvertText = (text: string) => string

  export function Converter(options: ConverterOptions): ConvertText
  export function ConverterFactory(...dictGroups: DictGroup[]): ConvertText
  export function CustomConverter(dict: string[][]): ConvertText
  export function HTMLConverter(
    converter: ConvertText,
    rootNode: HTMLElement,
    fromLangTag: string,
    toLangTag: string
  ): {
    convert: () => void
    restore: () => void
  }
}
