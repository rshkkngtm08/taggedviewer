import { dbManager } from '../connection'
import { prepare } from '../statements'

const db = () => dbManager.db

// ランダム順はページごとに引き直すと重複・欠落するので、シードごとに一度だけ
// 一時テーブルへ順位を作り、ページをまたいでも同じ並びになるようにする
let randomOrderKey: string | null = null

const ensureRandomOrder = (seed: number) => {
  const database = db()
  const key = `${dbManager.getCurrentLibraryPath() ?? ''}::${seed}`
  if (randomOrderKey === key) {
    const cached = prepare(database, 'SELECT COUNT(*) as count FROM random_order').get() as {
      count: number
    }
    const images = prepare(database, 'SELECT COUNT(*) as count FROM images').get() as {
      count: number
    }
    if (cached.count === images.count) return
  }

  database.exec(
    'CREATE TEMP TABLE IF NOT EXISTS random_order (id INTEGER PRIMARY KEY, rank INTEGER)'
  )
  database.exec('DELETE FROM random_order')
  database.exec(
    'INSERT INTO random_order (id, rank) SELECT id, ROW_NUMBER() OVER (ORDER BY RANDOM()) FROM images'
  )
  randomOrderKey = key
}

// ファイル名だけを取り出す。SQLite に basename はないので、パスから区切り文字を
// 除いた文字集合を rtrim に渡して最後の区切りまでを残し、元のパスから差し引く
const FILE_NAME_SQL = `replace(
          i.filepath,
          rtrim(i.filepath, replace(replace(i.filepath, '/', ''), '\\', '')),
          ''
        )`

export const getOrderByClause = (
  sortBy: string = 'date',
  order: 'asc' | 'desc' = 'desc',
  seed?: number
) => {
  const dir = order === 'asc' ? 'ASC' : 'DESC'
  switch (sortBy) {
    case 'name':
      // 階層のあるライブラリでも表示と並びが一致するよう、ファイル名で並べる
      return `ORDER BY ${FILE_NAME_SQL} ${dir}, i.filepath ${dir}`
    case 'ext':
      // extension は生成列。idx_images_extension (extension, filepath) がそのまま効く
      return `ORDER BY i.extension ${dir}, i.filepath ${dir}`
    case 'random': {
      ensureRandomOrder(Number.isFinite(seed) ? Math.trunc(seed as number) : 1)
      // 未登録の画像 (後から追加されたもの) は最後に回す
      return 'ORDER BY COALESCE((SELECT rank FROM random_order r WHERE r.id = i.id), 2147483647) ASC, i.id ASC'
    }
    case 'date':
    default:
      return `ORDER BY COALESCE(i.file_modified_at, i.scanned_at) ${dir}`
  }
}
