import { ipcMain, app, net } from 'electron'
import { autoUpdater } from 'electron-updater'
import { isStoreManaged } from '../distribution'

/** Store 版の更新は Store が配信する。electron-updater は AppX を扱えない */
const storeManaged = () => isStoreManaged(app.isPackaged, process.windowsStore)

function isVersionNewer(current: string, latest: string): boolean {
  if (!current || !latest) return false
  const cParts = current.replace(/^v/, '').split('.').map(Number)
  const lParts = latest.replace(/^v/, '').split('.').map(Number)
  for (let i = 0; i < Math.max(cParts.length, lParts.length); i++) {
    const cVal = cParts[i] || 0
    const lVal = lParts[i] || 0
    if (lVal > cVal) return true
    if (lVal < cVal) return false
  }
  return false
}

export function registerAppHandlers() {
  ipcMain.handle('app:getVersion', () => {
    return app.getVersion()
  })

  ipcMain.handle('app:checkForUpdates', async () => {
    if (storeManaged()) return { available: false, storeManaged: true }

    try {
      const currentVersion = app.getVersion()
      if (app.isPackaged) {
        const updateCheck = await autoUpdater.checkForUpdatesAndNotify()
        if (updateCheck && updateCheck.updateInfo) {
          const latestVersion = updateCheck.updateInfo.version
          const isNewer = isVersionNewer(currentVersion, latestVersion)
          return {
            available: isNewer,
            version: latestVersion,
            releaseNotes:
              typeof updateCheck.updateInfo.releaseNotes === 'string'
                ? updateCheck.updateInfo.releaseNotes
                : undefined,
            releaseDate: updateCheck.updateInfo.releaseDate,
            htmlUrl: 'https://github.com/rshkkngtm08/taggedviewer/releases',
          }
        }
      }

      // Fallback or dev mode: fetch via GitHub REST API
      const response = await net.fetch(
        'https://api.github.com/repos/rshkkngtm08/taggedviewer/releases/latest',
        {
          headers: { 'User-Agent': 'TaggedViewer-App' },
        }
      )
      if (!response.ok) {
        return { available: false }
      }
      const data = (await response.json()) as {
        tag_name: string
        name: string
        body: string
        html_url: string
        published_at: string
      }
      const latestVersion = data.tag_name ? data.tag_name.replace(/^v/, '') : ''

      const isNewer = isVersionNewer(currentVersion, latestVersion)
      return {
        available: isNewer,
        version: latestVersion,
        releaseName: data.name,
        releaseNotes: data.body,
        releaseDate: data.published_at,
        htmlUrl: data.html_url,
      }
    } catch (error) {
      console.error('[IPC] Check for updates error:', error)
      return { available: false, error: String(error) }
    }
  })

  ipcMain.handle('app:downloadUpdate', async () => {
    if (storeManaged()) return { success: false, error: 'Updates are delivered by the Store' }
    if (!app.isPackaged)
      return { success: false, error: 'Updates are only available in packaged builds' }
    try {
      await autoUpdater.downloadUpdate()
      return { success: true }
    } catch (error) {
      console.error('[IPC] Download update error:', error)
      return { success: false, error: String(error) }
    }
  })

  ipcMain.handle('app:installUpdate', () => {
    if (storeManaged()) return false
    // ダウンロード済みの更新を適用して再起動する
    autoUpdater.quitAndInstall()
    return true
  })
}
