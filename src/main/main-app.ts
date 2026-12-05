import { app, shell, BrowserWindow, protocol, net } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { setupIPC } from './ipc'
import { pathToFileURL } from 'url'
import { autoUpdater } from 'electron-updater'
import dbManager from './db'
import { normalizeMediaFilePath } from './media-path'
import { isAllowedMediaPath } from './media-allow'
import { getFileStamp } from './thumbnail-cache'
import { disposeThumbnails, getThumbnailCache, loadThumbnail } from './thumbnail-pipeline'

let mainWindow: BrowserWindow | null = null

export function startMainApp() {
  // 同じライブラリ DB を複数プロセスで開かないようにする
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }

  // Configure autoUpdater
  autoUpdater.autoDownload = false

  // 本番ビルドでは詳細ログを止める (TAGGEDVIEWER_DEBUG=1 で有効)
  if (app.isPackaged && process.env.TAGGEDVIEWER_DEBUG !== '1') {
    console.log = () => {}
  }

  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  // WAL を確実にチェックポイントする
  app.on('before-quit', () => {
    disposeThumbnails()
    dbManager.close()
  })

  function createWindow(): void {
    mainWindow = new BrowserWindow({
      width: 900,
      height: 670,
      show: false,
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: false,
        contextIsolation: true,
      },
    })
    const win = mainWindow

    setupIPC(win)

    autoUpdater.on('update-available', (info) => {
      if (!win.isDestroyed()) win.webContents.send('app:update-available', info)
    })

    autoUpdater.on('update-not-available', () => {
      if (!win.isDestroyed()) win.webContents.send('app:update-not-available')
    })

    autoUpdater.on('download-progress', (progress) => {
      if (!win.isDestroyed()) win.webContents.send('app:download-progress', progress.percent)
    })

    autoUpdater.on('update-downloaded', (info) => {
      if (!win.isDestroyed()) win.webContents.send('app:update-downloaded', info)
    })

    if (app.isPackaged) {
      autoUpdater.checkForUpdatesAndNotify()
    }

    win.on('ready-to-show', () => {
      win.show()
    })

    win.on('closed', () => {
      mainWindow = null
    })

    win.webContents.setWindowOpenHandler((details) => {
      if (details.url.startsWith('https://') || details.url.startsWith('http://')) {
        shell.openExternal(details.url)
      }
      return { action: 'deny' }
    })

    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      win.loadURL(process.env['ELECTRON_RENDERER_URL'])
    } else {
      win.loadFile(join(__dirname, '../renderer/index.html'))
    }
  }

  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'media',
      privileges: { secure: true, standard: true, supportFetchAPI: true, bypassCSP: true },
    },
  ])

  app.whenReady().then(() => {
    protocol.handle('media', async (request) => {
      try {
        const url = new URL(request.url)
        const p = decodeURIComponent(url.pathname)
        const host = decodeURIComponent(url.host)
        const size = url.searchParams.get('size')

        let filePath = ''
        if (host && /^[a-zA-Z]:?$/.test(host)) {
          filePath = host + (host.includes(':') ? '' : ':') + (p.startsWith('/') ? '' : '/') + p
        } else {
          filePath = p
        }

        filePath = normalizeMediaFilePath(filePath)

        const nfcPath = filePath.normalize('NFC')
        // stat 1 回で存在確認とキャッシュキー (サイズ + mtime) を兼ねる
        const stamp = await getFileStamp(nfcPath)
        if (!stamp) {
          return new Response('File not found', { status: 404 })
        }
        const allowed =
          dbManager.isOpen() &&
          (isAllowedMediaPath(dbManager.db, filePath) || isAllowedMediaPath(dbManager.db, nfcPath))
        if (!allowed) {
          return new Response('Forbidden', { status: 403 })
        }
        filePath = nfcPath

        if (size === 'thumb') {
          // キャッシュヒット・生成・同時要求の集約は pipeline 側で行う
          const buffer = await loadThumbnail(filePath, stamp)
          return new Response(buffer as unknown as BodyInit, {
            headers: { 'Content-Type': 'image/jpeg' },
          })
        }

        return net.fetch(pathToFileURL(filePath).toString())
      } catch (e) {
        console.error('[Media Protocol Error]', e)
        return new Response('Error loading media', { status: 400 })
      }
    })

    electronApp.setAppUserModelId('com.antigravity.taggedviewer')
    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })

    createWindow()

    // 起動時にキャッシュの上限を超えた分を片付ける (直近に使ったものは残す)
    void getThumbnailCache().maybePrune()

    app.on('activate', function () {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })
}
