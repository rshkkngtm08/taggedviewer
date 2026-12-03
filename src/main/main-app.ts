import { app, shell, BrowserWindow, protocol, net } from 'electron'
import { join, extname } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { setupIPC } from './ipc'
import { pathToFileURL } from 'url'
import { existsSync } from 'fs'
import { mkdir, writeFile } from 'fs/promises'
import { createHash } from 'crypto'
import { autoUpdater } from 'electron-updater'
import dbManager from './db'
import { normalizeMediaFilePath } from './media-path'
import { ThumbnailService } from './thumbnail-service'
import { spawnThumbnailWorker } from './thumbnail-worker-host'
import { createOsThumbnailBuffer, getThumbnailQuality } from './thumbnail-os'

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp'])

let mainWindow: BrowserWindow | null = null

// サムネイル生成はワーカープロセスで行う (起動しない場合はメインプロセスで生成)
const thumbnailService = new ThumbnailService({ spawn: spawnThumbnailWorker })

/** media:// は DB に登録済みの画像だけを返す */
function isAllowedMediaPath(filePath: string): boolean {
  if (!IMAGE_EXTENSIONS.has(extname(filePath).toLowerCase())) return false
  if (!dbManager.isOpen()) return false
  try {
    return !!dbManager.db.prepare('SELECT 1 FROM images WHERE filepath = ?').get(filePath)
  } catch {
    return false
  }
}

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
    thumbnailService.dispose()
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
        if (!existsSync(nfcPath)) {
          return new Response('File not found', { status: 404 })
        }
        if (!isAllowedMediaPath(filePath) && !isAllowedMediaPath(nfcPath)) {
          return new Response('Forbidden', { status: 403 })
        }
        filePath = nfcPath

        if (size === 'thumb') {
          const hash = createHash('md5').update(filePath).digest('hex')
          const cacheDir = join(app.getPath('userData'), 'thumbnails', hash.slice(0, 2))
          const cachePath = join(cacheDir, `${hash}.jpg`)

          if (existsSync(cachePath)) {
            return net.fetch(pathToFileURL(cachePath).toString())
          }

          // 高速生成 (既定) は OS のサムネイル生成を使う (sharp より 1.7 倍速い)。
          // 高画質の設定・使えない環境・失敗時はワーカー (sharp) に任せる
          const buffer =
            (getThumbnailQuality() === 'fast' ? await createOsThumbnailBuffer(filePath) : null) ??
            (await thumbnailService.createThumbnail(filePath))

          try {
            await mkdir(cacheDir, { recursive: true })
            await writeFile(cachePath, buffer)
          } catch (err) {
            console.error('[Thumbnail Cache Error]', err)
          }

          // Node の Response は Buffer をそのまま受け取れる (DOM の型定義とはずれる)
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
