import * as electron from 'electron'
import { fork, type ChildProcess } from 'child_process'
import { join } from 'path'
import type { ThumbnailTransport } from './thumbnail-service'

/** メインと同じエントリを別プロセスで起動し、argv で振り分ける */
const workerScriptPath = () =>
  electron.app?.isPackaged
    ? join(__dirname, 'index.js')
    : join(process.cwd(), 'out', 'main', 'index.js')

const wrapChildProcess = (child: ChildProcess): ThumbnailTransport => ({
  postMessage: (message) => {
    child.send(message as object)
  },
  on: (event, listener) => {
    child.on(event, listener)
  },
  kill: () => {
    child.kill()
  },
})

/** サムネイル生成ワーカーを起動する (遅延起動は ThumbnailService 側) */
export const spawnThumbnailWorker = (): ThumbnailTransport => {
  const scriptPath = workerScriptPath()
  const args = ['--thumbnail-worker']

  if (electron.utilityProcess) {
    return electron.utilityProcess.fork(scriptPath, args, { stdio: 'inherit' })
  }

  // テストなど utilityProcess が無い環境向け
  return wrapChildProcess(
    fork(scriptPath, args, {
      stdio: 'inherit',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    })
  )
}
