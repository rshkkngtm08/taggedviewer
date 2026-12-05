import * as electron from 'electron'
import { join } from 'path'
import { fork } from 'child_process'

const IDLE_TIMEOUT = 5 * 60 * 1000 // 5 minutes
const STARTUP_TIMEOUT = 60 * 1000 // 60 seconds
const INFERENCE_TIMEOUT = 2 * 60 * 1000 // 2 minutes

let worker: any = null
let idleTimer: NodeJS.Timeout | null = null
let startupTimer: NodeJS.Timeout | null = null
let readyResolve: ((value: any) => void) | null = null
let readyReject: ((reason?: any) => void) | null = null
let readyPromise: Promise<any> | null = null
let isReady = false

interface Request {
  resolve: (value: string[]) => void
  reject: (reason?: any) => void
}
const pendingRequests = new Map<string, Request>()

function clearTimers() {
  if (idleTimer) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
  if (startupTimer) {
    clearTimeout(startupTimer)
    startupTimer = null
  }
}

/** ワーカーを破棄し、待機中のリクエストをすべて失敗させる */
function failWorker(reason: Error, rejectReady = true) {
  const reject = readyReject
  clearTimers()
  worker = null
  readyPromise = null
  readyResolve = null
  readyReject = null
  isReady = false
  if (rejectReady && reject) reject(reason)
  pendingRequests.forEach((req) => req.reject(reason))
  pendingRequests.clear()
}

async function spawnWorker(): Promise<any> {
  if (worker && isReady) return worker
  if (readyPromise) return readyPromise

  readyPromise = new Promise((resolve, reject) => {
    readyResolve = resolve
    readyReject = reject
  })

  const scriptPath = electron.app?.isPackaged
    ? join(__dirname, 'index.js')
    : join(process.cwd(), 'out', 'main', 'index.js')

  console.log(`[WD14 Manager] Spawning self as worker: ${scriptPath}`)

  const args = ['--worker-mode']

  try {
    if (electron.utilityProcess) {
      worker = electron.utilityProcess.fork(scriptPath, args, {
        stdio: 'inherit',
      })
    } else {
      // Fallback for test environment where utilityProcess is not available
      console.log('[WD14 Manager] utilityProcess not available, falling back to child_process.fork')
      worker = fork(scriptPath, args, {
        stdio: 'inherit',
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      })
    }
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e))
    // failWorker は readyPromise を null にするため、先に参照を保持する。
    // 保持しないと reject 済み Promise が捨てられ、呼び出し側には汎用エラーだけが届く
    const promise = readyPromise
    failWorker(err)
    return promise
  }

  const onMessage = (message: any) => {
    const { type, payload, id } = message
    if (type === 'TAG_IMAGE_RESULT') {
      const req = pendingRequests.get(id)
      if (req) {
        pendingRequests.delete(id)
        if (message.error) {
          // 推論の失敗を「タグ 0 件の成功」にしない
          console.error(`[WD14 Manager] Inference failed for id: ${id}: ${message.error}`)
          req.reject(new Error(String(message.error)))
        } else {
          const tags = Array.isArray(payload) ? payload : []
          console.log(`[WD14 Manager] Received result for id: ${id} (${tags.length} tags)`)
          req.resolve(tags)
        }
      }
    } else if (type === 'READY') {
      console.log('[WD14 Manager] Worker is READY')
      isReady = true
      if (startupTimer) {
        clearTimeout(startupTimer)
        startupTimer = null
      }
      const resolve = readyResolve
      readyResolve = null
      readyReject = null
      if (resolve) resolve(worker)
    }
    resetIdleTimer()
  }

  if (worker.on) {
    worker.on('message', onMessage)
    worker.on('error', (err: any) => {
      console.error('[WD14 Manager] Worker error:', err)
      failWorker(err instanceof Error ? err : new Error(String(err)))
    })
    worker.on('exit', (code: number) => {
      console.log(`[WD14 Manager] Worker exited with code: ${code}`)
      const wasReady = isReady
      // READY 前に落ちた場合は起動待ちを失敗させる
      failWorker(new Error(`Worker exited with code ${code}`), !wasReady)
    })
  }

  // READY が来ないまま固まるのを防ぐ
  startupTimer = setTimeout(() => {
    console.error('[WD14 Manager] Worker startup timed out')
    const w = worker
    failWorker(new Error('WD14 worker startup timed out'))
    if (w) w.kill()
  }, STARTUP_TIMEOUT)

  return readyPromise
}

function sendMessage(w: any, message: any) {
  if (w.postMessage) w.postMessage(message)
  else if (w.send) w.send(message)
}

function resetIdleTimer() {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    if (worker && pendingRequests.size === 0) {
      console.log('[WD14 Manager] Worker idle for 5 mins, terminating...')
      const w = worker
      failWorker(new Error('Worker terminated after idle timeout'), false)
      if (w) w.kill()
    }
  }, IDLE_TIMEOUT)
}

export async function tagImageWD14(
  imagePath: string,
  customUserDataPath?: string
): Promise<string[]> {
  const w = await spawnWorker()
  if (!w) throw new Error('WD14 worker is not available')

  const id = Math.random().toString(36).substring(7)
  const userDataPath =
    customUserDataPath ||
    (electron.app ? electron.app.getPath('userData') : join(process.cwd(), 'out', 'test-user-data'))

  return new Promise((resolve, reject) => {
    // ワーカーがハングすると待ち続けてキューが止まるので、リクエスト単位で打ち切る
    const timer = setTimeout(() => {
      pendingRequests.delete(id)
      const err = new Error('WD14 inference timed out')
      reject(err)
      console.error('[WD14 Manager] Inference timed out; restarting the worker')
      const stale = worker
      failWorker(err, false)
      if (stale) stale.kill()
    }, INFERENCE_TIMEOUT)

    pendingRequests.set(id, {
      resolve: (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      reject: (reason) => {
        clearTimeout(timer)
        reject(reason)
      },
    })
    console.log(`[WD14 Manager] Sending TAG_IMAGE for: ${imagePath} (id: ${id})`)
    sendMessage(w, {
      type: 'TAG_IMAGE',
      payload: { imagePath, userDataPath },
      id,
    })
    resetIdleTimer()
  })
}
