/**
 * タグ・お気に入りのバックアップファイル。
 *
 * DB が壊れてライブラリを作り直したときの保険なので、タグの設定 (お気に入り / 非表示) と
 * 画像ごとのタグを、画像の絶対パスで持つ。読み込み先のライブラリに同じパスの画像がある
 * ものだけを復元する。
 */

export const TAG_BACKUP_VERSION = 1

export interface TagBackupTag {
  name: string
  favorite: boolean
  hidden: boolean
}

export interface TagBackupImage {
  filepath: string
  tags: string[]
}

export interface TagBackup {
  version: typeof TAG_BACKUP_VERSION
  exportedAt: string
  libraryPath: string
  tags: TagBackupTag[]
  images: TagBackupImage[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** 書き出す文字列。人が中身を確かめられるよう整形する */
export function serializeTagBackup(data: Omit<TagBackup, 'version'>): string {
  return JSON.stringify({ version: TAG_BACKUP_VERSION, ...data }, null, 2)
}

/** 読み込んだ JSON を検証する。形が違えば null */
export function parseTagBackup(value: unknown): TagBackup | null {
  if (!isRecord(value)) return null
  if (value.version !== TAG_BACKUP_VERSION) return null
  if (typeof value.exportedAt !== 'string') return null
  if (typeof value.libraryPath !== 'string') return null
  if (!Array.isArray(value.tags) || !Array.isArray(value.images)) return null

  const tags: TagBackupTag[] = []
  for (const entry of value.tags) {
    if (!isRecord(entry)) return null
    if (typeof entry.name !== 'string' || entry.name.trim() === '') return null
    tags.push({
      name: entry.name,
      favorite: entry.favorite === true,
      hidden: entry.hidden === true,
    })
  }

  const images: TagBackupImage[] = []
  for (const entry of value.images) {
    if (!isRecord(entry)) return null
    if (typeof entry.filepath !== 'string' || entry.filepath === '') return null
    if (!Array.isArray(entry.tags)) return null
    const names: string[] = []
    for (const name of entry.tags) {
      if (typeof name !== 'string') return null
      names.push(name)
    }
    images.push({ filepath: entry.filepath, tags: names })
  }

  return {
    version: TAG_BACKUP_VERSION,
    exportedAt: value.exportedAt,
    libraryPath: value.libraryPath,
    tags,
    images,
  }
}
