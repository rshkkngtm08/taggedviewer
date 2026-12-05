// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'events'

const state = vi.hoisted(() => ({ worker: null as any }))

vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '' },
  utilityProcess: { fork: () => state.worker },
}))

class FakeWorker extends EventEmitter {
  sent: any[] = []
  kill = vi.fn()
  postMessage(message: any) {
    this.sent.push(message)
  }
}

const createWorker = () => {
  const worker = new FakeWorker()
  state.worker = worker
  return worker
}

const request = (worker: FakeWorker) => worker.sent.find((message) => message.type === 'TAG_IMAGE')

const startTagging = async (worker: FakeWorker) => {
  const { tagImageWD14 } = await import('./wd14')
  const promise = tagImageWD14('C:/img/a.png', 'C:/tmp/user-data')
  await vi.advanceTimersByTimeAsync(0)
  worker.emit('message', { type: 'READY' })
  await vi.advanceTimersByTimeAsync(0)
  // promise を await すると未解決のまま止まるので、包んで返す
  return { promise }
}

describe('tagImageWD14', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('ワーカーが返した error を reject として返す', async () => {
    const worker = createWorker()
    const { promise } = await startTagging(worker)
    const pending = request(worker)
    expect(pending).toBeTruthy()

    worker.emit('message', {
      type: 'TAG_IMAGE_RESULT',
      id: pending.id,
      payload: [],
      error: 'CUDA out of memory',
    })

    await expect(promise).rejects.toThrow('CUDA out of memory')
  })

  it('タグが 0 件なら空配列で解決する', async () => {
    const worker = createWorker()
    const { promise } = await startTagging(worker)
    const pending = request(worker)

    worker.emit('message', { type: 'TAG_IMAGE_RESULT', id: pending.id, payload: [] })

    await expect(promise).resolves.toEqual([])
  })

  it('応答がなければタイムアウトしてワーカーを落とす', async () => {
    const worker = createWorker()
    const { promise } = await startTagging(worker)
    expect(request(worker)).toBeTruthy()

    const assertion = expect(promise).rejects.toThrow(/timed out/i)
    await vi.advanceTimersByTimeAsync(2 * 60 * 1000)
    await assertion

    expect(worker.kill).toHaveBeenCalled()
  })
})
