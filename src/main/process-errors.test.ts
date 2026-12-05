// @vitest-environment node
import { EventEmitter } from 'events'
import { describe, it, expect, vi } from 'vitest'

import { installProcessErrorHandlers } from './process-errors'

describe('installProcessErrorHandlers', () => {
  it('未処理の拒否と例外をログに出す', () => {
    const proc = new EventEmitter()
    const log = vi.fn()

    installProcessErrorHandlers(proc, log)
    proc.emit('unhandledRejection', new Error('boom'))
    proc.emit('uncaughtException', new Error('bang'))

    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('Unhandled rejection'),
      expect.any(Error)
    )
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('Uncaught exception'),
      expect.any(Error)
    )
  })

  it('解除するとログを出さない', () => {
    const proc = new EventEmitter()
    const log = vi.fn()

    const dispose = installProcessErrorHandlers(proc, log)
    dispose()
    proc.emit('unhandledRejection', new Error('boom'))

    expect(log).not.toHaveBeenCalled()
  })
})
