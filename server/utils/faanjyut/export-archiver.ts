/// <reference path="../../types/archiver.d.ts" />
/**
 * archiver 流式 ZIP 輸出適配器（P5 backup 導出用；§10.2 流式 ZIP）。
 *
 * 初始化即向 archive 與 output 綁定常駐 error 監聽，避免 writeFile 階段的底層 I/O
 * 或壓縮錯誤成為未捕獲異常；僅在 output close 事件後才標記 finalized；
 * abort 無條件銷毀流並等待 close 釋放文件句柄後再異步刪除半成品 ZIP。
 */
import { createWriteStream } from 'node:fs'
import { stat, unlink } from 'node:fs/promises'
import { Readable } from 'node:stream'
import archiver from 'archiver'
import type { ExportOutput } from './export-backup'

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value))
}

export function createArchiverExportOutput(zipPath: string): ExportOutput {
  const archive = archiver('zip', { zlib: { level: 6 } })
  const output = createWriteStream(zipPath)

  let streamError: Error | null = null
  let finalized = false
  let closed = false
  let pendingReject: ((error: Error) => void) | null = null

  const closedPromise = new Promise<void>((resolve) => {
    output.once('close', () => {
      closed = true
      resolve()
    })
  })

  const onStreamError = (err: unknown) => {
    const error = toError(err)
    if (!streamError) streamError = error
    if (pendingReject) {
      const reject = pendingReject
      pendingReject = null
      reject(streamError)
    }
  }

  // 常駐錯誤監聽，涵蓋整個 writeFile 與 finalize 生命週期
  archive.on('error', onStreamError)
  output.on('error', onStreamError)
  archive.pipe(output)

  return {
    async writeFile(name, lines) {
      if (streamError) throw streamError
      const readable = Readable.from(lines)
      await new Promise<void>((resolve, reject) => {
        let settled = false
        const finish = (err?: unknown) => {
          if (settled) return
          settled = true
          if (pendingReject === fail) pendingReject = null
          if (err) reject(toError(err))
          else resolve()
        }
        const fail = (err: Error) => {
          readable.destroy(err)
          finish(err)
        }
        pendingReject = fail
        readable.once('error', (err) => finish(err))
        readable.once('end', () => finish())
        archive.append(readable, { name })
        if (streamError) fail(streamError)
      })
    },
    async finalize() {
      if (streamError) throw streamError
      await new Promise<void>((resolve, reject) => {
        let settled = false
        const finish = (err?: unknown) => {
          if (settled) return
          settled = true
          if (pendingReject === fail) pendingReject = null
          if (err) reject(toError(err))
          else resolve()
        }
        const fail = (err: Error) => finish(err)
        pendingReject = fail
        closedPromise.then(() => {
          if (streamError) finish(streamError)
          else finish()
        })
        void archive.finalize().catch(fail)
        if (streamError) fail(streamError)
      })
      finalized = true
      const info = await stat(zipPath)
      return { fileSize: info.size }
    },
    async abort() {
      if (!finalized || !closed) {
        try {
          archive.abort()
        } catch {
          // ignore abort errors during cleanup
        }
        if (!output.destroyed) {
          output.destroy()
        }
        if (!closed) {
          await closedPromise
        }
      }
      await unlink(zipPath).catch(() => {})
    }
  }
}
