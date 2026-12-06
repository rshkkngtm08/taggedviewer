import { createThumbnailBuffer } from './thumbnail'

/** UtilityProcess の `parentPort` と child_process の `process` の共通部分 */
type WorkerPort = {
  on(event: 'message', listener: (event: unknown) => void): unknown
  postMessage?: (message: unknown) => void
  send?: (message: unknown) => void
  start?: () => void
}

type IncomingMessage = {
  type: string
  id?: unknown
  payload?: unknown
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** UtilityProcess は { data } で包んで届く */
const unwrapMessage = (event: unknown): unknown =>
  isRecord(event) && 'data' in event ? event.data : event

const readMessage = (value: unknown): IncomingMessage | null => {
  if (!isRecord(value) || typeof value.type !== 'string') return null
  return { type: value.type, id: value.id, payload: value.payload }
}

/**
 * サムネイル生成専用ワーカー (`--thumbnail-worker` で起動)。
 * sharp のデコードと縮小をメインプロセスから追い出すためだけのプロセス。
 */
export async function startThumbnailWorker() {
  // parentPort は UtilityProcess、process は child_process.fork で使う
  const port = ((process as { parentPort?: WorkerPort }).parentPort ?? process) as WorkerPort

  const sendMessage = (message: unknown) => {
    if (port.postMessage) port.postMessage(message)
    else if (port.send) port.send(message)
  }

  if (!port.on) {
    console.error('[ThumbnailWorker] No communication port found.')
    process.exit(1)
  }
  if (port.start) port.start()

  port.on('message', async (event) => {
    const message = readMessage(unwrapMessage(event))
    if (!message) return

    if (message.type === 'THUMB') {
      const filepath = isRecord(message.payload) ? message.payload.filepath : null
      if (typeof filepath !== 'string') {
        sendMessage({ type: 'THUMB_RESULT', id: message.id, error: 'Invalid thumbnail request' })
        return
      }
      try {
        const buffer = await createThumbnailBuffer(filepath)
        sendMessage({ type: 'THUMB_RESULT', id: message.id, payload: buffer })
      } catch (err) {
        sendMessage({ type: 'THUMB_RESULT', id: message.id, error: String(err) })
      }
    } else if (message.type === 'SHUTDOWN') {
      process.exit(0)
    }
  })

  sendMessage({ type: 'READY' })
}
