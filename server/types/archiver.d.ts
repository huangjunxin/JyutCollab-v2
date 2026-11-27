declare module 'archiver' {
  import type { Stats } from 'node:fs'
  import type { Readable, Transform } from 'node:stream'

  export type Format = 'zip' | 'tar' | 'json'

  export interface ArchiverOptions {
    statConcurrency?: number
    zlib?: {
      level?: number
      [key: string]: unknown
    }
    gzip?: boolean
    gzipOptions?: Record<string, unknown>
    store?: boolean
    comment?: string
    forceLocalTime?: boolean
    forceZip64?: boolean
    namePrependSlash?: boolean
    highWaterMark?: number
  }

  export interface EntryData {
    name: string
    date?: string | Date
    mode?: number
    prefix?: string
    stats?: Stats
  }

  export interface Archiver extends Transform {
    append(source: string | Buffer | Readable, data: EntryData): this
    file(filepath: string, data: EntryData): this
    directory(
      dirpath: string,
      destpath: string | false,
      data?: Partial<EntryData> | ((entry: EntryData) => EntryData | false)
    ): this
    glob(pattern: string, options?: Record<string, unknown>, data?: Partial<EntryData>): this
    symlink(filepath: string, target: string, mode?: number): this
    finalize(): Promise<void>
    abort(): this
    pointer(): number
  }

  function archiver(format: Format, options?: ArchiverOptions): Archiver
  namespace archiver {
    export function create(format: Format, options?: ArchiverOptions): Archiver
    export function isRegisteredFormat(format: string): boolean
  }

  export default archiver
}
