//! SQLite 層。既存ライブラリの `taggedviewer.sqlite` をそのまま開く。
//! スキーマは src/main/db/schema.ts のバージョン 1 と同じ。

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::time::Duration;

use rusqlite::{params, params_from_iter, types::Value as SqlValue, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::state::{save_last_library, AppState, DbState};

const SCHEMA_VERSION: i64 = 1;

const BASE_SCHEMA: &str = r#"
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
"#;

const FTS_SQL: &str = r#"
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
"#;

#[derive(Serialize, Clone, Debug)]
pub struct Image {
    pub id: i64,
    pub filepath: String,
    pub scanned_at: Option<String>,
    pub file_modified_at: Option<String>,
    pub processed: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct Tag {
    pub id: i64,
    pub name: String,
    pub count: i64,
    pub is_favorite: bool,
    pub is_hidden: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct ImagePage {
    pub images: Vec<Image>,
    pub total: i64,
}

#[derive(Serialize, Clone, Debug)]
pub struct TagGroup {
    pub id: i64,
    pub name: String,
    pub tags: Vec<Tag>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct TagFilter {
    #[serde(default)]
    pub all: Vec<String>,
    #[serde(default)]
    pub any: Vec<String>,
    #[serde(default)]
    pub none: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct SmartFolder {
    pub id: i64,
    pub name: String,
    pub filter: TagFilter,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SyncSummary {
    pub added: usize,
    pub removed: usize,
    pub added_paths: Vec<String>,
    pub updated_paths: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub thread_count: i64,
    pub language: String,
    pub library_path: Option<String>,
    pub watch_enabled: bool,
    pub thumbnail_quality: String,
    pub slideshow_interval: i64,
    pub slideshow_loop: bool,
    pub slideshow_shuffle: bool,
}

// ---------------------------------------------------------------------------
// 接続とスキーマ
// ---------------------------------------------------------------------------

fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    let current: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if current > SCHEMA_VERSION {
        crate::dlog!("[DB] schema version {current} is newer than {SCHEMA_VERSION}; migrations are skipped");
        return Ok(());
    }
    if current < 1 {
        conn.execute_batch(BASE_SCHEMA)?;
        // FTS5 が使えない SQLite でも起動は止めない (既存アプリと同じ)
        if let Err(err) = conn.execute_batch(FTS_SQL) {
            crate::dlog!("[DB] FTS5 is unavailable; prompt search is disabled: {err}");
        }
        conn.pragma_update(None, "user_version", 1)?;
    }
    Ok(())
}

pub fn open_library(state: &AppState, library_path: &str) -> Result<String, String> {
    let lib = PathBuf::from(library_path);
    fs::create_dir_all(lib.join(".taggedviewer")).map_err(|e| format!("create library dir: {e}"))?;
    let db_path = lib.join(".taggedviewer").join("taggedviewer.sqlite");
    let conn = Connection::open(&db_path).map_err(|e| format!("open sqlite: {e}"))?;
    conn.busy_timeout(Duration::from_millis(5000)).map_err(|e| e.to_string())?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY;
         PRAGMA cache_size = -64000; PRAGMA foreign_keys = ON;",
    )
    .map_err(|e| e.to_string())?;
    init_schema(&conn).map_err(|e| e.to_string())?;

    let library_value = serde_json::to_string(library_path).unwrap_or_default();
    conn.execute(
        "INSERT OR REPLACE INTO settings (key, value) VALUES ('libraryPath', ?1)",
        params![library_value],
    )
    .map_err(|e| e.to_string())?;

    let mut guard = state.db.lock().unwrap();
    *guard = Some(DbState {
        conn,
        lib_path: library_path.to_string(),
        random_key: None,
        tags_cache: None,
    });
    drop(guard);
    state.generation.fetch_add(1, Ordering::SeqCst);
    save_last_library(&state.user_data, library_path);
    Ok(library_path.to_string())
}

/** 接続を閉じる。終了時に WAL をチェックポイントしてから閉じる */
pub fn close(state: &AppState) {
    let taken = state.db.lock().unwrap().take();
    if let Some(db) = taken {
        let _ = db.conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
        let _ = db.conn.close();
    }
}

pub fn is_open(state: &AppState) -> bool {
    state.db.lock().unwrap().is_some()
}

pub fn current_library(state: &AppState) -> Option<String> {
    state.db.lock().unwrap().as_ref().map(|db| db.lib_path.clone())
}

fn with_db<T>(
    state: &AppState,
    f: impl FnOnce(&mut DbState) -> Result<T, String>,
) -> Result<T, String> {
    let mut guard = state.db.lock().unwrap();
    let db = guard.as_mut().ok_or_else(|| "no library open".to_string())?;
    f(db)
}

// ---------------------------------------------------------------------------
// 一覧
// ---------------------------------------------------------------------------

const IMAGE_COLUMNS: &str = "i.id, i.filepath, i.scanned_at, i.file_modified_at, i.processed";

fn row_to_image(row: &Row) -> rusqlite::Result<Image> {
    Ok(Image {
        id: row.get("id")?,
        filepath: row.get("filepath")?,
        scanned_at: row.get("scanned_at")?,
        file_modified_at: row.get("file_modified_at")?,
        processed: row.get::<_, Option<i64>>("processed")?.unwrap_or(0) != 0,
    })
}

fn file_name_sql() -> &'static str {
    "replace(i.filepath, rtrim(i.filepath, replace(replace(i.filepath, '/', ''), '\\', '')), '')"
}

fn ensure_random_order(db: &mut DbState, seed: i64) -> Result<(), String> {
    let key = (db.lib_path.clone(), seed);
    if db.random_key.as_ref() == Some(&key) {
        let cached: i64 = db
            .conn
            .query_row("SELECT COUNT(*) FROM random_order", [], |r| r.get(0))
            .unwrap_or(-1);
        let total: i64 = db
            .conn
            .query_row("SELECT COUNT(*) FROM images", [], |r| r.get(0))
            .unwrap_or(-2);
        if cached == total {
            return Ok(());
        }
    }
    db.conn
        .execute_batch(
            "CREATE TEMP TABLE IF NOT EXISTS random_order (id INTEGER PRIMARY KEY, rank INTEGER);
             DELETE FROM random_order;
             INSERT INTO random_order (id, rank) SELECT id, ROW_NUMBER() OVER (ORDER BY RANDOM()) FROM images;",
        )
        .map_err(|e| e.to_string())?;
    db.random_key = Some(key);
    Ok(())
}

fn order_clause(sort_by: &str, order: &str) -> String {
    let dir = if order == "asc" { "ASC" } else { "DESC" };
    match sort_by {
        "name" => format!("ORDER BY {} {dir}, i.filepath {dir}", file_name_sql()),
        "ext" => format!("ORDER BY i.extension {dir}, i.filepath {dir}"),
        "random" => "ORDER BY COALESCE((SELECT rank FROM random_order r WHERE r.id = i.id), 2147483647) ASC, i.id ASC".to_string(),
        _ => format!("ORDER BY COALESCE(i.file_modified_at, i.scanned_at) {dir}"),
    }
}

pub fn get_images_page(
    state: &AppState,
    limit: i64,
    offset: i64,
    sort_by: &str,
    order: &str,
    seed: Option<i64>,
) -> Result<ImagePage, String> {
    with_db(state, |db| {
        if sort_by == "random" {
            ensure_random_order(db, seed.unwrap_or(1))?;
        }
        let sql = format!(
            "SELECT {IMAGE_COLUMNS}, COUNT(*) OVER () as total FROM images i {} LIMIT ? OFFSET ?",
            order_clause(sort_by, order)
        );
        let mut stmt = db.conn.prepare(&sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![limit, offset], |row| {
                Ok((row_to_image(row)?, row.get::<_, i64>("total")?))
            })
            .map_err(|e| e.to_string())?;
        let mut images = Vec::new();
        let mut total = 0;
        for row in rows {
            let (image, t) = row.map_err(|e| e.to_string())?;
            total = t;
            images.push(image);
        }
        if images.is_empty() {
            total = 0;
        }
        Ok(ImagePage { images, total })
    })
}

fn normalize_tag_filter(filter: &TagFilter) -> TagFilter {
    let clean = |names: &[String]| {
        let mut out: Vec<String> = Vec::new();
        for name in names {
            let trimmed = name.trim();
            if !trimmed.is_empty() && !out.iter().any(|n| n == trimmed) {
                out.push(trimmed.to_string());
            }
        }
        out
    };
    TagFilter {
        all: clean(&filter.all),
        any: clean(&filter.any),
        none: clean(&filter.none),
    }
}

fn build_tag_filter_sql(filter: &TagFilter, params: &mut Vec<SqlValue>) -> String {
    let mut parts = Vec::new();
    let exists = |operator: &str, names: &[String], params: &mut Vec<SqlValue>| -> String {
        let placeholders = vec!["?"; names.len()].join(",");
        for name in names {
            params.push(SqlValue::Text(name.clone()));
        }
        format!(
            "AND {operator} (SELECT 1 FROM image_tags it JOIN tags t ON it.tag_id = t.id WHERE it.image_id = i.id AND t.name IN ({placeholders}))"
        )
    };
    for name in &filter.all {
        parts.push(exists("EXISTS", std::slice::from_ref(name), params));
    }
    if !filter.any.is_empty() {
        parts.push(exists("EXISTS", &filter.any, params));
    }
    if !filter.none.is_empty() {
        parts.push(exists("NOT EXISTS", &filter.none, params));
    }
    parts.join("\n")
}

pub fn get_images_by_tag_filter(
    state: &AppState,
    filter: &TagFilter,
    limit: i64,
    offset: i64,
    sort_by: &str,
    order: &str,
    seed: Option<i64>,
) -> Result<ImagePage, String> {
    let normalized = normalize_tag_filter(filter);
    with_db(state, |db| {
        if sort_by == "random" {
            ensure_random_order(db, seed.unwrap_or(1))?;
        }
        let mut values: Vec<SqlValue> = Vec::new();
        let filter_sql = build_tag_filter_sql(&normalized, &mut values);
        let where_clause = if filter_sql.is_empty() {
            String::new()
        } else {
            format!("WHERE 1 = 1\n{filter_sql}")
        };
        let sql = format!(
            "SELECT {IMAGE_COLUMNS}, COUNT(*) OVER () as total FROM images i {where_clause} {} LIMIT ? OFFSET ?",
            order_clause(sort_by, order)
        );
        values.push(SqlValue::Integer(limit));
        values.push(SqlValue::Integer(offset));
        let mut stmt = db.conn.prepare(&sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params_from_iter(values.iter()), |row| {
                Ok((row_to_image(row)?, row.get::<_, i64>("total")?))
            })
            .map_err(|e| e.to_string())?;
        let mut images = Vec::new();
        let mut total = 0;
        for row in rows {
            let (image, t) = row.map_err(|e| e.to_string())?;
            total = t;
            images.push(image);
        }
        if images.is_empty() {
            total = 0;
        }
        Ok(ImagePage { images, total })
    })
}

pub fn get_image_count(state: &AppState) -> Result<i64, String> {
    with_db(state, |db| {
        db.conn
            .query_row("SELECT COUNT(*) FROM images", [], |r| r.get(0))
            .map_err(|e| e.to_string())
    })
}

// ---------------------------------------------------------------------------
// タグ
// ---------------------------------------------------------------------------

const ALL_TAGS_SQL: &str = "
  SELECT t.id, t.name, t.is_favorite, t.is_hidden, COUNT(it.image_id) as count
  FROM tags t
  LEFT JOIN image_tags it ON it.tag_id = t.id
  GROUP BY t.id
  ORDER BY t.is_hidden ASC, t.name ASC
";

fn row_to_tag(row: &Row) -> rusqlite::Result<Tag> {
    Ok(Tag {
        id: row.get("id")?,
        name: row.get("name")?,
        count: row.get::<_, Option<i64>>("count")?.unwrap_or(0),
        is_favorite: row.get::<_, Option<i64>>("is_favorite")?.unwrap_or(0) != 0,
        is_hidden: row.get::<_, Option<i64>>("is_hidden")?.unwrap_or(0) != 0,
    })
}

fn invalidate_tags(db: &mut DbState) {
    db.tags_cache = None;
}

pub fn get_all_tags(state: &AppState) -> Result<Vec<Tag>, String> {
    with_db(state, |db| {
        if let Some(cache) = &db.tags_cache {
            return Ok(cache.clone());
        }
        let mut stmt = db.conn.prepare(ALL_TAGS_SQL).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], row_to_tag)
            .map_err(|e| e.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())?;
        db.tags_cache = Some(rows.clone());
        Ok(rows)
    })
}

pub fn get_tags_for_image(state: &AppState, image_id: i64) -> Result<Vec<Tag>, String> {
    with_db(state, |db| {
        let sql = "
          SELECT t.id, t.name, t.is_favorite, t.is_hidden,
                 (SELECT COUNT(*) FROM image_tags it2 WHERE it2.tag_id = t.id) as count
          FROM tags t
          JOIN image_tags it ON t.id = it.tag_id
          WHERE it.image_id = ?
          ORDER BY t.is_hidden ASC, t.name ASC
        ";
        let mut stmt = db.conn.prepare(sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![image_id], row_to_tag)
            .map_err(|e| e.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    })
}

pub fn toggle_tag_flag(state: &AppState, id: i64, column: &str) -> Result<Tag, String> {
    with_db(state, |db| {
        let sql = format!("UPDATE tags SET {column} = 1 - {column} WHERE id = ?");
        db.conn.execute(&sql, params![id]).map_err(|e| e.to_string())?;
        invalidate_tags(db);
        let tag = db
            .conn
            .query_row(
                "SELECT t.id, t.name, t.is_favorite, t.is_hidden,
                        (SELECT COUNT(*) FROM image_tags it WHERE it.tag_id = t.id) as count
                 FROM tags t WHERE t.id = ?",
                params![id],
                row_to_tag,
            )
            .map_err(|e| e.to_string())?;
        Ok(tag)
    })
}

fn unique_positive_ids(ids: &[i64]) -> Vec<i64> {
    let mut out: Vec<i64> = Vec::new();
    for id in ids {
        if *id > 0 && !out.contains(id) {
            out.push(*id);
        }
    }
    out
}

fn unique_tag_names(names: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for name in names {
        let trimmed = name.trim();
        if !trimmed.is_empty() && !out.iter().any(|n| n == trimmed) {
            out.push(trimmed.to_string());
        }
    }
    out
}

pub fn add_tags_to_images(state: &AppState, ids: &[i64], names: &[String]) -> Result<i64, String> {
    let image_ids = unique_positive_ids(ids);
    let tag_names = unique_tag_names(names);
    if image_ids.is_empty() || tag_names.is_empty() {
        return Ok(0);
    }
    with_db(state, |db| {
        let tx = db.conn.transaction().map_err(|e| e.to_string())?;
        let mut added = 0i64;
        {
            let mut insert_tag = tx.prepare("INSERT OR IGNORE INTO tags (name) VALUES (?)").map_err(|e| e.to_string())?;
            let mut get_tag = tx.prepare("SELECT id FROM tags WHERE name = ?").map_err(|e| e.to_string())?;
            let mut link = tx
                .prepare("INSERT OR IGNORE INTO image_tags (image_id, tag_id, score) VALUES (?, ?, 1.0)")
                .map_err(|e| e.to_string())?;
            let mut tag_ids = Vec::new();
            for name in &tag_names {
                insert_tag.execute(params![name]).map_err(|e| e.to_string())?;
                let id: i64 = get_tag.query_row(params![name], |r| r.get(0)).map_err(|e| e.to_string())?;
                tag_ids.push(id);
            }
            for image_id in &image_ids {
                for tag_id in &tag_ids {
                    added += link.execute(params![image_id, tag_id]).map_err(|e| e.to_string())? as i64;
                }
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        invalidate_tags(db);
        Ok(added)
    })
}

pub fn remove_tags_from_images(state: &AppState, ids: &[i64], names: &[String]) -> Result<i64, String> {
    let image_ids = unique_positive_ids(ids);
    let tag_names = unique_tag_names(names);
    if image_ids.is_empty() || tag_names.is_empty() {
        return Ok(0);
    }
    let image_ph = vec!["?"; image_ids.len()].join(",");
    let name_ph = vec!["?"; tag_names.len()].join(",");
    let sql = format!(
        "DELETE FROM image_tags WHERE image_id IN ({image_ph}) AND tag_id IN (SELECT id FROM tags WHERE name IN ({name_ph}))"
    );
    let mut values: Vec<SqlValue> = image_ids.iter().map(|id| SqlValue::Integer(*id)).collect();
    values.extend(tag_names.iter().map(|name| SqlValue::Text(name.clone())));
    with_db(state, |db| {
        let removed = db
            .conn
            .execute(&sql, params_from_iter(values.iter()))
            .map_err(|e| e.to_string())? as i64;
        invalidate_tags(db);
        Ok(removed)
    })
}

pub fn reset_processed_images(state: &AppState, ids: &[i64]) -> Result<i64, String> {
    let image_ids = unique_positive_ids(ids);
    if image_ids.is_empty() {
        return Ok(0);
    }
    let placeholders = vec!["?"; image_ids.len()].join(",");
    let sql = format!("UPDATE images SET processed = 0 WHERE id IN ({placeholders})");
    let values: Vec<SqlValue> = image_ids.iter().map(|id| SqlValue::Integer(*id)).collect();
    with_db(state, |db| {
        let updated = db
            .conn
            .execute(&sql, params_from_iter(values.iter()))
            .map_err(|e| e.to_string())? as i64;
        Ok(updated)
    })
}

fn replace_tag_name_in_smart_folders(conn: &Connection, from: &str, to: &str) -> rusqlite::Result<()> {
    if from == to {
        return Ok(());
    }
    let mut stmt = conn.prepare("SELECT id, filter FROM smart_folders")?;
    let rows: Vec<(i64, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for (id, filter_json) in rows {
        let Ok(parsed) = serde_json::from_str::<TagFilter>(&filter_json) else { continue };
        let filter = normalize_tag_filter(&parsed);
        let replace = |names: &[String]| -> Vec<String> {
            names.iter().map(|n| if n == from { to.to_string() } else { n.clone() }).collect()
        };
        let next = normalize_tag_filter(&TagFilter {
            all: replace(&filter.all),
            any: replace(&filter.any),
            none: replace(&filter.none),
        });
        if next != filter {
            let next_text = serde_json::to_string(&next).unwrap_or_default();
            conn.execute("UPDATE smart_folders SET filter = ? WHERE id = ?", params![next_text, id])?;
        }
    }
    Ok(())
}

pub fn rename_tag(state: &AppState, tag_id: i64, new_name: &str) -> Result<Value, String> {
    let name = new_name.trim();
    if name.is_empty() {
        return Ok(json!({ "success": false, "reason": "invalid" }));
    }
    with_db(state, |db| {
        let current: Option<String> = db
            .conn
            .query_row("SELECT name FROM tags WHERE id = ?", params![tag_id], |r| r.get(0))
            .optional()
            .map_err(|e| e.to_string())?;
        let Some(current) = current else {
            return Ok(json!({ "success": false, "reason": "missing" }));
        };
        if current == name {
            return Ok(json!({ "success": true }));
        }
        let duplicate: Option<i64> = db
            .conn
            .query_row("SELECT id FROM tags WHERE name = ?", params![name], |r| r.get(0))
            .optional()
            .map_err(|e| e.to_string())?;
        if duplicate.is_some() {
            return Ok(json!({ "success": false, "reason": "duplicate" }));
        }
        let tx = db.conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("UPDATE tags SET name = ? WHERE id = ?", params![name, tag_id])
            .map_err(|e| e.to_string())?;
        replace_tag_name_in_smart_folders(&tx, &current, name).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        invalidate_tags(db);
        Ok(json!({ "success": true }))
    })
}

pub fn merge_tags(state: &AppState, source_id: i64, target_id: i64) -> Result<Value, String> {
    if source_id == target_id {
        return Ok(json!({ "merged": false, "moved": 0 }));
    }
    with_db(state, |db| {
        let get = |id: i64| -> Result<Option<(i64, String, i64, i64)>, String> {
            db.conn
                .query_row(
                    "SELECT id, name, is_favorite, is_hidden FROM tags WHERE id = ?",
                    params![id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .optional()
                .map_err(|e| e.to_string())
        };
        let (Some((_, source_name, source_fav, source_hidden)), Some((_, target_name, target_fav, target_hidden))) =
            (get(source_id)?, get(target_id)?)
        else {
            return Ok(json!({ "merged": false, "moved": 0 }));
        };
        let tx = db.conn.transaction().map_err(|e| e.to_string())?;
        let moved: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM image_tags it WHERE it.tag_id = ? AND NOT EXISTS (SELECT 1 FROM image_tags x WHERE x.image_id = it.image_id AND x.tag_id = ?)",
                params![source_id, target_id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT OR IGNORE INTO image_tags (image_id, tag_id, score) SELECT image_id, ?, score FROM image_tags WHERE tag_id = ?",
            params![target_id, source_id],
        )
        .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM image_tags WHERE tag_id = ?", params![source_id])
            .map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT OR IGNORE INTO tag_group_tags (group_id, tag_id) SELECT group_id, ? FROM tag_group_tags WHERE tag_id = ?",
            params![target_id, source_id],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE tags SET is_favorite = ?, is_hidden = ? WHERE id = ?",
            params![
                if target_fav != 0 || source_fav != 0 { 1 } else { 0 },
                if target_hidden != 0 || source_hidden != 0 { 1 } else { 0 },
                target_id
            ],
        )
        .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM tags WHERE id = ?", params![source_id])
            .map_err(|e| e.to_string())?;
        replace_tag_name_in_smart_folders(&tx, &source_name, &target_name)
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        invalidate_tags(db);
        Ok(json!({ "merged": true, "moved": moved }))
    })
}

// ---------------------------------------------------------------------------
// タググループ・スマートフォルダ
// ---------------------------------------------------------------------------

pub fn get_all_tag_groups(state: &AppState) -> Result<Vec<TagGroup>, String> {
    with_db(state, |db| {
        let mut stmt = db
            .conn
            .prepare(
                "SELECT g.id AS group_id, g.name AS group_name, t.id, t.name, t.is_favorite, t.is_hidden
                 FROM tag_groups g
                 LEFT JOIN tag_group_tags tgt ON tgt.group_id = g.id
                 LEFT JOIN tags t ON t.id = tgt.tag_id
                 ORDER BY g.name ASC, t.name ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>("group_id")?,
                    row.get::<_, String>("group_name")?,
                    row.get::<_, Option<i64>>("id")?,
                    row.get::<_, Option<String>>("name")?,
                    row.get::<_, Option<i64>>("is_favorite")?,
                    row.get::<_, Option<i64>>("is_hidden")?,
                ))
            })
            .map_err(|e| e.to_string())?;
        let mut groups: Vec<TagGroup> = Vec::new();
        for row in rows {
            let (group_id, group_name, tag_id, tag_name, fav, hidden) = row.map_err(|e| e.to_string())?;
            if groups.last().map(|g| g.id) != Some(group_id) {
                groups.push(TagGroup { id: group_id, name: group_name, tags: Vec::new() });
            }
            if let (Some(id), Some(name)) = (tag_id, tag_name) {
                groups.last_mut().unwrap().tags.push(Tag {
                    id,
                    name,
                    count: 0,
                    is_favorite: fav.unwrap_or(0) != 0,
                    is_hidden: hidden.unwrap_or(0) != 0,
                });
            }
        }
        Ok(groups)
    })
}

pub fn create_tag_group(state: &AppState, name: &str, tag_ids: &[i64]) -> Result<Vec<TagGroup>, String> {
    with_db(state, |db| {
        let tx = db.conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("INSERT INTO tag_groups (name) VALUES (?)", params![name])
            .map_err(|e| e.to_string())?;
        let group_id = tx.last_insert_rowid();
        for tag_id in tag_ids {
            tx.execute("INSERT INTO tag_group_tags (group_id, tag_id) VALUES (?, ?)", params![group_id, tag_id])
                .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    })?;
    get_all_tag_groups(state)
}

pub fn update_tag_group(state: &AppState, id: i64, name: &str, tag_ids: &[i64]) -> Result<Vec<TagGroup>, String> {
    with_db(state, |db| {
        let tx = db.conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("UPDATE tag_groups SET name = ? WHERE id = ?", params![name, id])
            .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM tag_group_tags WHERE group_id = ?", params![id])
            .map_err(|e| e.to_string())?;
        for tag_id in tag_ids {
            tx.execute("INSERT INTO tag_group_tags (group_id, tag_id) VALUES (?, ?)", params![id, tag_id])
                .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    })?;
    get_all_tag_groups(state)
}

pub fn delete_tag_group(state: &AppState, id: i64) -> Result<Vec<TagGroup>, String> {
    with_db(state, |db| {
        db.conn
            .execute("DELETE FROM tag_groups WHERE id = ?", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    })?;
    get_all_tag_groups(state)
}

pub fn get_smart_folders(state: &AppState) -> Result<Vec<SmartFolder>, String> {
    with_db(state, |db| {
        let mut stmt = db
            .conn
            .prepare("SELECT id, name, filter FROM smart_folders ORDER BY name ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok((row.get::<_, i64>("id")?, row.get::<_, String>("name")?, row.get::<_, String>("filter")?))
            })
            .map_err(|e| e.to_string())?;
        let mut folders = Vec::new();
        for row in rows {
            let (id, name, filter_text) = row.map_err(|e| e.to_string())?;
            let filter = serde_json::from_str::<TagFilter>(&filter_text)
                .map(|f| normalize_tag_filter(&f))
                .unwrap_or_default();
            folders.push(SmartFolder { id, name, filter });
        }
        Ok(folders)
    })
}

pub fn save_smart_folder(state: &AppState, name: &str, filter: &TagFilter) -> Result<Vec<SmartFolder>, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("smart folder name is required".to_string());
    }
    let filter_text = serde_json::to_string(&normalize_tag_filter(filter)).unwrap_or_default();
    with_db(state, |db| {
        db.conn
            .execute(
                "INSERT INTO smart_folders (name, filter, created_at) VALUES (?, ?, ?)
                 ON CONFLICT(name) DO UPDATE SET filter = excluded.filter",
                params![name, filter_text, chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    })?;
    get_smart_folders(state)
}

pub fn delete_smart_folder(state: &AppState, id: i64) -> Result<Vec<SmartFolder>, String> {
    with_db(state, |db| {
        db.conn
            .execute("DELETE FROM smart_folders WHERE id = ?", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    })?;
    get_smart_folders(state)
}

// ---------------------------------------------------------------------------
// 設定
// ---------------------------------------------------------------------------

pub fn default_settings() -> Settings {
    Settings {
        thread_count: 2,
        language: "en".to_string(),
        library_path: None,
        watch_enabled: false,
        thumbnail_quality: "fast".to_string(),
        slideshow_interval: 5,
        slideshow_loop: true,
        slideshow_shuffle: false,
    }
}

pub fn get_settings(state: &AppState) -> Result<Settings, String> {
    with_db(state, |db| {
        let mut settings = default_settings();
        let read_raw = |key: &str| -> Option<String> {
            db.conn
                .query_row("SELECT value FROM settings WHERE key = ?", params![key], |r| r.get::<_, String>(0))
                .optional()
                .ok()
                .flatten()
        };
        if let Some(v) = read_raw("threadCount").and_then(|s| serde_json::from_str::<i64>(&s).ok()) {
            settings.thread_count = v;
        }
        if let Some(v) = read_raw("language").and_then(|s| serde_json::from_str::<String>(&s).ok()) {
            settings.language = v;
        }
        settings.library_path = read_raw("libraryPath")
            .and_then(|s| serde_json::from_str::<Option<String>>(&s).ok())
            .flatten();
        if let Some(v) = read_raw("watchEnabled").and_then(|s| serde_json::from_str::<bool>(&s).ok()) {
            settings.watch_enabled = v;
        }
        settings.thumbnail_quality = match read_raw("thumbnailQuality").and_then(|s| serde_json::from_str::<String>(&s).ok()) {
            Some(v) if v == "high" => "high".to_string(),
            _ => "fast".to_string(),
        };
        if let Some(v) = read_raw("slideshowInterval").and_then(|s| serde_json::from_str::<i64>(&s).ok()) {
            settings.slideshow_interval = v;
        }
        if let Some(v) = read_raw("slideshowLoop").and_then(|s| serde_json::from_str::<bool>(&s).ok()) {
            settings.slideshow_loop = v;
        }
        if let Some(v) = read_raw("slideshowShuffle").and_then(|s| serde_json::from_str::<bool>(&s).ok()) {
            settings.slideshow_shuffle = v;
        }
        Ok(settings)
    })
}

pub fn update_settings(state: &AppState, patch: &Value) -> Result<Settings, String> {
    let keys = [
        "threadCount",
        "language",
        "libraryPath",
        "watchEnabled",
        "thumbnailQuality",
        "slideshowInterval",
        "slideshowLoop",
        "slideshowShuffle",
    ];
    with_db(state, |db| {
        for key in keys {
            if let Some(value) = patch.get(key) {
                if !value.is_null() {
                    db.conn
                        .execute(
                            "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
                            params![key, value.to_string()],
                        )
                        .map_err(|e| e.to_string())?;
                }
            }
        }
        Ok(())
    })?;
    get_settings(state)
}

// ---------------------------------------------------------------------------
// 同期とタグ付け結果の書き込み
// ---------------------------------------------------------------------------

pub fn sync_registered_files(state: &AppState, files: &[(String, String)]) -> Result<(usize, usize, Vec<String>, Vec<String>), String> {
    with_db(state, |db| {
        let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let tx = db.conn.transaction().map_err(|e| e.to_string())?;
        let mut added = 0;
        let mut updated_paths = Vec::new();
        let mut added_paths = Vec::new();
        for (filepath, mtime) in files {
            let existing: Option<(i64, Option<String>)> = tx
                .query_row(
                    "SELECT id, file_modified_at FROM images WHERE filepath = ?",
                    params![filepath],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| e.to_string())?;
            match existing {
                None => {
                    tx.execute(
                        "INSERT OR IGNORE INTO images (filepath, scanned_at, file_modified_at, processed) VALUES (?, ?, ?, 0)",
                        params![filepath, now, mtime],
                    )
                    .map_err(|e| e.to_string())?;
                    added += 1;
                    added_paths.push(filepath.clone());
                }
                Some((id, old_mtime)) => {
                    if old_mtime.as_deref() != Some(mtime.as_str()) {
                        tx.execute(
                            "UPDATE images SET file_modified_at = ?, processed = 0 WHERE id = ?",
                            params![mtime, id],
                        )
                        .map_err(|e| e.to_string())?;
                        updated_paths.push(filepath.clone());
                    }
                }
            }
        }
        // 消えたファイルを外す (現在の走査結果に無い行)
        let mut removed = 0;
        let registered: Vec<(i64, String)> = {
            let mut stmt = tx.prepare("SELECT id, filepath FROM images").map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .map_err(|e| e.to_string())?
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(|e| e.to_string())?;
            rows
        };
        let scanned: std::collections::HashSet<&str> = files.iter().map(|(p, _)| p.as_str()).collect();
        for (id, filepath) in registered {
            if !scanned.contains(filepath.as_str()) {
                tx.execute("DELETE FROM images WHERE id = ?", params![id]).map_err(|e| e.to_string())?;
                removed += 1;
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        if added > 0 || removed > 0 || !updated_paths.is_empty() {
            invalidate_tags(db);
        }
        Ok((added, removed, added_paths, updated_paths))
    })
}

pub fn process_image_results(state: &AppState, image_id: i64, tag_names: &[String]) -> Result<(), String> {
    with_db(state, |db| {
        let tx = db.conn.transaction().map_err(|e| e.to_string())?;
        {
            let mut insert_tag = tx.prepare("INSERT OR IGNORE INTO tags (name) VALUES (?)").map_err(|e| e.to_string())?;
            let mut get_tag = tx.prepare("SELECT id FROM tags WHERE name = ?").map_err(|e| e.to_string())?;
            let mut link = tx
                .prepare("INSERT OR IGNORE INTO image_tags (image_id, tag_id, score) VALUES (?, ?, 1.0)")
                .map_err(|e| e.to_string())?;
            for raw_name in tag_names {
                let name = raw_name.trim();
                if name.is_empty() {
                    continue;
                }
                insert_tag.execute(params![name]).map_err(|e| e.to_string())?;
                let tag_id: i64 = get_tag.query_row(params![name], |r| r.get(0)).map_err(|e| e.to_string())?;
                link.execute(params![image_id, tag_id]).map_err(|e| e.to_string())?;
            }
            tx.execute("UPDATE images SET processed = 1 WHERE id = ?", params![image_id])
                .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        invalidate_tags(db);
        Ok(())
    })
}

/** 未処理の画像のうち、除外集合に無い先頭の 1 件 */
pub fn next_unprocessed_excluding(state: &AppState, exclude: &std::collections::HashSet<i64>) -> Option<(i64, String)> {
    with_db(state, |db| next_unprocessed_excluding_db(db, exclude))
        .ok()
        .flatten()
}

fn next_unprocessed_excluding_db(
    db: &mut DbState,
    exclude: &std::collections::HashSet<i64>,
) -> Result<Option<(i64, String)>, String> {
    let mut stmt = db
        .conn
        .prepare("SELECT id, filepath FROM images WHERE processed = 0 ORDER BY id LIMIT 500")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
        .map_err(|e| e.to_string())?;
    for row in rows {
        let (id, filepath) = row.map_err(|e| e.to_string())?;
        if !exclude.contains(&id) {
            return Ok(Some((id, filepath)));
        }
    }
    Ok(None)
}

pub fn unprocessed_count(state: &AppState) -> i64 {
    with_db(state, |db| {
        db.conn
            .query_row("SELECT COUNT(*) FROM images WHERE processed = 0", [], |r| r.get(0))
            .map_err(|e| e.to_string())
    })
    .unwrap_or(0)
}

pub fn reset_processed(state: &AppState) -> Result<(), String> {
    with_db(state, |db| {
        db.conn
            .execute("UPDATE images SET processed = 0", [])
            .map_err(|e| e.to_string())?;
        Ok(())
    })
}

pub fn is_registered(state: &AppState, filepath: &str) -> bool {
    with_db(state, |db| {
        let exists: Option<i64> = db
            .conn
            .query_row("SELECT 1 FROM images WHERE filepath = ? LIMIT 1", params![filepath], |r| r.get(0))
            .optional()
            .map_err(|e| e.to_string())?;
        Ok(exists.is_some())
    })
    .unwrap_or(false)
}

pub fn get_image_paths_by_ids(state: &AppState, ids: &[i64]) -> Vec<String> {
    let image_ids = unique_positive_ids(ids);
    if image_ids.is_empty() {
        return Vec::new();
    }
    let placeholders = vec!["?"; image_ids.len()].join(",");
    let sql = format!("SELECT filepath FROM images WHERE id IN ({placeholders})");
    let values: Vec<SqlValue> = image_ids.iter().map(|id| SqlValue::Integer(*id)).collect();
    with_db(state, |db| {
        let mut stmt = db.conn.prepare(&sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params_from_iter(values.iter()), |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    })
    .unwrap_or_default()
}

pub fn clear_database(state: &AppState) -> Result<(), String> {
    with_db(state, |db| {
        let tx = db.conn.transaction().map_err(|e| e.to_string())?;
        for table in [
            "image_tags",
            "image_prompts",
            "images",
            "tags",
            "tag_group_tags",
            "tag_groups",
            "smart_folders",
        ] {
            tx.execute(&format!("DELETE FROM {table}"), []).map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        invalidate_tags(db);
        Ok(())
    })
}

// ---------------------------------------------------------------------------
// プロンプトの索引化と全文検索 (FTS5)
// ---------------------------------------------------------------------------

pub struct PromptSaveRow {
    pub image_id: i64,
    pub prompt: String,
    pub negative: String,
    pub model: String,
    pub seed: String,
    pub raw: String,
    /** None = 読めなかった (次回の実行で再試行する) */
    pub indexed_at: Option<String>,
}

pub fn count_unindexed_prompts(state: &AppState) -> Result<i64, String> {
    with_db(state, count_unindexed_prompts_db)
}

fn count_unindexed_prompts_db(db: &mut DbState) -> Result<i64, String> {
    db.conn
        .query_row(
            "SELECT COUNT(*) FROM images i WHERE NOT EXISTS (
               SELECT 1 FROM image_prompts p WHERE p.image_id = i.id AND p.indexed_at IS NOT NULL
             )",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())
}

pub fn get_unindexed_prompt_files(state: &AppState, limit: i64, after_id: i64) -> Result<Vec<(i64, String)>, String> {
    with_db(state, |db| get_unindexed_prompt_files_db(db, limit, after_id))
}

fn get_unindexed_prompt_files_db(db: &mut DbState, limit: i64, after_id: i64) -> Result<Vec<(i64, String)>, String> {
    let mut stmt = db
        .conn
        .prepare(
            "SELECT i.id, i.filepath FROM images i
             WHERE i.id > ? AND NOT EXISTS (
               SELECT 1 FROM image_prompts p WHERE p.image_id = i.id AND p.indexed_at IS NOT NULL
             )
             ORDER BY i.id
             LIMIT ?",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![after_id, limit], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

pub fn save_image_prompts(state: &AppState, rows: &[PromptSaveRow]) -> Result<(), String> {
    with_db(state, |db| save_image_prompts_db(db, rows))
}

fn save_image_prompts_db(db: &mut DbState, rows: &[PromptSaveRow]) -> Result<(), String> {
    if rows.is_empty() {
        return Ok(());
    }
    let tx = db.conn.transaction().map_err(|e| e.to_string())?;
    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO image_prompts (image_id, prompt, negative, model, seed, raw, indexed_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(image_id) DO UPDATE SET
                   prompt = excluded.prompt,
                   negative = excluded.negative,
                   model = excluded.model,
                   seed = excluded.seed,
                   raw = excluded.raw,
                   indexed_at = excluded.indexed_at",
            )
            .map_err(|e| e.to_string())?;
        for row in rows {
            stmt.execute(params![
                row.image_id,
                row.prompt,
                row.negative,
                row.model,
                row.seed,
                row.raw,
                row.indexed_at
            ])
            .map_err(|e| e.to_string())?;
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

/** 検索窓の入力を FTS5 の MATCH 式にする (既存 prompt-search.ts と同じ) */
pub fn build_fts_query(input: &str) -> Option<String> {
    let tokens: Vec<String> = input
        .split(|c: char| c.is_whitespace() || c == ',')
        .map(|t| t.trim())
        .filter(|t| !t.is_empty())
        .filter(|t| t.chars().any(|c| c.is_alphanumeric()))
        .map(|t| t.to_string())
        .collect();
    if tokens.is_empty() {
        return None;
    }
    Some(
        tokens
            .iter()
            .map(|t| format!("\"{}\"", t.replace('"', "\"\"")))
            .collect::<Vec<_>>()
            .join(" AND "),
    )
}

#[allow(clippy::too_many_arguments)]
pub fn search_images_by_prompt(
    state: &AppState,
    query: &str,
    filter: &TagFilter,
    limit: i64,
    offset: i64,
    sort_by: &str,
    order: &str,
    seed: Option<i64>,
) -> Result<ImagePage, String> {
    let empty = ImagePage { images: Vec::new(), total: 0 };
    let Some(matched) = build_fts_query(query) else {
        return Ok(empty);
    };
    let normalized = normalize_tag_filter(filter);
    with_db(state, |db| {
        search_images_by_prompt_db(db, &matched, &normalized, limit, offset, sort_by, order, seed)
    })
    .or_else(|err| {
        crate::dlog!("[DB] Prompt search failed: {err}");
        Ok(empty)
    })
}

#[allow(clippy::too_many_arguments)]
fn search_images_by_prompt_db(
    db: &mut DbState,
    matched: &str,
    normalized: &TagFilter,
    limit: i64,
    offset: i64,
    sort_by: &str,
    order: &str,
    seed: Option<i64>,
) -> Result<ImagePage, String> {
    if sort_by == "random" {
        ensure_random_order(db, seed.unwrap_or(1))?;
    }
    let mut values: Vec<SqlValue> = vec![SqlValue::Text(matched.to_string())];
    let filter_sql = build_tag_filter_sql(normalized, &mut values);
    let sql = format!(
        "SELECT {IMAGE_COLUMNS}, COUNT(*) OVER () as total FROM images i
         JOIN image_prompt_fts ON image_prompt_fts.rowid = i.id
         WHERE image_prompt_fts MATCH ?
         {filter_sql}
         {} LIMIT ? OFFSET ?",
        order_clause(sort_by, order)
    );
    values.push(SqlValue::Integer(limit));
    values.push(SqlValue::Integer(offset));
    let mut stmt = db.conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params_from_iter(values.iter()), |row| {
            Ok((row_to_image(row)?, row.get::<_, i64>("total")?))
        })
        .map_err(|e| e.to_string())?;
    let mut images = Vec::new();
    let mut total = 0;
    for row in rows {
        let (image, t) = row.map_err(|e| e.to_string())?;
        total = t;
        images.push(image);
    }
    if images.is_empty() {
        total = 0;
    }
    Ok(ImagePage { images, total })
}

pub fn get_prompt_for_image(state: &AppState, image_id: i64) -> Result<Option<Value>, String> {
    with_db(state, |db| get_prompt_for_image_db(db, image_id))
}

fn get_prompt_for_image_db(db: &mut DbState, image_id: i64) -> Result<Option<Value>, String> {
    db.conn
        .query_row(
            "SELECT image_id, prompt, negative, model, seed, indexed_at FROM image_prompts WHERE image_id = ?",
            params![image_id],
            |row| {
                Ok(json!({
                    "image_id": row.get::<_, i64>(0)?,
                    "prompt": row.get::<_, String>(1)?,
                    "negative": row.get::<_, String>(2)?,
                    "model": row.get::<_, String>(3)?,
                    "seed": row.get::<_, String>(4)?,
                    "indexed_at": row.get::<_, Option<String>>(5)?,
                }))
            },
        )
        .optional()
        .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// タグのエクスポート / インポート (Electron 版と同じ JSON 形式)
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct TagBackupTag {
    pub name: String,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub hidden: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct TagBackupImage {
    pub filepath: String,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TagBackup {
    pub version: i64,
    pub exported_at: String,
    pub library_path: String,
    pub tags: Vec<TagBackupTag>,
    pub images: Vec<TagBackupImage>,
}

/** 読み込んだ JSON を検証する。形が違えば None */
pub fn parse_tag_backup(value: &Value) -> Option<TagBackup> {
    let backup: TagBackup = serde_json::from_value(value.clone()).ok()?;
    if backup.version != 1 {
        return None;
    }
    if backup.tags.iter().any(|tag| tag.name.trim().is_empty()) {
        return None;
    }
    if backup.images.iter().any(|image| image.filepath.is_empty()) {
        return None;
    }
    Some(backup)
}

pub fn export_tag_backup_db(db: &mut DbState) -> Result<(Vec<TagBackupTag>, Vec<TagBackupImage>), String> {
    let mut tags: Vec<TagBackupTag> = {
        let mut stmt = db
            .conn
            .prepare("SELECT name, is_favorite, is_hidden FROM tags ORDER BY name ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(TagBackupTag {
                    name: r.get(0)?,
                    favorite: r.get::<_, Option<i64>>(1)?.unwrap_or(0) != 0,
                    hidden: r.get::<_, Option<i64>>(2)?.unwrap_or(0) != 0,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(|e| e.to_string())?
    };
    tags.sort_by(|a, b| a.name.cmp(&b.name));
    let links: Vec<(String, String)> = {
        let mut stmt = db
            .conn
            .prepare(
                "SELECT i.filepath AS filepath, t.name AS name
                 FROM image_tags it
                 JOIN images i ON i.id = it.image_id
                 JOIN tags t ON t.id = it.tag_id
                 ORDER BY i.filepath ASC, t.name ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|e| e.to_string())?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(|e| e.to_string())?
    };
    let mut images: Vec<TagBackupImage> = Vec::new();
    for (filepath, name) in links {
        match images.last_mut() {
            Some(last) if last.filepath == filepath => last.tags.push(name),
            _ => images.push(TagBackupImage { filepath, tags: vec![name] }),
        }
    }
    Ok((tags, images))
}

pub fn export_tag_backup(state: &AppState) -> Result<(Vec<TagBackupTag>, Vec<TagBackupImage>), String> {
    with_db(state, export_tag_backup_db)
}

/** バックアップを現在のライブラリへ戻す。戻り値は (tags, linksAdded, imagesMatched, imagesMissing) */
pub fn import_tag_backup_db(db: &mut DbState, backup: &TagBackup) -> Result<(usize, usize, usize, usize), String> {
    let mut unique_tags: Vec<TagBackupTag> = Vec::new();
    for tag in &backup.tags {
        let name = tag.name.trim();
        if !name.is_empty() && !unique_tags.iter().any(|t| t.name == name) {
            unique_tags.push(TagBackupTag { name: name.to_string(), favorite: tag.favorite, hidden: tag.hidden });
        }
    }
    let tx = db.conn.transaction().map_err(|e| e.to_string())?;
    let mut links_added = 0usize;
    let mut images_matched = 0usize;
    let mut images_missing = 0usize;
    {
        let mut insert_tag = tx.prepare("INSERT OR IGNORE INTO tags (name) VALUES (?)").map_err(|e| e.to_string())?;
        let mut set_flags = tx
            .prepare("UPDATE tags SET is_favorite = ?, is_hidden = ? WHERE name = ?")
            .map_err(|e| e.to_string())?;
        let mut get_tag = tx.prepare("SELECT id FROM tags WHERE name = ?").map_err(|e| e.to_string())?;
        let mut get_image = tx.prepare("SELECT id FROM images WHERE filepath = ?").map_err(|e| e.to_string())?;
        let mut link = tx
            .prepare("INSERT OR IGNORE INTO image_tags (image_id, tag_id, score) VALUES (?, ?, 1.0)")
            .map_err(|e| e.to_string())?;
        let mut tag_ids: Vec<(String, i64)> = Vec::new();
        for tag in &unique_tags {
            insert_tag.execute(params![tag.name]).map_err(|e| e.to_string())?;
            set_flags
                .execute(params![if tag.favorite { 1 } else { 0 }, if tag.hidden { 1 } else { 0 }, tag.name])
                .map_err(|e| e.to_string())?;
            let id: i64 = get_tag.query_row(params![tag.name], |r| r.get(0)).map_err(|e| e.to_string())?;
            tag_ids.push((tag.name.clone(), id));
        }
        for image in &backup.images {
            let image_id: Option<i64> = get_image
                .query_row(params![image.filepath], |r| r.get(0))
                .optional()
                .map_err(|e| e.to_string())?;
            let Some(image_id) = image_id else {
                images_missing += 1;
                continue;
            };
            images_matched += 1;
            for tag_name in &image.tags {
                let Some((_, tag_id)) = tag_ids.iter().find(|(name, _)| name == tag_name) else { continue };
                links_added += link.execute(params![image_id, tag_id]).map_err(|e| e.to_string())?;
            }
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    invalidate_tags(db);
    Ok((unique_tags.len(), links_added, images_matched, images_missing))
}

pub fn import_tag_backup(state: &AppState, backup: &TagBackup) -> Result<(usize, usize, usize, usize), String> {
    with_db(state, |db| import_tag_backup_db(db, backup))
}

// ---------------------------------------------------------------------------
// ファイル監視の反映
// ---------------------------------------------------------------------------

pub fn delete_images_by_paths(state: &AppState, paths: &[String]) -> Result<usize, String> {
    with_db(state, |db| delete_images_by_paths_db(db, paths))
}

fn delete_images_by_paths_db(db: &mut DbState, paths: &[String]) -> Result<usize, String> {
    let tx = db.conn.transaction().map_err(|e| e.to_string())?;
    let mut removed = 0usize;
    {
        let mut get = tx.prepare("SELECT id FROM images WHERE filepath = ?").map_err(|e| e.to_string())?;
        let mut del_tags = tx.prepare("DELETE FROM image_tags WHERE image_id = ?").map_err(|e| e.to_string())?;
        let mut del_prompts = tx.prepare("DELETE FROM image_prompts WHERE image_id = ?").map_err(|e| e.to_string())?;
        let mut del_image = tx.prepare("DELETE FROM images WHERE id = ?").map_err(|e| e.to_string())?;
        for path in paths {
            let id: Option<i64> = get
                .query_row(params![path], |r| r.get(0))
                .optional()
                .map_err(|e| e.to_string())?;
            if let Some(id) = id {
                del_tags.execute(params![id]).map_err(|e| e.to_string())?;
                del_prompts.execute(params![id]).map_err(|e| e.to_string())?;
                del_image.execute(params![id]).map_err(|e| e.to_string())?;
                removed += 1;
            }
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    if removed > 0 {
        invalidate_tags(db);
    }
    Ok(removed)
}

/** 削除されたディレクトリの下に登録されている画像パスを返す */
pub fn get_image_paths_under_dirs(state: &AppState, dirs: &[String]) -> Vec<String> {
    with_db(state, |db| get_image_paths_under_dirs_db(db, dirs)).unwrap_or_default()
}

fn get_image_paths_under_dirs_db(db: &mut DbState, dirs: &[String]) -> Result<Vec<String>, String> {
    if dirs.is_empty() {
        return Ok(Vec::new());
    }
    let mut stmt = db.conn.prepare("SELECT filepath FROM images").map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    let found = rows
        .into_iter()
        .filter(|filepath| {
            dirs.iter().any(|dir| {
                let prefix = format!("{dir}{}", std::path::MAIN_SEPARATOR);
                let prefix_alt = format!("{dir}/");
                filepath.starts_with(&prefix) || filepath.starts_with(&prefix_alt)
            })
        })
        .collect();
    Ok(found)
}

/** 監視で見つかったファイルを登録・更新する。返り値は (新規数, 更新数, 変更があったパス) */
pub fn apply_watched_adds(
    state: &AppState,
    files: &[(String, String)],
) -> Result<(usize, usize, Vec<String>), String> {
    with_db(state, |db| apply_watched_adds_db(db, files))
}

fn apply_watched_adds_db(
    db: &mut DbState,
    files: &[(String, String)],
) -> Result<(usize, usize, Vec<String>), String> {
    let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let tx = db.conn.transaction().map_err(|e| e.to_string())?;
    let mut inserted = 0usize;
    let mut updated = 0usize;
    let mut changed_paths = Vec::new();
    {
        let mut insert = tx
            .prepare("INSERT OR IGNORE INTO images (filepath, scanned_at, file_modified_at, processed) VALUES (?, ?, ?, 0)")
            .map_err(|e| e.to_string())?;
        let mut update = tx
            .prepare("UPDATE images SET file_modified_at = ?, processed = 0 WHERE filepath = ? AND file_modified_at IS NOT ?")
            .map_err(|e| e.to_string())?;
        for (filepath, mtime) in files {
            let changes = insert
                .execute(params![filepath, now, mtime])
                .map_err(|e| e.to_string())?;
            if changes > 0 {
                inserted += 1;
                changed_paths.push(filepath.clone());
                continue;
            }
            let changes = update
                .execute(params![mtime, filepath, mtime])
                .map_err(|e| e.to_string())?;
            if changes > 0 {
                updated += 1;
                changed_paths.push(filepath.clone());
            }
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    if inserted > 0 {
        invalidate_tags(db);
    }
    Ok((inserted, updated, changed_paths))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_db() -> DbState {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        init_schema(&conn).unwrap();
        DbState {
            conn,
            lib_path: "test-lib".to_string(),
            random_key: None,
            tags_cache: None,
        }
    }

    fn add_image(db: &mut DbState, filepath: &str, processed: i64, mtime: Option<&str>) -> i64 {
        db.conn
            .execute(
                "INSERT INTO images (filepath, scanned_at, file_modified_at, processed) VALUES (?, '2026-01-01T00:00:00.000Z', ?, ?)",
                params![filepath, mtime, processed],
            )
            .unwrap();
        db.conn.last_insert_rowid()
    }

    fn save_row(image_id: i64, prompt: &str, negative: &str, model: &str, seed: &str, raw: &str) -> PromptSaveRow {
        PromptSaveRow {
            image_id,
            prompt: prompt.to_string(),
            negative: negative.to_string(),
            model: model.to_string(),
            seed: seed.to_string(),
            raw: raw.to_string(),
            indexed_at: Some("2026-01-01T00:00:00.000Z".to_string()),
        }
    }

    fn search_files(db: &mut DbState, query: &str, filter: &TagFilter, limit: i64, offset: i64) -> (Vec<String>, i64) {
        let matched = build_fts_query(query).expect("query should produce FTS expression");
        let normalized = normalize_tag_filter(filter);
        let page = search_images_by_prompt_db(db, &matched, &normalized, limit, offset, "name", "asc", None).unwrap();
        (page.images.into_iter().map(|i| i.filepath).collect(), page.total)
    }

    #[test]
    fn fts_query_matches_existing_rules() {
        assert_eq!(build_fts_query("silver hair"), Some("\"silver\" AND \"hair\"".to_string()));
        assert_eq!(build_fts_query("silver, garden"), Some("\"silver\" AND \"garden\"".to_string()));
        assert_eq!(build_fts_query("  silver ,,  garden "), Some("\"silver\" AND \"garden\"".to_string()));
        assert_eq!(build_fts_query("a\"b"), Some("\"a\"\"b\"".to_string()));
        assert_eq!(build_fts_query(""), None);
        assert_eq!(build_fts_query("   ,  "), None);
        assert_eq!(build_fts_query("!!!"), None);
    }

    #[test]
    fn index_search_and_get_for_image() {
        let mut db = test_db();
        let p1 = add_image(&mut db, "p01.png", 1, Some("t1"));
        let p2 = add_image(&mut db, "p02.png", 1, Some("t2"));
        let p3 = add_image(&mut db, "p03.png", 1, Some("t3"));
        let p4 = add_image(&mut db, "p04.png", 1, Some("t4"));

        assert_eq!(count_unindexed_prompts_db(&mut db).unwrap(), 4);
        let files = get_unindexed_prompt_files_db(&mut db, 2, 0).unwrap();
        assert_eq!(files, vec![(p1, "p01.png".to_string()), (p2, "p02.png".to_string())]);
        let files2 = get_unindexed_prompt_files_db(&mut db, 10, p2).unwrap();
        assert_eq!(files2.len(), 2);

        save_image_prompts_db(
            &mut db,
            &[
                save_row(p1, "masterpiece, 1girl, cherry blossoms", "lowres", "AnythingV5", "111", "raw a"),
                save_row(p2, "1girl, silver hair, garden", "bad hands", "AnythingV5", "222", "raw b"),
                save_row(p3, "night city neon, rainy", "", "dreamshaper", "333", "raw c"),
                save_row(p4, "1girl, silver hair, night city", "", "NovelAI", "444", "raw d"),
            ],
        )
        .unwrap();
        assert_eq!(count_unindexed_prompts_db(&mut db).unwrap(), 0);

        // FTS: AND 検索と一致なし
        let (files, total) = search_files(&mut db, "cherry", &TagFilter::default(), 10, 0);
        assert_eq!((files, total), (vec!["p01.png".to_string()], 1));
        let (files, total) = search_files(&mut db, "1girl", &TagFilter::default(), 10, 0);
        assert_eq!(files, vec!["p01.png".to_string(), "p02.png".to_string(), "p04.png".to_string()]);
        assert_eq!(total, 3);
        let (files, _) = search_files(&mut db, "silver hair", &TagFilter::default(), 10, 0);
        assert_eq!(files, vec!["p02.png".to_string(), "p04.png".to_string()]);
        let (files, _) = search_files(&mut db, "silver, garden", &TagFilter::default(), 10, 0);
        assert_eq!(files, vec!["p02.png".to_string()]);
        let (files, total) = search_files(&mut db, "silver gold", &TagFilter::default(), 10, 0);
        assert!(files.is_empty());
        assert_eq!(total, 0);
        // negative / model / raw も対象
        let (files, _) = search_files(&mut db, "bad hands", &TagFilter::default(), 10, 0);
        assert_eq!(files, vec!["p02.png".to_string()]);
        let (files, _) = search_files(&mut db, "dreamshaper", &TagFilter::default(), 10, 0);
        assert_eq!(files, vec!["p03.png".to_string()]);
        let (files, _) = search_files(&mut db, "raw d", &TagFilter::default(), 10, 0);
        assert_eq!(files, vec!["p04.png".to_string()]);
        // 記号だけは空の結果
        let page = search_images_by_prompt_db(
            &mut db,
            &build_fts_query("silver").unwrap(),
            &normalize_tag_filter(&TagFilter::default()),
            10,
            0,
            "name",
            "asc",
            None,
        )
        .unwrap();
        assert_eq!(page.total, 2);
        assert!(build_fts_query("!!!").is_none());

        // ページング
        let (files, total) = search_files(&mut db, "1girl", &TagFilter::default(), 1, 0);
        assert_eq!((files, total), (vec!["p01.png".to_string()], 3));
        let (files, total) = search_files(&mut db, "1girl", &TagFilter::default(), 1, 1);
        assert_eq!((files, total), (vec!["p02.png".to_string()], 3));
        let (files, total) = search_files(&mut db, "1girl", &TagFilter::default(), 1, 2);
        assert_eq!((files, total), (vec!["p04.png".to_string()], 3));
        let (files, total) = search_files(&mut db, "1girl", &TagFilter::default(), 1, 5);
        assert!(files.is_empty());
        assert_eq!(total, 0);

        // タグ条件 (all) との併用
        db.conn.execute("INSERT INTO tags (name) VALUES ('onlyp04')", []).unwrap();
        let tag_id = db.conn.last_insert_rowid();
        db.conn
            .execute("INSERT INTO image_tags (image_id, tag_id, score) VALUES (?, ?, 0.9)", params![p4, tag_id])
            .unwrap();
        let filter = TagFilter { all: vec!["onlyp04".to_string()], any: vec![], none: vec![] };
        let (files, total) = search_files(&mut db, "1girl", &filter, 10, 0);
        assert_eq!((files, total), (vec!["p04.png".to_string()], 1));

        // getForImage は Electron の DB 行と同じ snake_case
        let prompt = get_prompt_for_image_db(&mut db, p1).unwrap().unwrap();
        assert_eq!(prompt["image_id"], 1);
        assert_eq!(prompt["prompt"], "masterpiece, 1girl, cherry blossoms");
        assert_eq!(prompt["negative"], "lowres");
        assert_eq!(prompt["model"], "AnythingV5");
        assert_eq!(prompt["seed"], "111");
        assert_eq!(prompt["indexed_at"], "2026-01-01T00:00:00.000Z");
        assert!(get_prompt_for_image_db(&mut db, 9999).unwrap().is_none());
    }

    #[test]
    fn tag_backup_export_import_round_trip() {
        let mut db = test_db();
        let a = add_image(&mut db, "lib\\a.png", 1, Some("t1"));
        let b = add_image(&mut db, "lib\\b.png", 1, Some("t2"));
        db.conn.execute("INSERT INTO tags (name, is_favorite, is_hidden) VALUES ('fav', 1, 0)", []).unwrap();
        db.conn.execute("INSERT INTO tags (name, is_favorite, is_hidden) VALUES ('hid', 0, 1)", []).unwrap();
        let fav_id: i64 = db.conn.query_row("SELECT id FROM tags WHERE name = 'fav'", [], |r| r.get(0)).unwrap();
        let hid_id: i64 = db.conn.query_row("SELECT id FROM tags WHERE name = 'hid'", [], |r| r.get(0)).unwrap();
        db.conn
            .execute("INSERT INTO image_tags (image_id, tag_id, score) VALUES (?, ?, 1.0), (?, ?, 1.0)", params![a, fav_id, b, hid_id])
            .unwrap();

        let (tags, images) = export_tag_backup_db(&mut db).unwrap();
        assert_eq!(tags.len(), 2);
        assert_eq!(tags[0], TagBackupTag { name: "fav".into(), favorite: true, hidden: false });
        assert_eq!(tags[1], TagBackupTag { name: "hid".into(), favorite: false, hidden: true });
        assert_eq!(images.len(), 2);
        assert_eq!(images[0].filepath, "lib\\a.png");
        assert_eq!(images[0].tags, vec!["fav".to_string()]);

        let json = serde_json::json!({
            "version": 1,
            "exportedAt": "2026-01-01T00:00:00.000Z",
            "libraryPath": "lib",
            "tags": [
                { "name": "fav", "favorite": true, "hidden": false },
                { "name": "hid", "favorite": false, "hidden": true },
                { "name": "newtag", "favorite": false, "hidden": false }
            ],
            "images": [
                { "filepath": "lib\\a.png", "tags": ["fav", "newtag", "unknown"] },
                { "filepath": "lib\\missing.png", "tags": ["fav"] }
            ]
        });
        let backup = parse_tag_backup(&json).unwrap();
        // 既存のタグは消してから戻す
        db.conn.execute("DELETE FROM image_tags", []).unwrap();
        db.conn.execute("DELETE FROM tags", []).unwrap();
        let result = import_tag_backup_db(&mut db, &backup).unwrap();
        assert_eq!(result, (3, 2, 1, 1));
        // 2 回目は新しい関連が増えない
        assert_eq!(import_tag_backup_db(&mut db, &backup).unwrap(), (3, 0, 1, 1));
        let fav: (i64, i64) = db
            .conn
            .query_row("SELECT is_favorite, is_hidden FROM tags WHERE name = 'fav'", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!(fav, (1, 0));
        // 形が違う JSON は無効
        assert!(parse_tag_backup(&serde_json::json!({ "version": 2 })).is_none());
        assert!(parse_tag_backup(&serde_json::json!({
            "version": 1, "exportedAt": "x", "libraryPath": "l",
            "tags": [{ "name": "  " }], "images": []
        }))
        .is_none());
    }

    #[test]
    fn next_unprocessed_excluding_skips_claimed_ids() {
        let mut db = test_db();
        let a = add_image(&mut db, "a.png", 0, None);
        let b = add_image(&mut db, "b.png", 0, None);
        let c = add_image(&mut db, "c.png", 1, None);
        let mut claimed = std::collections::HashSet::new();
        assert_eq!(next_unprocessed_excluding_db(&mut db, &claimed).unwrap(), Some((a, "a.png".to_string())));
        claimed.insert(a);
        assert_eq!(next_unprocessed_excluding_db(&mut db, &claimed).unwrap(), Some((b, "b.png".to_string())));
        claimed.insert(b);
        // processed=1 の c は出ない
        assert_eq!(next_unprocessed_excluding_db(&mut db, &claimed).unwrap(), None);
        assert!(c > b);
    }

    #[test]
    fn failed_image_stays_unprocessed_for_retry_after_claim_is_released() {
        let mut db = test_db();
        let a = add_image(&mut db, "a.png", 0, None);
        let b = add_image(&mut db, "b.png", 0, None);
        // 1 本目のワーカーが a を確保し、推論に失敗した (processed は 0 のまま)
        let mut claimed = std::collections::HashSet::new();
        assert_eq!(next_unprocessed_excluding_db(&mut db, &claimed).unwrap(), Some((a, "a.png".to_string())));
        claimed.insert(a);
        // 2 本目は b を拾う
        assert_eq!(next_unprocessed_excluding_db(&mut db, &claimed).unwrap(), Some((b, "b.png".to_string())));
        // キュー終了で claims を捨てると、次の開始で a が先頭に戻る
        claimed.clear();
        assert_eq!(next_unprocessed_excluding_db(&mut db, &claimed).unwrap(), Some((a, "a.png".to_string())));
    }

    #[test]
    fn failed_prompt_row_is_retried_and_updated() {
        let mut db = test_db();
        let p1 = add_image(&mut db, "p01.png", 1, None);
        let mut row = save_row(p1, "", "", "", "", "");
        row.indexed_at = None;
        save_image_prompts_db(&mut db, &[row]).unwrap();
        assert_eq!(count_unindexed_prompts_db(&mut db).unwrap(), 1);
        assert_eq!(get_unindexed_prompt_files_db(&mut db, 10, 0).unwrap().len(), 1);
        let (files, _) = search_files(&mut db, "anything", &TagFilter::default(), 10, 0);
        assert!(files.is_empty());

        save_image_prompts_db(&mut db, &[save_row(p1, "updated prompt", "neg", "m1", "1", "r")]).unwrap();
        assert_eq!(count_unindexed_prompts_db(&mut db).unwrap(), 0);
        let (files, _) = search_files(&mut db, "updated", &TagFilter::default(), 10, 0);
        assert_eq!(files, vec!["p01.png".to_string()]);
        let (files, _) = search_files(&mut db, "anything", &TagFilter::default(), 10, 0);
        assert!(files.is_empty());
    }

    #[test]
    fn watched_adds_update_and_delete_keep_db_consistent() {
        let mut db = test_db();
        let a = add_image(&mut db, "lib\\a.png", 1, Some("t1"));
        let b = add_image(&mut db, "lib\\b.png", 1, Some("t0"));
        let c = add_image(&mut db, "lib\\sub\\c.png", 1, Some("t9"));
        save_image_prompts_db(
            &mut db,
            &[
                save_row(a, "cherry blossom", "", "m", "1", "r"),
                save_row(b, "red dress", "", "m", "2", "r"),
                save_row(c, "sub folder image", "", "m", "3", "r"),
            ],
        )
        .unwrap();
        db.conn.execute("INSERT INTO tags (name) VALUES ('tag1')", []).unwrap();
        let tag_id = db.conn.last_insert_rowid();
        db.conn
            .execute("INSERT INTO image_tags (image_id, tag_id, score) VALUES (?, ?, 0.5)", params![c, tag_id])
            .unwrap();

        let files = vec![
            ("lib\\a.png".to_string(), "t1".to_string()), // 変化なし
            ("lib\\b.png".to_string(), "t2".to_string()), // mtime 更新
            ("lib\\new.png".to_string(), "t3".to_string()), // 新規
        ];
        let (inserted, updated, changed) = apply_watched_adds_db(&mut db, &files).unwrap();
        assert_eq!((inserted, updated), (1, 1));
        assert_eq!(changed, vec!["lib\\b.png".to_string(), "lib\\new.png".to_string()]);
        let processed_a: i64 = db.conn.query_row("SELECT processed FROM images WHERE filepath = 'lib\\a.png'", [], |r| r.get(0)).unwrap();
        let processed_b: i64 = db.conn.query_row("SELECT processed FROM images WHERE filepath = 'lib\\b.png'", [], |r| r.get(0)).unwrap();
        let (mtime_b, processed_new): (String, i64) = db
            .conn
            .query_row("SELECT file_modified_at, processed FROM images WHERE filepath = 'lib\\new.png'", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!(processed_a, 1);
        assert_eq!(processed_b, 0);
        assert_eq!((mtime_b.as_str(), processed_new), ("t3", 0));

        // 同じ内容をもう一度処理しても何も変わらない
        let (inserted, updated, changed) = apply_watched_adds_db(&mut db, &files).unwrap();
        assert_eq!((inserted, updated, changed.len()), (0, 0, 0));

        // 削除: images / image_tags / image_prompts / FTS が残らない
        let removed = delete_images_by_paths_db(&mut db, &["lib\\sub\\c.png".to_string(), "lib\\none.png".to_string()]).unwrap();
        assert_eq!(removed, 1);
        let (image_count, tag_count, prompt_count): (i64, i64, i64) = db
            .conn
            .query_row(
                "SELECT (SELECT COUNT(*) FROM images WHERE id = ?),
                        (SELECT COUNT(*) FROM image_tags WHERE image_id = ?),
                        (SELECT COUNT(*) FROM image_prompts WHERE image_id = ?)",
                params![c, c, c],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!((image_count, tag_count, prompt_count), (0, 0, 0));
        let (files, _) = search_files(&mut db, "sub folder", &TagFilter::default(), 10, 0);
        assert!(files.is_empty());
        assert_eq!(delete_images_by_paths_db(&mut db, &["lib\\none.png".to_string()]).unwrap(), 0);

        // ディレクトリ削除時の配下検索 (前方一致の誤爆なし)
        add_image(&mut db, "lib\\dir\\x.png", 1, None);
        add_image(&mut db, "lib\\dir2\\y.png", 1, None);
        let under = get_image_paths_under_dirs_db(&mut db, &["lib\\dir".to_string()]).unwrap();
        assert_eq!(under, vec!["lib\\dir\\x.png".to_string()]);
        assert!(get_image_paths_under_dirs_db(&mut db, &[]).unwrap().is_empty());
    }
}
