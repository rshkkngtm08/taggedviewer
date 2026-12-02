import '@testing-library/jest-dom'
import { vi } from 'vitest'

// node 環境 (main プロセスのテスト) では window が無いので何もしない
if (typeof window !== 'undefined') {
  ;(window as any).electron = {
    ipcRenderer: {
      invoke: vi.fn(),
      on: vi.fn(),
      send: vi.fn(),
      removeAllListeners: vi.fn(),
    },
  }
  ;(window as any).api = {
    openExternal: vi.fn(),
  }
}
