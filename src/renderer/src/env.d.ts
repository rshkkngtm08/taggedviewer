/// <reference types="vite/client" />

interface Window {
  /** preload が公開する許可リスト付きの IPC (`src/preload/index.ts`) */
  electron: {
    ipcRenderer: {
      invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
      send: (channel: string, ...args: unknown[]) => void
      on: (channel: string, listener: (event: unknown, ...args: unknown[]) => void) => void
      removeAllListeners: (channel: string) => void
    }
  }
  api: {
    openExternal: (url: string) => Promise<boolean>
  }
}
