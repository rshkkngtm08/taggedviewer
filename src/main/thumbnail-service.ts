import { createThumbnailBuffer } from './thumbnail'

/** UtilityProcess / child_process のどちらでも使える最小限の口 */
export interface ThumbnailTransport {
  postMessage(message: unknown): void
  on(event: 'message' | 'error' | 'exit', listener: (...args: unknown[]) => void): void
  kill(): void
}

export interface ThumbnailServiceOptions {
  /** ワーカーを起動する。呼ばれたときに起動する (遅延起動) */
  spawn: () => ThumbnailTransport
  /** ワーカーが使えないときにメインプロセスで生成する */
  localFallback?: (filePath: string) => Promise<Buffer>
  startupTimeoutMs?: number
  idleTimeoutMs?: number
  requestTimeoutMs?: number
}

interface WorkerMessage {
  type: string
  id?: unknown
  payload?: unknown
  error?: unknown
}

const isWorkerMessage = (value: unknown): value is WorkerMessage => {
  if (typeof value !== 'object' || value === null) return false
  return typeof (value as { type?: unknown }).type === 'string'
}

interface PendingRequest {
  filePath: string
  resolve: (buffer: Buffer) => void
  reject: (reason: Error) => void
  timer: NodeJS.Timeout
}

const DEFAULT_STARTUP_TIMEOUT = 10_000
const DEFAULT_IDLE_TIMEOUT = 60_000
const DEFAULT_REQUEST_TIMEOUT = 15_000

/**
 * サムネイル生成をワーカープロセスへ逃がす。
 * ワーカーが起動しない・落ちた・失敗した場合はメインプロセス内で生成して返す。
 */
export class ThumbnailService {
  private worker: ThumbnailTransport | null = null
  private ready = false
  private pending = new Map<string, PendingRequest>()
  private readyWaiters: { resolve: () => void; reject: (reason: Error) => void }[] = []
  private startupTimer: NodeJS.Timeout | null = null
  private idleTimer: NodeJS.Timeout | null = null
  private sequence = 0
  private disposed = false

  private readonly spawn: () => ThumbnailTransport
  private readonly localFallback: (filePath: string) => Promise<Buffer>
  private readonly startupTimeoutMs: number
  private readonly idleTimeoutMs: number
  private readonly requestTimeoutMs: number

  constructor(options: ThumbnailServiceOptions) {
    this.spawn = options.spawn
    this.localFallback = options.localFallback ?? createThumbnailBuffer
    this.startupTimeoutMs = options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT
  }

  /** 1 枚分のサムネイル (JPEG) を返す。ワーカーが使えなければメインプロセスで生成する */
  async createThumbnail(filePath: string): Promise<Buffer> {
    try {
      await this.ensureWorker()
      return await this.request(filePath)
    } catch (err) {
      console.warn('[Thumbnail] worker unavailable, generating in main process:', err)
      return this.localFallback(filePath)
    }
  }

  dispose() {
    this.disposed = true
    this.clearTimers()
    this.failAll(new Error('Thumbnail service disposed'))
    const worker = this.worker
    this.worker = null
    this.ready = false
    if (worker) worker.kill()
  }

  private async ensureWorker(): Promise<void> {
    if (this.disposed) throw new Error('Thumbnail service disposed')
    if (this.worker && this.ready) return
    if (!this.worker) this.startWorker()
    if (this.ready) return

    // 起動待ちのリクエストは複数同時に来るので、全部保持して一斉に解決する
    return new Promise<void>((resolve, reject) => {
      this.readyWaiters.push({ resolve, reject })
    })
  }

  private startWorker() {
    const worker = this.spawn()
    console.log('[Thumbnail] spawning worker process')
    this.worker = worker
    this.ready = false

    worker.on('message', (message) => this.onMessage(message))
    worker.on('error', (err: unknown) => {
      console.error('[Thumbnail] worker error:', err)
      this.handleWorkerLoss(err instanceof Error ? err : new Error(String(err)))
    })
    worker.on('exit', (code: unknown) => {
      this.handleWorkerLoss(new Error(`Thumbnail worker exited (${String(code)})`))
    })

    this.startupTimer = setTimeout(() => {
      this.handleWorkerLoss(new Error('Thumbnail worker startup timed out'))
    }, this.startupTimeoutMs)
  }

  private onMessage(message: unknown) {
    if (!isWorkerMessage(message)) return

    if (message.type === 'READY') {
      console.log('[Thumbnail] worker ready')
      this.ready = true
      this.clearStartupTimer()
      const waiters = this.readyWaiters
      this.readyWaiters = []
      for (const waiter of waiters) waiter.resolve()
      this.resetIdleTimer()
      return
    }

    if (message.type !== 'THUMB_RESULT' || typeof message.id !== 'string') return

    const request = this.pending.get(message.id)
    if (!request) return
    this.pending.delete(message.id)
    clearTimeout(request.timer)

    if (message.error || !message.payload) {
      // 画像側の問題はメインプロセスでも同じなので、フォールバックに任せる
      const reason = typeof message.error === 'string' ? message.error : null
      request.reject(new Error(reason ?? 'Thumbnail worker returned no data'))
    } else {
      request.resolve(Buffer.from(message.payload as Uint8Array))
    }
    this.resetIdleTimer()
  }

  private request(filePath: string): Promise<Buffer> {
    const worker = this.worker
    if (!worker) return Promise.reject(new Error('Thumbnail worker is not running'))

    const id = `thumb-${++this.sequence}`
    return new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('Thumbnail request timed out'))
      }, this.requestTimeoutMs)

      this.pending.set(id, { filePath, resolve, reject, timer })
      worker.postMessage({ type: 'THUMB', id, payload: { filepath: filePath } })
    })
  }

  private handleWorkerLoss(reason: Error) {
    const worker = this.worker
    this.worker = null
    this.ready = false
    this.clearTimers()

    const waiters = this.readyWaiters
    this.readyWaiters = []
    for (const waiter of waiters) waiter.reject(reason)

    this.failAll(reason)
    if (worker) {
      try {
        worker.kill()
      } catch {
        // すでに終了している場合は無視
      }
    }
  }

  private failAll(reason: Error) {
    for (const request of this.pending.values()) {
      clearTimeout(request.timer)
      request.reject(reason)
    }
    this.pending.clear()
  }

  private resetIdleTimer() {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      if (this.pending.size > 0 || !this.worker) return
      const worker = this.worker
      this.worker = null
      this.ready = false
      this.clearTimers()
      try {
        worker.kill()
      } catch {
        // すでに終了している場合は無視
      }
    }, this.idleTimeoutMs)
  }

  private clearStartupTimer() {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer)
      this.startupTimer = null
    }
  }

  private clearTimers() {
    this.clearStartupTimer()
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
  }
}
