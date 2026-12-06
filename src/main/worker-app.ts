import { join } from 'path'
import { existsSync, mkdirSync, readFileSync } from 'fs'
import { createModelLoader, downloadToFile } from './model-cache'
import { createSessionWithFallback } from './inference-session'

/** UtilityProcess の parentPort と child_process の process で共通に使う部分 */
interface WorkerPort {
  on?: (event: 'message', listener: (event: unknown) => void) => void
  postMessage?: (message: unknown) => void
  send?: (message: unknown) => void
  start?: () => void
}

/** メインから届く指示。別プロセスなので中身は検証してから使う */
type WorkerMessage = {
  type?: unknown
  id?: unknown
  payload?: unknown
}

/** parentPort は UtilityProcess では { data } で包まれ、fork では本体がそのまま届く */
function unwrapMessage(event: unknown): WorkerMessage | null {
  const value =
    event && typeof event === 'object' && 'data' in event
      ? (event as { data: unknown }).data
      : event
  return value && typeof value === 'object' ? (value as WorkerMessage) : null
}

export async function startWorkerMode() {
  if (process.env.NODE_ENV === 'production' && process.env.TAGGEDVIEWER_DEBUG !== '1') {
    console.log = () => {}
  }

  // parentPort is available in UtilityProcess, process is available in normal fork
  const parentPort = (process as unknown as { parentPort?: WorkerPort }).parentPort
  const port: WorkerPort = parentPort ?? (process as unknown as WorkerPort)

  function sendMessage(target: WorkerPort, message: unknown) {
    if (target.postMessage) target.postMessage(message)
    else target.send?.(message)
  }

  if (!port.on) {
    console.error(
      '[Worker] No communication port found. This script should be run as a utilityProcess or fork.'
    )
    process.exit(1)
  }

  if (port.start) port.start()

  let onnx: typeof import('onnxruntime-node') | null = null
  let sharp: typeof import('sharp') | null = null
  let session: import('onnxruntime-node').InferenceSession | null = null
  let tags: string[] = []

  const MODEL_URL =
    'https://huggingface.co/SmilingWolf/wd-v1-4-convnext-tagger-v2/resolve/main/model.onnx'
  const TAGS_URL =
    'https://huggingface.co/SmilingWolf/wd-v1-4-convnext-tagger-v2/resolve/main/selected_tags.csv'

  // 同時に TAG_IMAGE が届いても InferenceSession は 1 回しか作らない
  let modelDir: string | null = null
  const loadSession = createModelLoader(async () => {
    if (!onnx) {
      console.log('[Worker] Loading onnxruntime-node...')
      onnx = require('onnxruntime-node') as typeof import('onnxruntime-node')
    }
    if (!sharp) {
      console.log('[Worker] Loading sharp...')
      sharp = require('sharp') as typeof import('sharp')
    }

    const onnxRuntime = onnx

    const dir = modelDir as string
    const paths = {
      dir,
      model: join(dir, 'wd-v1-4-convnext-tagger-v2.onnx'),
      tags: join(dir, 'selected_tags.csv'),
    }
    if (!existsSync(paths.dir)) {
      console.log(`[Worker] Creating directory: ${paths.dir}`)
      mkdirSync(paths.dir, { recursive: true })
    }

    if (!existsSync(paths.model)) {
      console.log(`[Worker] Model missing. Starting download from: ${MODEL_URL}`)
      await downloadToFile(MODEL_URL, paths.model)
      console.log(`[Worker] Model download complete: ${paths.model}`)
    }
    if (!existsSync(paths.tags)) {
      console.log(`[Worker] Tags CSV missing. Starting download from: ${TAGS_URL}`)
      await downloadToFile(TAGS_URL, paths.tags)
      console.log(`[Worker] Tags CSV download complete.`)
    }

    console.log('[Worker] Initializing ONNX InferenceSession (this may take a few seconds)...')
    const csv = readFileSync(paths.tags, 'utf-8')
    tags = csv
      .split('\n')
      .map((l) => l.split(',')[1])
      .filter((t): t is string => !!t && t !== 'name')
    session = await createSessionWithFallback(
      (modelPath, executionProviders) =>
        onnxRuntime.InferenceSession.create(modelPath, {
          executionProviders,
          logSeverityLevel: 3,
        }),
      paths.model,
      process.platform,
      (message) => console.log(message)
    )
    console.log('[Worker] ONNX InferenceSession ready.')
    return session
  })

  async function loadModel(userDataPath: string) {
    if (!modelDir) modelDir = join(userDataPath, 'models')
    return loadSession()
  }

  port.on('message', async (event: unknown) => {
    const message = unwrapMessage(event)
    if (!message) {
      console.log('[Worker] Received empty or invalid message:', event)
      return
    }

    const { type, payload, id } = message
    console.log(`[Worker] Received message type: ${type} (id: ${id})`)

    if (type === 'TAG_IMAGE') {
      try {
        const { imagePath, userDataPath } = payload as { imagePath: string; userDataPath: string }
        console.log(`[Worker] Processing TAG_IMAGE for: ${imagePath}`)
        const sess = await loadModel(userDataPath)
        const sharpLib = sharp
        if (!sharpLib) throw new Error('sharp is not loaded')
        const size = 448
        console.log(`[Worker] Image preprocessing...`)
        const { data } = await sharpLib(imagePath)
          .resize(size, size, { fit: 'fill' })
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true })
        const floatData = new Float32Array(1 * size * size * 3)
        for (let i = 0; i < size * size; i++) {
          floatData[i * 3] = data[i * 4 + 2]
          floatData[i * 3 + 1] = data[i * 4 + 1]
          floatData[i * 3 + 2] = data[i * 4]
        }
        const onnxRuntime = onnx
        if (!onnxRuntime) throw new Error('onnxruntime-node is not loaded')
        console.log(`[Worker] Running inference...`)
        const results = await sess.run({
          [sess.inputNames[0]]: new onnxRuntime.Tensor('float32', floatData, [1, size, size, 3]),
        })
        const output = results[sess.outputNames[0]].data as Float32Array
        const finalTags: string[] = []
        for (let j = 0; j < output.length; j++)
          if (output[j] > 0.35 && tags[j]) finalTags.push(tags[j])
        console.log(`[Worker] Done. Found ${finalTags.length} tags.`)
        sendMessage(port, { type: 'TAG_IMAGE_RESULT', payload: finalTags, id })
      } catch (err) {
        console.error('[Worker] Tagging error:', err)
        sendMessage(port, { type: 'TAG_IMAGE_RESULT', payload: [], id, error: String(err) })
      }
    } else if (type === 'SHUTDOWN') {
      console.log('[Worker] Shutting down...')
      process.exit(0)
    }
  })

  // Notify main process that we are ready
  sendMessage(port, { type: 'READY' })
  console.log('[Worker] Started and listening...')
}
