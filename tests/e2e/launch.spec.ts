import { test, expect } from '@playwright/test'
import { buildLaunchArgs } from './launch'

// アプリは起動しない (引数の組み立てだけを確かめる)
test('linux ではサンドボックスを無効にして起動する', () => {
  expect(buildLaunchArgs('linux', { userData: '/tmp/user-data' })).toEqual([
    '.',
    '--no-sandbox',
    '--user-data-dir=/tmp/user-data',
  ])
})

test('windows / macOS の引数は変えない', () => {
  expect(buildLaunchArgs('win32')).toEqual(['.'])
  expect(buildLaunchArgs('darwin', { userData: '/tmp/user-data' })).toEqual([
    '.',
    '--user-data-dir=/tmp/user-data',
  ])
})
