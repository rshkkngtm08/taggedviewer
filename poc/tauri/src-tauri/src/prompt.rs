//! PNG のテキストチャンクから生成プロンプトを取り出し、DB に索引化する。
//! 既存の `src/main/prompt-metadata.ts` / `prompt-index.ts` / `prompt-index-runner.ts` と同じ規則。

use std::fs::File;
use std::io::Read;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::db::{self, PromptSaveRow};
use crate::state::AppState;

const PNG_SIGNATURE: [u8; 8] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const READ_BYTES: usize = 512 * 1024;
const MAX_RAW: usize = 20_000;
const MAX_PROMPT: usize = 4_000;
const MAX_MODEL: usize = 200;
const MAX_SEED: usize = 100;
const PROGRESS_INTERVAL: Duration = Duration::from_millis(200);
const BATCH_SIZE: usize = 200;
const PROMPT_DELAY: Duration = Duration::from_secs(6);

#[derive(Default, Clone, Debug)]
pub struct PromptFields {
    pub prompt: String,
    pub negative: String,
    pub model: String,
    pub seed: String,
    pub raw: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct PromptIndexResult {
    pub indexed: usize,
    pub failed: usize,
    pub stopped: bool,
}

/** JS の Object と同じく、既にあるキーは位置を保って上書きし、新しいキーは末尾に足す */
fn set_text(text: &mut Vec<(String, String)>, key: String, value: String) {
    if let Some(entry) = text.iter_mut().find(|(k, _)| *k == key) {
        entry.1 = value;
    } else {
        text.push((key, value));
    }
}

fn find_zero(data: &[u8], from: usize) -> Option<usize> {
    data.get(from..)?.iter().position(|b| *b == 0).map(|i| from + i)
}

fn parse_itxt(data: &[u8]) -> Option<(String, String)> {
    let key_end = find_zero(data, 0)?;
    let key = String::from_utf8_lossy(&data[..key_end]).to_string();
    let mut cursor = key_end + 1;
    if cursor + 2 > data.len() {
        return None;
    }
    let compressed = data[cursor] == 1;
    cursor += 2; // compression flag + method
    let lang_end = find_zero(data, cursor)?;
    cursor = lang_end + 1;
    let translated_end = find_zero(data, cursor)?;
    cursor = translated_end + 1;
    if compressed {
        return None;
    }
    Some((key, String::from_utf8_lossy(&data[cursor..]).to_string()))
}

/** PNG の tEXt / iTXt を読む。PNG でなければ空 */
pub fn parse_png_text_chunks(buf: &[u8]) -> Vec<(String, String)> {
    let mut text: Vec<(String, String)> = Vec::new();
    if buf.len() < 8 || buf[..8] != PNG_SIGNATURE {
        return text;
    }
    let mut pos = 8usize;
    while pos + 12 <= buf.len() {
        let length = u32::from_be_bytes([buf[pos], buf[pos + 1], buf[pos + 2], buf[pos + 3]]) as usize;
        let kind = &buf[pos + 4..pos + 8];
        let data_start = pos + 8;
        let Some(data_end) = data_start.checked_add(length) else { break };
        if data_end + 4 > buf.len() {
            break;
        }
        let data = &buf[data_start..data_end];
        match kind {
            b"tEXt" => {
                if let Some(key_end) = find_zero(data, 0) {
                    let key = String::from_utf8_lossy(&data[..key_end]).to_string();
                    let value = String::from_utf8_lossy(&data[key_end + 1..]).to_string();
                    set_text(&mut text, key, value);
                }
            }
            b"iTXt" => {
                if let Some((key, value)) = parse_itxt(data) {
                    set_text(&mut text, key, value);
                }
            }
            b"IEND" => break,
            b"IDAT" => {
                if text.is_empty() {
                    break;
                }
            }
            _ => {}
        }
        pos = data_end + 4;
    }
    text
}

/** 画像の先頭 512 KB だけを読んでテキストチャンクを返す */
pub fn read_prompt_text(filepath: &str) -> Result<Vec<(String, String)>, String> {
    let file = File::open(filepath).map_err(|e| format!("open: {e}"))?;
    let mut buf = vec![0u8; READ_BYTES];
    let mut handle = file.take(READ_BYTES as u64);
    let mut read_total = 0usize;
    loop {
        match handle.read(&mut buf[read_total..]) {
            Ok(0) => break,
            Ok(n) => {
                read_total += n;
                if read_total >= READ_BYTES {
                    break;
                }
            }
            Err(err) => return Err(format!("read: {err}")),
        }
    }
    Ok(parse_png_text_chunks(&buf[..read_total]))
}

fn find_text<'a>(text: &'a [(String, String)], key: &str) -> Option<&'a str> {
    text.iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(key))
        .map(|(_, v)| v.as_str())
}

fn parse_settings(settings: &str) -> std::collections::HashMap<String, String> {
    let mut pairs = std::collections::HashMap::new();
    for part in settings.split(',') {
        if let Some(index) = part.find(':') {
            if index > 0 {
                let key = part[..index].trim();
                let value = part[index + 1..].trim();
                if !key.is_empty() {
                    pairs.insert(key.to_string(), value.to_string());
                }
            }
        }
    }
    pairs
}

fn apply_a1111(fields: &mut PromptFields, parameters: &str) {
    const NEGATIVE_MARKER: &str = "\nNegative prompt:";
    const STEPS_MARKER: &str = "\nSteps:";
    let negative_index = parameters.find(NEGATIVE_MARKER);
    let steps_index = parameters.find(STEPS_MARKER);

    let mut prompt_part = parameters;
    let mut settings = "";
    match negative_index {
        Some(neg) => {
            prompt_part = &parameters[..neg];
            let rest = &parameters[neg + NEGATIVE_MARKER.len()..];
            if let Some(steps) = steps_index.filter(|s| *s > neg) {
                fields.negative = rest[..steps - neg - NEGATIVE_MARKER.len()].trim().to_string();
                settings = &parameters[steps + 1..];
            } else {
                fields.negative = rest.trim().to_string();
            }
        }
        None => {
            if let Some(steps) = steps_index {
                prompt_part = &parameters[..steps];
                settings = &parameters[steps + 1..];
            }
        }
    }
    fields.prompt = prompt_part.trim().to_string();
    let pairs = parse_settings(settings);
    fields.model = pairs.get("Model").cloned().unwrap_or_default();
    fields.seed = pairs.get("Seed").cloned().unwrap_or_default();
}

fn value_to_seed(value: &serde_json::Value) -> Option<String> {
    match value {
        serde_json::Value::Number(n) => Some(n.to_string()),
        serde_json::Value::String(s) => Some(s.clone()),
        serde_json::Value::Bool(b) => Some(b.to_string()),
        _ => None, // null / object は JS の typeof === 'object' と同じく対象外
    }
}

fn apply_comfy_ui(fields: &mut PromptFields, json: &str) {
    let Ok(serde_json::Value::Object(graph)) = serde_json::from_str::<serde_json::Value>(json) else {
        return;
    };
    let mut texts: Vec<String> = Vec::new();
    let mut model = String::new();
    let mut seed = String::new();
    for node in graph.values() {
        let Some(inputs) = node.as_object().and_then(|n| n.get("inputs")).and_then(|v| v.as_object()) else {
            continue;
        };
        if let Some(text) = inputs.get("text").and_then(|v| v.as_str()) {
            if !text.trim().is_empty() {
                texts.push(text.to_string());
            }
        }
        if model.is_empty() {
            if let Some(name) = inputs.get("ckpt_name").and_then(|v| v.as_str()) {
                model = name.to_string();
            }
        }
        if seed.is_empty() {
            if let Some(value) = inputs.get("seed").and_then(value_to_seed) {
                seed = value;
            }
        }
    }
    if let Some(first) = texts.first() {
        fields.prompt = first.clone();
    }
    if let Some(second) = texts.get(1) {
        fields.negative = second.clone();
    }
    if fields.model.is_empty() {
        fields.model = model;
    }
    if fields.seed.is_empty() {
        fields.seed = seed;
    }
}

fn apply_novel_ai(fields: &mut PromptFields, comment: &str) {
    let Ok(serde_json::Value::Object(data)) = serde_json::from_str::<serde_json::Value>(comment) else {
        return;
    };
    let get_str = |key: &str| data.get(key).and_then(|v| v.as_str()).map(|s| s.to_string());
    if let Some(prompt) = get_str("prompt") {
        fields.prompt = prompt;
    } else if let Some(caption) = get_str("caption") {
        fields.prompt = caption;
    }
    if let Some(uc) = get_str("uc") {
        fields.negative = uc;
    } else if let Some(neg) = get_str("negative_prompt") {
        fields.negative = neg;
    } else if let Some(neg) = get_str("negative") {
        fields.negative = neg;
    }
    if let Some(seed) = data.get("seed").and_then(value_to_seed) {
        fields.seed = seed;
    }
    if let Some(model) = get_str("model") {
        fields.model = model;
    }
}

fn truncate_chars(value: &str, max: usize) -> String {
    value.chars().take(max).collect()
}

pub fn extract_prompt_fields(text: &[(String, String)]) -> PromptFields {
    let mut fields = PromptFields::default();
    let entries: Vec<&(String, String)> = text.iter().filter(|(_, value)| !value.is_empty()).collect();
    if entries.is_empty() {
        return fields;
    }
    let raw = entries
        .iter()
        .map(|(key, value)| format!("{key}: {value}"))
        .collect::<Vec<_>>()
        .join("\n");
    fields.raw = truncate_chars(&raw, MAX_RAW);

    if let Some(parameters) = find_text(text, "parameters") {
        apply_a1111(&mut fields, parameters);
    }
    if fields.prompt.is_empty() {
        if let Some(comfy) = find_text(text, "prompt") {
            apply_comfy_ui(&mut fields, comfy);
        }
    }
    if fields.prompt.is_empty() {
        if let Some(comment) = find_text(text, "Comment") {
            apply_novel_ai(&mut fields, comment);
        }
    }

    fields.prompt = truncate_chars(&fields.prompt, MAX_PROMPT);
    fields.negative = truncate_chars(&fields.negative, MAX_PROMPT);
    fields.model = truncate_chars(&fields.model, MAX_MODEL);
    fields.seed = truncate_chars(&fields.seed, MAX_SEED);
    fields
}

/** 進行中の索引を止め、予約済みの遅延索引も取り消す */
pub fn cancel(state: &AppState) {
    state.prompt_epoch.fetch_add(1, Ordering::SeqCst);
}

/** 起動直後の描画と競わないよう 6 秒後に索引を始める (既存の schedulePromptIndex と同じ) */
pub fn schedule_prompt_index(handle: AppHandle) {
    let epoch = {
        let state = handle.state::<AppState>();
        state.prompt_epoch.fetch_add(1, Ordering::SeqCst) + 1
    };
    std::thread::spawn(move || {
        std::thread::sleep(PROMPT_DELAY);
        {
            let state = handle.state::<AppState>();
            if state.prompt_epoch.load(Ordering::SeqCst) != epoch || !db::is_open(&state) {
                return;
            }
        }
        let _ = run_prompt_index(handle, epoch);
    });
}

pub fn run_prompt_index(handle: AppHandle, epoch: u64) -> PromptIndexResult {
    let state_guard = handle.state::<AppState>();
    let state: &AppState = state_guard.inner();
    let stopped_result = PromptIndexResult { indexed: 0, failed: 0, stopped: true };
    if state.prompt_running.swap(true, Ordering::SeqCst) {
        return stopped_result;
    }

    let mut result = PromptIndexResult { indexed: 0, failed: 0, stopped: false };
    let run = || -> Result<PromptIndexResult, String> {
        let total = db::count_unindexed_prompts(state)?;
        let mut outcome = PromptIndexResult { indexed: 0, failed: 0, stopped: false };
        if total == 0 {
            return Ok(outcome);
        }
        let mut last_id = 0i64;
        let mut processed = 0usize;
        let mut last_progress: Option<Instant> = None;
        loop {
            if state.prompt_epoch.load(Ordering::SeqCst) != epoch {
                outcome.stopped = true;
                break;
            }
            let batch = db::get_unindexed_prompt_files(state, BATCH_SIZE as i64, last_id)?;
            let Some(last) = batch.last() else { break };
            last_id = last.0;
            let mut rows: Vec<PromptSaveRow> = Vec::new();
            for (id, filepath) in &batch {
                let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
                let is_png = std::path::Path::new(filepath)
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.eq_ignore_ascii_case("png"))
                    .unwrap_or(false);
                let fields = if is_png {
                    match read_prompt_text(filepath) {
                        Ok(text) => {
                            outcome.indexed += 1;
                            Some(extract_prompt_fields(&text))
                        }
                        Err(_) => {
                            outcome.failed += 1;
                            None
                        }
                    }
                } else {
                    // PNG 以外は読まずに空で索引化する
                    outcome.indexed += 1;
                    Some(PromptFields::default())
                };
                match fields {
                    Some(f) => rows.push(PromptSaveRow {
                        image_id: *id,
                        prompt: f.prompt,
                        negative: f.negative,
                        model: f.model,
                        seed: f.seed,
                        raw: f.raw,
                        indexed_at: Some(now),
                    }),
                    None => rows.push(PromptSaveRow {
                        image_id: *id,
                        prompt: String::new(),
                        negative: String::new(),
                        model: String::new(),
                        seed: String::new(),
                        raw: String::new(),
                        indexed_at: None,
                    }),
                }
                processed += 1;
                let should_emit = last_progress.map(|t| t.elapsed() >= PROGRESS_INTERVAL).unwrap_or(true);
                if should_emit {
                    last_progress = Some(Instant::now());
                    let _ = handle.emit("prompt:progress", serde_json::json!({ "current": processed, "total": total }));
                }
            }
            db::save_image_prompts(state, &rows)?;
            if outcome.stopped || batch.len() < BATCH_SIZE {
                break;
            }
        }
        Ok(outcome)
    };
    match run() {
        Ok(outcome) => result = outcome,
        Err(err) => {
            crate::dlog!("[PromptIndex] failed: {err}");
            result = stopped_result;
        }
    }
    state.prompt_running.store(false, Ordering::SeqCst);
    let _ = handle.emit("prompt:progress", serde_json::json!({ "current": 0, "total": 0 }));
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        out.extend_from_slice(kind);
        out.extend_from_slice(data);
        out.extend_from_slice(&[0, 0, 0, 0]);
        out
    }

    fn png_with(parts: &[Vec<u8>]) -> Vec<u8> {
        let mut out = PNG_SIGNATURE.to_vec();
        for part in parts {
            out.extend_from_slice(part);
        }
        out
    }

    fn text_chunk(key: &str, value: &str) -> Vec<u8> {
        let mut data = key.as_bytes().to_vec();
        data.push(0);
        data.extend_from_slice(value.as_bytes());
        chunk(b"tEXt", &data)
    }

    fn itxt_chunk(key: &str, value: &str) -> Vec<u8> {
        let mut data = key.as_bytes().to_vec();
        data.push(0); // keyword 終端
        data.push(0); // compression flag = 0
        data.push(0); // compression method
        data.push(0); // language tag 終端
        data.push(0); // translated keyword 終端
        data.extend_from_slice(value.as_bytes());
        chunk(b"iTXt", &data)
    }

    #[test]
    fn parses_png_text_and_itxt_chunks() {
        let png = png_with(&[
            text_chunk("parameters", "first"),
            itxt_chunk("Comment", "{\"prompt\":\"p\"}"),
            text_chunk("parameters", "second"), // 同じキーは位置を保って上書き
            chunk(b"IEND", &[]),
            text_chunk("after", "ignored"),
        ]);
        let text = parse_png_text_chunks(&png);
        assert_eq!(
            text,
            vec![
                ("parameters".to_string(), "second".to_string()),
                ("Comment".to_string(), "{\"prompt\":\"p\"}".to_string()),
            ]
        );

        // 非 PNG / 途中で切れたファイル / テキストが無い PNG (IDAT に当たったら止まる)
        assert!(parse_png_text_chunks(b"not a png").is_empty());
        let mut truncated = png_with(&[text_chunk("parameters", "cut")]);
        truncated.truncate(truncated.len() - 3);
        assert!(parse_png_text_chunks(&truncated).is_empty());
        let no_text = png_with(&[chunk(b"IDAT", &[1, 2, 3]), chunk(b"tEXt", b"parameters\0late")]);
        assert!(parse_png_text_chunks(&no_text).is_empty());
        let with_idat = png_with(&[
            text_chunk("parameters", "ok"),
            chunk(b"IDAT", &[0; 16]),
            text_chunk("steps", "20"),
        ]);
        assert_eq!(
            parse_png_text_chunks(&with_idat),
            vec![
                ("parameters".to_string(), "ok".to_string()),
                ("steps".to_string(), "20".to_string()),
            ]
        );
    }

    #[test]
    fn extracts_a1111_parameters() {
        let parameters = "masterpiece, 1girl, cherry blossoms\nNegative prompt: lowres, bad hands\nSteps: 30, Sampler: Euler a, CFG scale: 7, Seed: 12345, Size: 512x512, Model: AnythingV5";
        let fields = extract_prompt_fields(&[("parameters".to_string(), parameters.to_string())]);
        assert_eq!(fields.prompt, "masterpiece, 1girl, cherry blossoms");
        assert_eq!(fields.negative, "lowres, bad hands");
        assert_eq!(fields.model, "AnythingV5");
        assert_eq!(fields.seed, "12345");
        assert_eq!(fields.raw, format!("parameters: {parameters}"));

        // Negative prompt 無し
        let fields = extract_prompt_fields(&[(
            "parameters".to_string(),
            "1girl, smile\nSteps: 20, CFG scale: 5, Seed: 42, Model: m".to_string(),
        )]);
        assert_eq!(fields.prompt, "1girl, smile");
        assert_eq!(fields.negative, "");
        assert_eq!(fields.model, "m");
        assert_eq!(fields.seed, "42");

        // テキストチャンクが無い / 空
        let fields = extract_prompt_fields(&[]);
        assert_eq!(fields.prompt, "");
        assert_eq!(fields.raw, "");
        let fields = extract_prompt_fields(&[("parameters".to_string(), "".to_string())]);
        assert_eq!(fields.prompt, "");
        assert_eq!(fields.raw, "");
    }

    #[test]
    fn extracts_comfyui_prompt_graph() {
        let json = r#"{
          "3": {"inputs": {"ckpt_name": "dreamshaper.safetensors", "seed": 777, "text": "night city, neon, rain"}},
          "4": {"inputs": {"text": "blurry, lowres"}},
          "5": {"inputs": {"text": "", "seed": 999, "ckpt_name": "other.safetensors"}}
        }"#;
        let fields = extract_prompt_fields(&[("prompt".to_string(), json.to_string())]);
        assert_eq!(fields.prompt, "night city, neon, rain");
        assert_eq!(fields.negative, "blurry, lowres");
        assert_eq!(fields.model, "dreamshaper.safetensors");
        assert_eq!(fields.seed, "777");

        // 壊れた JSON は無視される
        let fields = extract_prompt_fields(&[("prompt".to_string(), "{oops".to_string())]);
        assert_eq!(fields.prompt, "");
    }

    #[test]
    fn extracts_novelai_comment() {
        let comment = r#"{"prompt": "1girl, silver hair", "uc": "bad anatomy", "seed": 555, "model": "NAI"}"#;
        let fields = extract_prompt_fields(&[("Comment".to_string(), comment.to_string())]);
        assert_eq!(fields.prompt, "1girl, silver hair");
        assert_eq!(fields.negative, "bad anatomy");
        assert_eq!(fields.model, "NAI");
        assert_eq!(fields.seed, "555");

        let comment = r#"{"caption": "caption text", "negative_prompt": "neg", "seed": "abc"}"#;
        let fields = extract_prompt_fields(&[("comment".to_string(), comment.to_string())]);
        assert_eq!(fields.prompt, "caption text");
        assert_eq!(fields.negative, "neg");
        assert_eq!(fields.seed, "abc");
        assert_eq!(fields.model, "");
    }

    #[test]
    fn truncates_long_fields() {
        let long = "あ".repeat(30_000);
        let fields = extract_prompt_fields(&[("parameters".to_string(), long)]);
        assert_eq!(fields.prompt.chars().count(), MAX_PROMPT);
        assert_eq!(fields.raw.chars().count(), MAX_RAW);
    }
}
