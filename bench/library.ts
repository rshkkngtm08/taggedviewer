import Database from 'better-sqlite3'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import sharp from 'sharp'
import { initPragma, initSchema } from '../src/main/db/schema'

export interface BenchLibrary {
  /** ライブラリのルート。画像ファイルが実在する */
  root: string
  /** アプリの userData (--user-data-dir に渡す) */
  userData: string
  /** 作成した画像の絶対パス (作成順) */
  filePaths: string[]
  cleanup: () => void
}

export interface BenchLibraryOptions {
  images: number
  directories?: number
  /** 用意するタグ名の総数 */
  tagCount?: number
  /** 1 枚あたりに付与するタグ数 */
  tagsPerImage?: number
  /** 全画像に付ける頻出タグの数 (絞り込みクエリ用) */
  popularTags?: number
}

/**
 * 計測用のライブラリを作る。
 * 1 枚の PNG をコピーして mtime をずらすので、日付ソートも現実に近い並びになる。
 * `seedTaggedLibrary` を呼ぶまでは DB に images 行はない。
 */
export const createBenchLibrary = async (options: BenchLibraryOptions): Promise<BenchLibrary> => {
  const { images, directories = 20 } = options
  const root = mkdtempSync(join(tmpdir(), 'tv-bench-lib-'))
  const userData = mkdtempSync(join(tmpdir(), 'tv-bench-user-'))

  const template = join(userData, 'template.png')
  await sharp({
    create: { width: 64, height: 64, channels: 3, background: { r: 120, g: 96, b: 160 } },
  })
    .png()
    .toFile(template)

  const filePaths: string[] = []
  const now = Date.now()
  for (let i = 0; i < images; i++) {
    const dirName = `dir-${String(i % directories).padStart(2, '0')}`
    mkdirSync(join(root, dirName), { recursive: true })
    const filepath = join(root, dirName, `image-${String(i).padStart(5, '0')}.png`)
    copyFileSync(template, filepath)
    const mtime = new Date(now - i * 60_000)
    utimesSync(filepath, mtime, mtime)
    filePaths.push(filepath)
  }

  const dbDir = join(root, '.taggedviewer')
  mkdirSync(dbDir, { recursive: true })
  const db = new Database(join(dbDir, 'taggedviewer.sqlite'))
  try {
    initPragma(db)
    initSchema(db)
    const upsert = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    upsert.run('threadCount', JSON.stringify(2))
    upsert.run('language', JSON.stringify('en'))
    upsert.run('watchEnabled', JSON.stringify(false))
    upsert.run('libraryPath', JSON.stringify(root))
  } finally {
    db.close()
  }

  return {
    root,
    userData,
    filePaths,
    cleanup: () => {
      rmSync(root, { recursive: true, force: true })
      rmSync(userData, { recursive: true, force: true })
    },
  }
}

/**
 * スキャン済み・タグ付け済みの状態を DB に直接書き込む (起動計測用)。
 * 実アプリの書き込み経路は測らないので、セットアップは最短で済ませる。
 */
export const seedTaggedLibrary = (lib: BenchLibrary, options: BenchLibraryOptions): void => {
  const { tagCount = 2000, tagsPerImage = 20, popularTags = 5 } = options
  const dbPath = join(lib.root, '.taggedviewer', 'taggedviewer.sqlite')
  const db = new Database(dbPath)
  try {
    initPragma(db)
    const insertImage = db.prepare(
      'INSERT INTO images (filepath, scanned_at, file_modified_at, processed) VALUES (?, ?, ?, 1)'
    )
    const insertTag = db.prepare('INSERT INTO tags (name) VALUES (?)')
    const linkTag = db.prepare(
      'INSERT INTO image_tags (image_id, tag_id, score) VALUES (?, ?, 1.0)'
    )

    db.transaction(() => {
      const imageIds = lib.filePaths.map((filepath, i) => {
        const mtime = new Date(Date.now() - i * 60_000).toISOString()
        return Number(insertImage.run(filepath, mtime, mtime).lastInsertRowid)
      })

      const tagIds: number[] = []
      for (let i = 0; i < tagCount; i++) {
        tagIds.push(Number(insertTag.run(`tag-${String(i).padStart(4, '0')}`).lastInsertRowid))
      }
      const popularIds: number[] = []
      for (let i = 0; i < popularTags; i++) {
        popularIds.push(Number(insertTag.run(`popular-${i}`).lastInsertRowid))
      }

      for (const [i, imageId] of imageIds.entries()) {
        for (const tagId of popularIds) linkTag.run(imageId, tagId)
        for (let j = 0; j < tagsPerImage; j++) {
          linkTag.run(imageId, tagIds[(i * 7 + j * 13) % tagIds.length])
        }
      }
    })()
  } finally {
    db.close()
  }
}

/** アプリ起動時にライブラリを復元させるため、userData にグローバル設定を書く */
export const writeGlobalSettings = (lib: BenchLibrary): void => {
  writeFileSync(
    join(lib.userData, 'global-settings.json'),
    JSON.stringify({ recentLibraries: [lib.root], lastOpenLibrary: lib.root }, null, 2)
  )
}
