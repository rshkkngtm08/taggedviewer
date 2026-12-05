import type { BrowserWindow } from 'electron'

/**
 * IPC ハンドラ登録で共有するもの。ウィンドウは再生成で差し替わるので、
 * 値ではなく取得関数として渡す。
 */
export interface IpcContext {
  window(): BrowserWindow
  /** 破棄されていれば何もしない */
  send(channel: string, payload?: unknown): void
  stopBackgroundTasks(): Promise<void>
  schedulePromptIndex(): void
  checkAutoSync(libPath: string, options?: { skipSync?: boolean }): Promise<void>
  clearAutoSyncTimer(): void
}
