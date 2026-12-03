import { _electron as electron } from '@playwright/test'
import { join } from 'path'

/**
 * E2E 用にアプリを起動する。
 * Windows で node_modules/.bin/electron.cmd を executablePath に渡すと起動が返らず
 * 30 秒タイムアウトするため、実際の electron.exe を指定する。
 * userData を渡すと、実ユーザーの設定・ライブラリから切り離して起動できる。
 */
export const launchApp = (options: { userData?: string } = {}) => {
  const executablePath =
    process.platform === 'win32'
      ? join(process.cwd(), 'node_modules', 'electron', 'dist', 'electron.exe')
      : undefined

  const args = ['.']
  if (options.userData) args.push(`--user-data-dir=${options.userData}`)

  return electron.launch({
    args,
    ...(executablePath ? { executablePath } : {}),
  })
}
