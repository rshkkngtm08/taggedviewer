/** スキーマ作成と、`PRAGMA user_version` を使った連番マイグレーション */

import type { SqliteDatabase } from './statements'

// パスの最後の `.` 以降を小文字で持つ生成列。拡張子ソートを索引で効かせるために置く。
// rtrim は「ドット以外の文字」を取り除くので、残りの末尾が最後のドットになる
const EXTENSION_EXPR = `CASE
      WHEN instr(filepath, '.') = 0 THEN ''
      ELSE lower(substr(filepath, length(rtrim(filepath, replace(filepath, '.', ''))) + 1))
    END`

type Migration = {
  version: number
  /** 何をしたマイグレーションかをログに出すための短い名前 */
  name: string
  up: (db: SqliteDatabase) => void
}

/** 旧スキーマのライブラリ DB を開いたときに、不足列でインデックス作成が失敗しないよう先に補う */
function addLegacyColumns(db: SqliteDatabase) {
  try {
    const columns = db.prepare('PRAGMA table_info(images)').all() as { name: string }[]
    if (columns.length > 0 && !columns.some((c) => c.name === 'file_modified_at')) {
      db.exec('ALTER TABLE images ADD COLUMN file_modified_at TEXT')
    }
    // 既存ライブラリにも拡張子列を足す (生成列なので既存行は自動で埋まる)。
    // 生成列は PRAGMA table_info に出ないので table_xinfo で確認する
    const xcolumns = db.prepare('PRAGMA table_xinfo(images)').all() as { name: string }[]
    if (xcolumns.length > 0 && !xcolumns.some((c) => c.name === 'extension')) {
      db.exec(
        `ALTER TABLE images ADD COLUMN extension TEXT GENERATED ALWAYS AS (${EXTENSION_EXPR}) VIRTUAL`
      )
    }
  } catch {
    // テーブル未作成などは無視して通常のスキーマ作成に任せる
  }
}

function createPromptSearch(db: SqliteDatabase) {
  // FTS5 が使えない SQLite でも起動は止めない (検索だけ無効になる)
  try {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS image_prompt_fts USING fts5(
        prompt, negative, model, raw,
        content='image_prompts', content_rowid='image_id'
      );

      CREATE TRIGGER IF NOT EXISTS image_prompts_ai AFTER INSERT ON image_prompts BEGIN
        INSERT INTO image_prompt_fts(rowid, prompt, negative, model, raw)
        VALUES (new.image_id, new.prompt, new.negative, new.model, new.raw);
      END;

      CREATE TRIGGER IF NOT EXISTS image_prompts_ad AFTER DELETE ON image_prompts BEGIN
        INSERT INTO image_prompt_fts(image_prompt_fts, rowid, prompt, negative, model, raw)
        VALUES ('delete', old.image_id, old.prompt, old.negative, old.model, old.raw);
      END;

      CREATE TRIGGER IF NOT EXISTS image_prompts_au AFTER UPDATE ON image_prompts BEGIN
        INSERT INTO image_prompt_fts(image_prompt_fts, rowid, prompt, negative, model, raw)
        VALUES ('delete', old.image_id, old.prompt, old.negative, old.model, old.raw);
        INSERT INTO image_prompt_fts(rowid, prompt, negative, model, raw)
        VALUES (new.image_id, new.prompt, new.negative, new.model, new.raw);
      END;
    `)
  } catch (err) {
    console.error('[DB] FTS5 is unavailable; prompt search is disabled:', err)
  }
}

/**
 * バージョン 1: 基本スキーマ。`CREATE ... IF NOT EXISTS` と列の確認だけなので、
 * バージョン 0 の既存 DB にもそのまま適用できる。
 */
function createBaseSchema(db: SqliteDatabase) {
  addLegacyColumns(db)

  db.exec(`
    CREATE TABLE IF NOT EXISTS images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filepath TEXT UNIQUE,
      scanned_at TEXT,
      file_modified_at TEXT,
      processed INTEGER DEFAULT 0,
      extension TEXT GENERATED ALWAYS AS (CASE
        WHEN instr(filepath, '.') = 0 THEN ''
        ELSE lower(substr(filepath, length(rtrim(filepath, replace(filepath, '.', ''))) + 1))
      END) VIRTUAL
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
    CREATE INDEX IF NOT EXISTS idx_images_extension ON images(extension, filepath);
    CREATE INDEX IF NOT EXISTS idx_image_tags_image_id ON image_tags(image_id);

    CREATE TABLE IF NOT EXISTS tag_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE
    );

    -- タグ条件を名前付きで保存する (スマートフォルダ)。filter は JSON
    CREATE TABLE IF NOT EXISTS smart_folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      filter TEXT NOT NULL,
      created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS tag_group_tags (
      group_id INTEGER,
      tag_id INTEGER,
      PRIMARY KEY (group_id, tag_id),
      FOREIGN KEY (group_id) REFERENCES tag_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
    );

    -- PNG メタデータから取り出した生成プロンプト。FTS5 の本文テーブルになる
    CREATE TABLE IF NOT EXISTS image_prompts (
      image_id INTEGER PRIMARY KEY,
      prompt TEXT NOT NULL DEFAULT '',
      negative TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      seed TEXT NOT NULL DEFAULT '',
      raw TEXT NOT NULL DEFAULT '',
      indexed_at TEXT,
      FOREIGN KEY (image_id) REFERENCES images(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_image_prompts_indexed_at ON image_prompts(indexed_at);
  `)

  createPromptSearch(db)
}

/** 未適用のものだけを `version` の昇順で適用する。末尾に足していく */
const MIGRATIONS: Migration[] = [{ version: 1, name: 'base schema', up: createBaseSchema }]

/** このアプリが知っている最新のスキーマバージョン */
export const SCHEMA_VERSION = MIGRATIONS.reduce((max, m) => Math.max(max, m.version), 0)

export function initSchema(db: SqliteDatabase) {
  const current = db.pragma('user_version', { simple: true }) as number

  if (current > SCHEMA_VERSION) {
    console.warn(
      `[DB] schema version ${current} is newer than ${SCHEMA_VERSION}; migrations are skipped`
    )
    return
  }

  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue
    console.log(`[DB] applying schema migration ${migration.version} (${migration.name})`)
    migration.up(db)
    db.pragma(`user_version = ${migration.version}`)
  }
}

export function initPragma(db: SqliteDatabase) {
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('temp_store = MEMORY')
  db.pragma('cache_size = -64000') // 64MB cache
  // better-sqlite3 の既定に頼らず明示する (CASCADE を効かせる)
  db.pragma('foreign_keys = ON')
}
