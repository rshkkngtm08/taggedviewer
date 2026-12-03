import { createThumbnailBuffer } from './thumbnail'

/**
 * サムネイル生成専用ワーカー (`--thumbnail-worker` で起動)。
 * sharp のデコードと縮小をメインプロセスから追い出すためだけのプロセス。
 */
export async function startThumbnailWorker() {
  // parentPort は UtilityProcess、process は child_process.fork で使う
  const port = (process as any).parentPort || process

  const sendMessage = (message: unknown) => {
    if (port.postMessage) port.postMessage(message)
    else if (port.send) port.send(message)
  }

  if (!port.on) {
    console.error('[ThumbnailWorker] No communication port found.')
    process.exit(1)
  }
  if (port.start) port.start()

  port.on('message', async (event: any) => {
    // UtilityProcess は { data } で包んで届く
    const message = event && typeof event === 'object' && 'data' in event ? event.data : event
    if (!message) return

    if (message.type === 'THUMB') {
      try {
        const buffer = await createThumbnailBuffer(message.payload.filepath)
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
