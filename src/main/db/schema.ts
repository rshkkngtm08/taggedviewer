/** スキーマ作成と後方互換のための列補完 */

export function initSchema(db: any) {
  // 旧スキーマのライブラリ DB を開いたときに、不足列でインデックス作成が失敗しないよう先に補う
  try {
    const columns = db.prepare('PRAGMA table_info(images)').all() as { name: string }[]
    if (columns.length > 0 && !columns.some((c) => c.name === 'file_modified_at')) {
      db.exec('ALTER TABLE images ADD COLUMN file_modified_at TEXT')
    }
  } catch {
    // テーブル未作成などは無視して通常のスキーマ作成に任せる
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filepath TEXT UNIQUE,
      hash TEXT,
      scanned_at TEXT,
      file_modified_at TEXT,
      processed INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE,
      is_favorite INTEGER DEFAULT 0,
      is_hidden INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS image_tags (
      image_id INTEGER,
      tag_id INTEGER,
      score REAL,
      PRIMARY KEY (image_id, tag_id),
      FOREIGN KEY (image_id) REFERENCES images(id) ON DELETE CASCADE,
      FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_images_scanned_at ON images(scanned_at DESC);
    CREATE INDEX IF NOT EXISTS idx_image_tags_tag_id ON image_tags(tag_id);
    CREATE INDEX IF NOT EXISTS idx_image_tags_composite ON image_tags(tag_id, image_id);
    CREATE INDEX IF NOT EXISTS idx_tags_name ON tags(name);
    CREATE INDEX IF NOT EXISTS idx_images_file_modified_at ON images(file_modified_at DESC);
    CREATE INDEX IF NOT EXISTS idx_images_date ON images(COALESCE(file_modified_at, scanned_at) DESC);
    CREATE INDEX IF NOT EXISTS idx_image_tags_image_id ON image_tags(image_id);

    CREATE TABLE IF NOT EXISTS tag_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE
    );

    CREATE TABLE IF NOT EXISTS tag_group_tags (
      group_id INTEGER,
      tag_id INTEGER,
      PRIMARY KEY (group_id, tag_id),
      FOREIGN KEY (group_id) REFERENCES tag_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
    );
  `)
}

export function initPragma(db: any) {
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('temp_store = MEMORY')
  db.pragma('cache_size = -64000') // 64MB cache

  // ソート用の拡張子取得
  try {
    db.function('GetExtension', (filepath: string) => {
      if (!filepath) return ''
      const parts = filepath.split('.')
      return parts.length > 1 ? parts.pop()!.toLowerCase() : ''
    })
  } catch {
    // 既に登録済みの場合は無視
  }
}
