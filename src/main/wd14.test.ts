// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { EventEmitter } from 'events'

const forkMock = vi.fn()

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => '/tmp/taggedviewer-wd14-test',
  },
  utilityProcess: {
    fork: (...args: unknown[]) => forkMock(...args),
  },
}))

import { tagImageWD14 } from './wd14'

describe('tagImageWD14 startup handling', () => {
  beforeEach(() => {
    forkMock.mockReset()
  })

  it('rejects when the worker cannot be spawned', async () => {
    forkMock.mockImplementation(() => {
      throw new Error('spawn failed')
    })

    await expect(tagImageWD14('/tmp/a.png')).rejects.toThrow('spawn failed')
  })

  it('rejects pending requests when the worker exits before READY', async () => {
    const fakeWorker = new EventEmitter() as EventEmitter & { kill: () => void }
    fakeWorker.kill = vi.fn()
    forkMock.mockReturnValue(fakeWorker)

    const pending = tagImageWD14('/tmp/a.png')
    setTimeout(() => fakeWorker.emit('exit', 1), 0)

    await expect(pending).rejects.toThrow('exited with code 1')
  })
})
