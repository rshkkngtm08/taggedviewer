import { _electron as electron } from '@playwright/test'
import { join } from 'path'

/**
 * E2E で起動するときの引数。
 *
 * Ubuntu 24.04 は非特権ユーザー名前空間を制限しているため、Linux (CI) では Chromium の
 * サンドボックスを無効にしないと起動できない。Windows / macOS は既定のまま。
 */
export const buildLaunchArgs = (
  platform: NodeJS.Platform,
  options: { userData?: string } = {}
): string[] => {
  const args = ['.']
  if (platform === 'linux') args.push('--no-sandbox')
  if (options.userData) args.push(`--user-data-dir=${options.userData}`)
  return args
}

/**
 * E2E 用にアプリを起動する。
 * Windows で node_modules/.bin/electron.cmd を executablePath に渡すと起動が返らず
 * 30 秒タイムアウトするため、実際の electron.exe を指定する。
 * userData を渡すと、実ユーザーの設定・ライブラリから切り離して起動できる。
 */
export const launchApp = async (options: { userData?: string } = {}) => {
  const executablePath =
    process.platform === 'win32'
      ? join(process.cwd(), 'node_modules', 'electron', 'dist', 'electron.exe')
      : undefined

  const app = await electron.launch({
    args: buildLaunchArgs(process.platform, options),
    ...(executablePath ? { executablePath } : {}),
  })

  // メインプロセスのログをテスト出力へ流す (CI で失敗したときの手がかりになる)
  app.process().stderr?.on('data', (data: Buffer) => process.stderr.write(data))
  return app
}
