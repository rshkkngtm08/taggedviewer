// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { createSessionWithFallback, preferredProviders } from './inference-session'

describe('preferredProviders', () => {
  it('Windows では DirectML、それ以外では CUDA を先に使い、どちらも CPU を残す', () => {
    expect(preferredProviders('win32')).toEqual(['dml', 'cpu'])
    expect(preferredProviders('linux')).toEqual(['cuda', 'cpu'])
    expect(preferredProviders('darwin')).toEqual(['cuda', 'cpu'])
  })
})

describe('createSessionWithFallback', () => {
  it('優先の provider でセッションを作れたらそのまま返す', async () => {
    const session = { ok: true }
    const create = vi.fn().mockResolvedValue(session)
    const log = vi.fn()

    await expect(createSessionWithFallback(create, 'model.onnx', 'win32', log)).resolves.toBe(
      session
    )

    expect(create).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledWith('model.onnx', ['dml', 'cpu'])
    expect(log).not.toHaveBeenCalled()
  })

  it('GPU の provider で失敗したら CPU でもう一度作る', async () => {
    const session = { ok: true }
    const gpuError = new Error('Specified display adapter handle is invalid.')
    const create = vi.fn().mockRejectedValueOnce(gpuError).mockResolvedValueOnce(session)
    const log = vi.fn()

    await expect(createSessionWithFallback(create, 'model.onnx', 'win32', log)).resolves.toBe(
      session
    )

    expect(create).toHaveBeenCalledTimes(2)
    expect(create).toHaveBeenNthCalledWith(1, 'model.onnx', ['dml', 'cpu'])
    expect(create).toHaveBeenNthCalledWith(2, 'model.onnx', ['cpu'])
    expect(log.mock.calls.flat().join('\n')).toContain('CPU')
  })

  it('CPU でも失敗したら例外を投げる', async () => {
    const create = vi.fn().mockRejectedValue(new Error('no provider'))
    const log = vi.fn()

    await expect(createSessionWithFallback(create, 'model.onnx', 'linux', log)).rejects.toThrow(
      'no provider'
    )
    expect(create).toHaveBeenCalledTimes(2)
    expect(create).toHaveBeenNthCalledWith(2, 'model.onnx', ['cpu'])
  })
})
