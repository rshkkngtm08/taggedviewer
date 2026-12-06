/**
 * メインプロセスの未処理エラーをログに残す。
 *
 * 何もしないと Electron は握りつぶすか、ダイアログなしで落ちるので、
 * 原因を追えるように必ず 1 行残す。終了はさせない (次回起動で再現できる)。
 */
type ProcessLike = {
  on(event: string, listener: (...args: unknown[]) => void): unknown
  off(event: string, listener: (...args: unknown[]) => void): unknown
}

export const installProcessErrorHandlers = (
  proc: ProcessLike = process,
  log: (...args: unknown[]) => void = console.error
): (() => void) => {
  const onRejection = (reason: unknown) => log('[Main] Unhandled rejection:', reason)
  const onException = (error: unknown) => log('[Main] Uncaught exception:', error)

  proc.on('unhandledRejection', onRejection)
  proc.on('uncaughtException', onException)

  return () => {
    proc.off('unhandledRejection', onRejection)
    proc.off('uncaughtException', onException)
  }
}
