import { contextBridge, ipcRenderer } from 'electron'
import { isInvokeChannel, isReceiveChannel, isSendChannel } from './ipc-channels'

/** レンダラーへ公開する最小限の IPC。許可リストの外は呼べない */
const ipc = {
  invoke: (channel: string, ...args: unknown[]): Promise<unknown> => {
    if (!isInvokeChannel(channel)) {
      return Promise.reject(new Error(`Blocked IPC channel: ${channel}`))
    }
    return ipcRenderer.invoke(channel, ...args)
  },
  send: (channel: string, ...args: unknown[]): void => {
    if (isSendChannel(channel)) ipcRenderer.send(channel, ...args)
  },
  on: (channel: string, listener: (event: unknown, ...args: unknown[]) => void): void => {
    if (isReceiveChannel(channel)) ipcRenderer.on(channel, listener)
  },
  removeAllListeners: (channel: string): void => {
    if (isReceiveChannel(channel)) ipcRenderer.removeAllListeners(channel)
  },
}

const api = {
  /** 外部ブラウザで http(s) の URL を開く (main 側で検証する) */
  openExternal: (url: string): Promise<boolean> =>
    ipc.invoke('shell:openExternal', url) as Promise<boolean>,
}

try {
  contextBridge.exposeInMainWorld('electron', { ipcRenderer: ipc })
  contextBridge.exposeInMainWorld('api', api)
} catch (error) {
  console.error(error)
}
