/// <reference types="vite/client" />

interface Window {
  /** Tauri の shim (`ui/shim.ts`) が公開する IPC */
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
