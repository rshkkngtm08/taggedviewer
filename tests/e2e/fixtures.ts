import Database from 'better-sqlite3'
import { mkdirSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import sharp from 'sharp'
import type { Page } from '@playwright/test'
import { initSchema } from '../../src/main/db/schema'

export interface TestLibrary {
  root: string
  userData: string
  cleanup: () => void
}

/**
 * 実データに依存しない E2E 用ライブラリを作る。
 * 実 PNG を置き、DB に画像とタグを登録した状態にする。
 */
export const createTestLibrary = async (): Promise<TestLibrary> => {
  const root = mkdtempSync(join(tmpdir(), 'tv-e2e-lib-'))
  const userData = mkdtempSync(join(tmpdir(), 'tv-e2e-user-'))

  const images = [join(root, 'a.png'), join(root, 'b.png')]
  for (const [i, filepath] of images.entries()) {
    await sharp({
      create: {
        width: 32,
        height: 32,
        channels: 3,
        background: { r: 180, g: 80 + i * 40, b: 60 },
      },
    })
      .png()
      .toFile(filepath)
  }

  const dbDir = join(root, '.taggedviewer')
  mkdirSync(dbDir, { recursive: true })
  const db = new Database(join(dbDir, 'taggedviewer.sqlite'))
  try {
    initSchema(db)
    const now = new Date().toISOString()
    const insertImage = db.prepare(
      'INSERT OR IGNORE INTO images (filepath, scanned_at, file_modified_at, processed) VALUES (?, ?, ?, 1)'
    )
    const insertTag = db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)')
    const linkTag = db.prepare(
      'INSERT OR IGNORE INTO image_tags (image_id, tag_id, score) VALUES (?, ?, 1.0)'
    )

    for (const filepath of images) insertImage.run(filepath, now, now)
    for (const name of ['cat', 'dog']) {
      insertTag.run(name)
      const tagId = (db.prepare('SELECT id FROM tags WHERE name = ?').get(name) as { id: number })
        .id
      for (const { id } of db.prepare('SELECT id FROM images').all() as { id: number }[]) {
        linkTag.run(id, tagId)
      }
    }
  } finally {
    db.close()
  }

  return {
    root,
    userData,
    cleanup: () => {
      rmSync(root, { recursive: true, force: true })
      rmSync(userData, { recursive: true, force: true })
    },
  }
}

/** 起動済みのアプリを一時ライブラリへ切り替える (main が reload する) */
export const switchToLibrary = async (window: Page, libRoot: string): Promise<void> => {
  await window
    .evaluate((lib) => {
      // contextBridge で公開された ipcRenderer を直接使う
      const api = window as unknown as {
        electron: {
          ipcRenderer: { invoke: (channel: string, payload: string) => Promise<unknown> }
        }
      }
      api.electron.ipcRenderer.invoke('lib:switch', lib).catch(() => {})
    }, libRoot)
    .catch(() => {})
  await window.waitForLoadState('domcontentloaded').catch(() => {})
}
