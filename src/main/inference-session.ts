/**
 * ONNX のセッション生成。
 *
 * GPU の provider (Windows は DirectML、それ以外は CUDA) は、GPU が無い環境や
 * リモートセッションでは生成に失敗する。そのまま投げると推論が一切できなくなるので、
 * 失敗したら CPU で作り直す。
 */
export type SessionFactory<T> = (modelPath: string, executionProviders: string[]) => Promise<T>

export function preferredProviders(platform: NodeJS.Platform): string[] {
  return platform === 'win32' ? ['dml', 'cpu'] : ['cuda', 'cpu']
}

export async function createSessionWithFallback<T>(
  create: SessionFactory<T>,
  modelPath: string,
  platform: NodeJS.Platform,
  log: (message: string) => void = console.log
): Promise<T> {
  const providers = preferredProviders(platform)
  try {
    return await create(modelPath, providers)
  } catch (error) {
    if (providers.length === 1) throw error
    log(`[Worker] Session creation failed with ${providers.join('/')}: ${String(error)}`)
    log('[Worker] Retrying with the CPU provider...')
    return await create(modelPath, ['cpu'])
  }
}
