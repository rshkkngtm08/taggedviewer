/* PoC 用の橋渡し。Electron の preload が公開していた window.electron を Tauri の IPC で再現する */

type Listener = (event: unknown, ...args: unknown[]) => void

const tauri = (window as unknown as { __TAURI__: any }).__TAURI__
const listeners = new Map<string, Set<Listener>>()
const registered = new Set<string>()

function ensureListening(channel: string) {
  if (registered.has(channel)) return
  registered.add(channel)
  void tauri.event.listen(channel, (event: { payload: unknown }) => {
    const set = listeners.get(channel)
    if (!set) return
    for (const listener of [...set]) listener({}, event.payload)
  })
}

const ipcRenderer = {
  invoke: (channel: string, ...args: unknown[]) => {
    const promise = tauri.core.invoke('ipc_invoke', { channel, args }) as Promise<unknown>
    if (channel === 'lib:open') {
      return promise.then((result) => {
        if (result) {
          // Electron 版は main プロセスがウィンドウをリロードするので、同じ動きにする
          setTimeout(() => window.location.reload(), 100)
        }
        return result
      })
    }
    return promise
  },
  send: (_channel: string, ..._args: unknown[]) => {},
  on: (channel: string, listener: Listener) => {
    let set = listeners.get(channel)
    if (!set) {
      set = new Set()
      listeners.set(channel, set)
    }
    set.add(listener)
    ensureListening(channel)
  },
  removeAllListeners: (channel: string) => {
    listeners.get(channel)?.clear()
  },
}

;(window as unknown as { electron: unknown }).electron = { ipcRenderer }
;(window as unknown as { api: unknown }).api = {
  openExternal: (url: string) => tauri.core.invoke('ipc_invoke', { channel: 'shell:openExternal', args: [url] }) as Promise<boolean>,
}
