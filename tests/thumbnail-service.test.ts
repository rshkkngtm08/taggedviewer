// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'events'
import { ThumbnailService, type ThumbnailTransport } from '../src/main/thumbnail-service'

class FakeWorker extends EventEmitter implements ThumbnailTransport {
  sent: any[] = []
  killed = false

  postMessage(message: unknown) {
    this.sent.push(message)
  }

  kill() {
    this.killed = true
    this.emit('exit', 0)
  }

  reply(message: unknown) {
    this.emit('message', message)
  }

  requests() {
    return this.sent.filter((m) => m.type === 'THUMB')
  }
}

const setup = (
  options: { ready?: boolean; localFallback?: (p: string) => Promise<Buffer> } = {}
) => {
  const worker = new FakeWorker()
  const localFallback = options.localFallback ?? vi.fn(async () => Buffer.from('local-fallback'))
  const service = new ThumbnailService({
    spawn: () => {
      if (options.ready !== false) setTimeout(() => worker.reply({ type: 'READY' }), 0)
      return worker
    },
    localFallback,
    startupTimeoutMs: 200,
    idleTimeoutMs: 10_000,
    requestTimeoutMs: 500,
  })
  return { worker, service, localFallback }
}

const waitForRequest = async (worker: FakeWorker, count = 1) => {
  await vi.waitFor(() => expect(worker.requests()).toHaveLength(count))
  return worker.requests()
}

describe('ThumbnailService', () => {
  it('sends the file path to the worker and resolves with the returned bytes', async () => {
    const { worker, service } = setup()

    const promise = service.createThumbnail('/lib/a.png')
    const [request] = await waitForRequest(worker)
    expect(request.payload).toEqual({ filepath: '/lib/a.png' })

    worker.reply({ type: 'THUMB_RESULT', id: request.id, payload: new Uint8Array([1, 2, 3]) })

    await expect(promise).resolves.toEqual(Buffer.from([1, 2, 3]))
    service.dispose()
  })

  it('matches concurrent responses to their own requests', async () => {
    const { worker, service } = setup()

    const first = service.createThumbnail('/lib/a.png')
    const second = service.createThumbnail('/lib/b.png')
    const [reqA, reqB] = await waitForRequest(worker, 2)

    // 応答の順序は入れ替わることがある
    worker.reply({ type: 'THUMB_RESULT', id: reqB.id, payload: new Uint8Array([2]) })
    worker.reply({ type: 'THUMB_RESULT', id: reqA.id, payload: new Uint8Array([1]) })

    await expect(first).resolves.toEqual(Buffer.from([1]))
    await expect(second).resolves.toEqual(Buffer.from([2]))
    service.dispose()
  })

  it('falls back to in-process generation when the worker reports an error', async () => {
    const { worker, service, localFallback } = setup()

    const promise = service.createThumbnail('/lib/broken.png')
    const [request] = await waitForRequest(worker)
    worker.reply({ type: 'THUMB_RESULT', id: request.id, error: 'unsupported image' })

    await expect(promise).resolves.toEqual(Buffer.from('local-fallback'))
    expect(localFallback).toHaveBeenCalledWith('/lib/broken.png')
    service.dispose()
  })

  it('falls back when the worker dies before answering', async () => {
    const { worker, service, localFallback } = setup()

    const promise = service.createThumbnail('/lib/a.png')
    await waitForRequest(worker)

    worker.emit('error', new Error('worker crashed'))

    await expect(promise).resolves.toEqual(Buffer.from('local-fallback'))
    expect(localFallback).toHaveBeenCalledWith('/lib/a.png')
    service.dispose()
  })

  it('falls back when the worker never becomes ready', async () => {
    const { service, localFallback } = setup({ ready: false })

    await expect(service.createThumbnail('/lib/a.png')).resolves.toEqual(
      Buffer.from('local-fallback')
    )
    expect(localFallback).toHaveBeenCalledWith('/lib/a.png')
    service.dispose()
  })

  it('terminates the worker on dispose', async () => {
    const { worker, service } = setup()

    const promise = service.createThumbnail('/lib/a.png')
    const [request] = await waitForRequest(worker)
    worker.reply({ type: 'THUMB_RESULT', id: request.id, payload: new Uint8Array([9]) })
    await promise

    service.dispose()
    expect(worker.killed).toBe(true)
  })
})
