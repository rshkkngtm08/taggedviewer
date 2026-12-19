//! WD14 Tagger の ONNX Runtime 推論 (ort crate)。DirectML を試し、失敗したら CPU に落とす。

use std::path::{Path, PathBuf};
use std::time::Instant;

use ort::session::Session;
use ort::value::Tensor;

use crate::state::AppState;

pub const TAG_THRESHOLD: f32 = 0.35;
const INPUT_SIZE: u32 = 448;

/** 計測用: 自分のプロセスのメモリ (ワーキングセット / ピーク / プライベート) を stderr に出す */
#[allow(clippy::field_reassign_with_default)]
pub fn log_mem(label: &str) {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
        use windows::Win32::System::Threading::GetCurrentProcess;
        let mut counters = PROCESS_MEMORY_COUNTERS {
            cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            ..Default::default()
        };
        if GetProcessMemoryInfo(GetCurrentProcess(), &mut counters, counters.cb).is_ok() {
            let mb = |bytes: usize| bytes as f64 / (1024.0 * 1024.0);
            crate::dlog!(
                "[Mem] {label}: workingSet={:.1}MB peak={:.1}MB private={:.1}MB",
                mb(counters.WorkingSetSize),
                mb(counters.PeakWorkingSetSize),
                mb(counters.PagefileUsage)
            );
        }
    }
    #[cfg(not(windows))]
    let _ = label;
}

pub struct Model {
    pub session: Session,
    pub tags: Vec<String>,
}

pub struct InferOutput {
    pub tags: Vec<String>,
    pub decode_ms: u128,
    pub infer_ms: u128,
}

fn candidate_dirs(state: &AppState) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Ok(dir) = std::env::var("TAGGEDVIEWER_POC_MODELS") {
        dirs.push(PathBuf::from(dir));
    }
    dirs.push(state.models_dir.clone());
    if let Ok(cwd) = std::env::current_dir() {
        for rel in ["out/test-user-data/models", "../../out/test-user-data/models", "../../../out/test-user-data/models", "test_models", "../../test_models", "../../../test_models"] {
            dirs.push(cwd.join(rel));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            dirs.push(dir.join("models"));
        }
    }
    dirs
}

pub struct ModelPaths {
    pub fp32: Option<PathBuf>,
    pub fp16: Option<PathBuf>,
    pub tags: PathBuf,
}

const FP32_NAMES: [&str; 2] = ["wd-v1-4-convnext-tagger-v2.onnx", "model.onnx"];
const FP16_NAMES: [&str; 4] = [
    "wd-v1-4-convnext-tagger-v2.fp16.onnx",
    "wd-v1-4-convnext-tagger-v2-fp16.onnx",
    "model.fp16.onnx",
    "model-fp16.onnx",
];
const TAGS_NAMES: [&str; 2] = ["selected_tags.csv", "tags.csv"];

fn resolve_in_dir(dir: &Path) -> Option<ModelPaths> {
    let find = |names: &[&str]| names.iter().map(|name| dir.join(name)).find(|p| p.is_file());
    let fp32 = find(&FP32_NAMES);
    let fp16 = find(&FP16_NAMES);
    let tags = find(&TAGS_NAMES)?;
    if fp32.is_some() || fp16.is_some() {
        Some(ModelPaths { fp32, fp16, tags })
    } else {
        None
    }
}

pub fn resolve_model_paths(state: &AppState) -> Option<ModelPaths> {
    candidate_dirs(state).iter().find_map(|dir| resolve_in_dir(dir))
}

/** DirectML では fp16 を優先し、無ければ fp32。CPU では fp32 を優先し、無ければ fp16 */
fn directml_model(paths: &ModelPaths) -> Option<(&Path, &'static str)> {
    paths
        .fp16
        .as_deref()
        .map(|path| (path, "fp16"))
        .or_else(|| paths.fp32.as_deref().map(|path| (path, "fp32")))
}

fn cpu_model(paths: &ModelPaths) -> Option<(&Path, &'static str)> {
    paths
        .fp32
        .as_deref()
        .map(|path| (path, "fp32"))
        .or_else(|| paths.fp16.as_deref().map(|path| (path, "fp16")))
}

#[derive(Debug, PartialEq, Clone, Copy)]
enum Provider {
    DirectMl,
    Cpu,
}

/** 試す順にセッションの候補を返す。DirectML は fp16 優先、失敗時は CPU (fp32 優先) へ落とす。
 *  CPU 固定 (`TAGGEDVIEWER_POC_PROVIDER=cpu`) では DirectML を試さない */
fn session_candidates(paths: &ModelPaths, force_cpu: bool) -> Vec<(Provider, &Path, &'static str)> {
    let mut candidates = Vec::new();
    if !force_cpu {
        if let Some((path, label)) = directml_model(paths) {
            candidates.push((Provider::DirectMl, path, label));
        }
    }
    if let Some((path, label)) = cpu_model(paths) {
        candidates.push((Provider::Cpu, path, label));
    }
    candidates
}

fn load_tag_names(path: &Path) -> Result<Vec<String>, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("read tags csv: {e}"))?;
    let names = text
        .lines()
        .skip(1)
        .filter_map(|line| line.split(',').nth(1))
        .filter(|name| !name.is_empty())
        .map(|name| name.to_string())
        .collect::<Vec<_>>();
    Ok(names)
}

/** `TAGGEDVIEWER_POC_ORT_CONFIG=key=value,key=value` で足す ORT のセッション設定 (計測用) */
fn env_config_entries() -> Result<Vec<(String, String)>, String> {
    let Ok(raw) = std::env::var("TAGGEDVIEWER_POC_ORT_CONFIG") else {
        return Ok(Vec::new());
    };
    raw.split(',')
        .filter(|p| !p.trim().is_empty())
        .map(|pair| {
            let (key, value) = pair
                .split_once('=')
                .ok_or_else(|| format!("invalid ORT config entry: {pair}"))?;
            Ok((key.trim().to_string(), value.trim().to_string()))
        })
        .collect()
}

/** DirectML は fp16 をそのまま計算できて速い。CPU は fp16 でも fp32 に戻して計算し、
 *  結果もメモリも変わらないので fp32 を使う。fp16 が無ければ DirectML でも fp32 を使う */
fn build_session(
    env: &ort::environment::Environment,
    paths: &ModelPaths,
) -> Result<(Session, &'static str, &'static str), String> {
    let entries = env_config_entries()?;
    let force_cpu = std::env::var("TAGGEDVIEWER_POC_PROVIDER").map(|v| v == "cpu").unwrap_or(false);
    let candidates = session_candidates(paths, force_cpu);
    let mut last_err = "no model file".to_string();
    for (provider, model, label) in candidates {
        let attempt = (|| -> Result<Session, String> {
            let mut builder = Session::builder(env).map_err(|e| format!("session builder: {e}"))?;
            for (key, value) in &entries {
                builder = builder
                    .with_config_entry(key, value)
                    .map_err(|e| format!("ORT config {key}: {e}"))?;
            }
            if provider == Provider::DirectMl {
                if std::env::var("TAGGEDVIEWER_POC_DEVICE_INIT").map(|v| v == "1").unwrap_or(false) {
                    builder = builder
                        .with_device_allocated_initializers()
                        .map_err(|e| format!("device allocated initializers: {e}"))?;
                }
                builder = builder
                    .with_execution_providers([ort::ep::DirectML::default().build()])
                    .map_err(|e| format!("directml provider: {e}"))?;
            }
            builder
                .commit_from_file(model)
                .map_err(|e| format!("load model: {e}"))
        })();
        match attempt {
            Ok(session) => {
                let name = if provider == Provider::DirectMl { "directml" } else { "cpu" };
                return Ok((session, name, label));
            }
            Err(err) => {
                crate::dlog!("[Infer] {provider:?} session failed ({err})");
                last_err = err;
            }
        }
    }
    Err(last_err)
}

pub const DEFAULT_MODEL_URL: &str =
    "https://huggingface.co/SmilingWolf/wd-v1-4-convnext-tagger-v2/resolve/main/model.onnx";
/** 自分の GitHub Releases の事前リリース (models-wd14-v1) に置いた fp16 モデル。
 *  このリリースは必ず事前リリースにする (latest にすると自動更新の latest.json が取れなくなる) */
pub const DEFAULT_FP16_MODEL_URL: &str =
    "https://github.com/rshkkngtm08/taggedviewer/releases/download/models-wd14-v1/wd-v1-4-convnext-tagger-v2.fp16.onnx";
pub const DEFAULT_TAGS_URL: &str =
    "https://huggingface.co/SmilingWolf/wd-v1-4-convnext-tagger-v2/resolve/main/selected_tags.csv";
pub const MODEL_FILE_NAME: &str = "wd-v1-4-convnext-tagger-v2.onnx";
pub const FP16_MODEL_FILE_NAME: &str = "wd-v1-4-convnext-tagger-v2.fp16.onnx";
pub const TAGS_FILE_NAME: &str = "selected_tags.csv";

/** 初回にダウンロードするモデルの候補を順番に返す。既定では fp16 (GitHub Releases) を先に試し、
 *  失敗したら fp32 (Hugging Face) に落とす。`TAGGEDVIEWER_MODEL_URL` を指定したときは fp32 だけ、
 *  `TAGGEDVIEWER_FP16_MODEL_URL` を指定したときはそれを先頭にする */
fn model_download_targets(
    model_url: Option<String>,
    fp16_url: Option<String>,
) -> Vec<(String, &'static str)> {
    let fp16 = fp16_url.filter(|u| !u.trim().is_empty()).or_else(|| {
        if model_url.is_none() {
            Some(DEFAULT_FP16_MODEL_URL.to_string())
        } else {
            None
        }
    });
    let mut targets = Vec::new();
    if let Some(url) = fp16 {
        targets.push((url, FP16_MODEL_FILE_NAME));
    }
    targets.push((
        model_url.unwrap_or_else(|| DEFAULT_MODEL_URL.to_string()),
        MODEL_FILE_NAME,
    ));
    targets
}

/** モデルファイルのストリームを `.part` に書いてサイズを確かめてから rename する */
fn write_atomic_from_reader(
    reader: &mut dyn std::io::Read,
    dest: &Path,
    total: Option<u64>,
) -> Result<u64, String> {
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create models dir: {e}"))?;
    }
    let part = PathBuf::from(format!("{}.part", dest.display()));
    let result = (|| -> Result<u64, String> {
        let mut file = std::fs::File::create(&part).map_err(|e| format!("create part: {e}"))?;
        let mut buf = vec![0u8; 64 * 1024];
        let mut written = 0u64;
        let mut last_logged = 0u64;
        loop {
            let n = reader.read(&mut buf).map_err(|e| format!("read download: {e}"))?;
            if n == 0 {
                break;
            }
            std::io::Write::write_all(&mut file, &buf[..n]).map_err(|e| format!("write part: {e}"))?;
            written += n as u64;
            if written - last_logged >= 50 * 1024 * 1024 {
                last_logged = written;
                let percent = total.map(|t| format!(" ({:.0}%)", written as f64 * 100.0 / t as f64)).unwrap_or_default();
                crate::dlog!("[Download] {}: {} MB{}", dest.display(), written / (1024 * 1024), percent);
            }
        }
        if let Some(expected) = total {
            if written < expected {
                return Err(format!("incomplete download: {written}/{expected} bytes"));
            }
        }
        Ok(written)
    })();
    match result {
        Ok(written) => {
            std::fs::rename(&part, dest).map_err(|e| {
                let _ = std::fs::remove_file(&part);
                format!("rename part: {e}")
            })?;
            Ok(written)
        }
        Err(err) => {
            let _ = std::fs::remove_file(&part);
            Err(err)
        }
    }
}

fn download_to_file(url: &str, dest: &Path) -> Result<u64, String> {
    let response = ureq::get(url)
        .call()
        .map_err(|e| format!("download {url}: {e}"))?;
    if response.status() != 200 {
        return Err(format!("download {url}: HTTP {}", response.status()));
    }
    let total = response
        .header("Content-Length")
        .and_then(|v| v.parse::<u64>().ok());
    let mut reader = response.into_reader();
    let written = write_atomic_from_reader(&mut reader, dest, total)?;
    Ok(written)
}

/** モデルがまだ無ければダウンロードする。オフライン (`TAGGEDVIEWER_OFFLINE=1`) では何もしない */
pub fn ensure_model_files(state: &AppState) -> Result<bool, String> {
    if resolve_model_paths(state).is_some() {
        return Ok(false);
    }
    if std::env::var("TAGGEDVIEWER_OFFLINE").map(|v| v == "1").unwrap_or(false) {
        return Ok(false);
    }
    let tags_url = std::env::var("TAGGEDVIEWER_TAGS_URL").unwrap_or_else(|_| DEFAULT_TAGS_URL.to_string());
    let tags_dest = state.models_dir.join(TAGS_FILE_NAME);
    crate::dlog!("[Infer] model missing; downloading into {}", state.models_dir.display());
    let targets = model_download_targets(
        std::env::var("TAGGEDVIEWER_MODEL_URL").ok(),
        std::env::var("TAGGEDVIEWER_FP16_MODEL_URL").ok(),
    );
    let mut last_err = "no model URL".to_string();
    let mut downloaded = false;
    for (url, file_name) in targets {
        let dest = state.models_dir.join(file_name);
        if dest.is_file() {
            downloaded = true;
            break;
        }
        match download_to_file(&url, &dest) {
            Ok(written) => {
                crate::dlog!("[Infer] model downloaded ({file_name}): {written} bytes");
                downloaded = true;
                break;
            }
            Err(err) => {
                crate::dlog!("[Infer] model download failed ({file_name}): {err}");
                last_err = err;
            }
        }
    }
    if !downloaded {
        return Err(last_err);
    }
    if !tags_dest.is_file() {
        let written = download_to_file(&tags_url, &tags_dest)?;
        crate::dlog!("[Infer] tags downloaded: {written} bytes");
    }
    Ok(true)
}

fn ensure_model(state: &AppState) -> Result<(), String> {
    if state.model.lock().unwrap().is_some() {
        return Ok(());
    }
    // 並列キューから同時に呼ばれても、モデルのダウンロードと読み込みは 1 回だけ行う
    let _init_guard = state.model_init.lock().unwrap();
    if state.model.lock().unwrap().is_some() {
        return Ok(());
    }
    ensure_model_files(state)?;
    let paths =
        resolve_model_paths(state).ok_or_else(|| "WD14 model not found (set TAGGEDVIEWER_POC_MODELS)".to_string())?;

    let mut env_guard = state.env.lock().unwrap();
    if env_guard.is_none() {
        let env = ort::init()
            .with_name("taggedviewer-poc")
            .build()
            .map_err(|e| format!("init ort env: {e}"))?;
        *env_guard = Some(env);
    }
    let env = env_guard.as_ref().unwrap();

    log_mem("before-session");
    let started = Instant::now();
    let tags = load_tag_names(&paths.tags)?;
    let (session, provider, model_label) = build_session(env, &paths)?;
    crate::dlog!(
        "[Infer] model ready in {} ms (provider={provider}, model={model_label}, tags={})",
        started.elapsed().as_millis(),
        tags.len()
    );
    *state.model.lock().unwrap() = Some(Model { session, tags });
    log_mem("after-session");
    Ok(())
}

fn decode_rgb(path: &str) -> Result<image::RgbImage, String> {
    let reader = image::ImageReader::open(path)
        .map_err(|e| format!("open image: {e}"))?
        .with_guessed_format()
        .map_err(|e| format!("guess format: {e}"))?;
    let image = reader.decode().map_err(|e| format!("decode image: {e}"))?;
    Ok(image.to_rgb8())
}

pub fn tag_image(state: &AppState, path: &str) -> Result<InferOutput, String> {
    ensure_model(state)?;

    let decode_started = Instant::now();
    let rgb = decode_rgb(path)?;
    let resized = image::imageops::resize(
        &rgb,
        INPUT_SIZE,
        INPUT_SIZE,
        image::imageops::FilterType::Triangle,
    );
    // 既存実装と同じく 0..255 の値のまま CHW ではなく HWC [1, 448, 448, 3] で渡す
    let mut data = Vec::with_capacity((INPUT_SIZE * INPUT_SIZE * 3) as usize);
    for pixel in resized.pixels() {
        data.push(pixel[0] as f32);
        data.push(pixel[1] as f32);
        data.push(pixel[2] as f32);
    }
    let decode_ms = decode_started.elapsed().as_millis();

    let mut model_guard = state.model.lock().unwrap();
    let model = model_guard.as_mut().ok_or_else(|| "model not loaded".to_string())?;

    let infer_started = Instant::now();
    let input = Tensor::from_array(([1usize, INPUT_SIZE as usize, INPUT_SIZE as usize, 3], data.into_boxed_slice()))
        .map_err(|e| format!("create input tensor: {e}"))?;
    let outputs = model
        .session
        .run(ort::inputs![input])
        .map_err(|e| format!("inference failed: {e}"))?;
    let (_, scores) = outputs[0]
        .try_extract_tensor::<f32>()
        .map_err(|e| format!("extract output: {e}"))?;
    let mut tags = Vec::new();
    for (index, score) in scores.iter().enumerate() {
        if *score > TAG_THRESHOLD {
            if let Some(name) = model.tags.get(index) {
                tags.push(name.clone());
            }
        }
    }
    let infer_ms = infer_started.elapsed().as_millis();
    log_mem("after-infer");
    Ok(InferOutput {
        tags,
        decode_ms,
        infer_ms,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn model_download_targets_prefer_fp16_and_fall_back_to_fp32() {
        let defaults = model_download_targets(None, None);
        assert_eq!(
            defaults,
            vec![
                (DEFAULT_FP16_MODEL_URL.to_string(), FP16_MODEL_FILE_NAME),
                (DEFAULT_MODEL_URL.to_string(), MODEL_FILE_NAME),
            ]
        );
        // fp32 の URL を差し替えたときは既定の fp16 を勝手に取りに行かない
        let only_fp32 = model_download_targets(Some("http://127.0.0.1/m.onnx".into()), None);
        assert_eq!(only_fp32, vec![("http://127.0.0.1/m.onnx".to_string(), MODEL_FILE_NAME)]);
        // fp16 の URL だけ差し替えると、失敗時の fp32 は既定のまま残る
        let custom_fp16 = model_download_targets(None, Some("http://127.0.0.1/m16.onnx".into()));
        assert_eq!(
            custom_fp16,
            vec![
                ("http://127.0.0.1/m16.onnx".to_string(), FP16_MODEL_FILE_NAME),
                (DEFAULT_MODEL_URL.to_string(), MODEL_FILE_NAME),
            ]
        );
        // 空文字の fp16 URL は指定なしとして扱う
        assert_eq!(model_download_targets(None, Some("  ".into())), defaults);
    }

    #[test]
    fn write_atomic_renames_complete_download() {
        let dir = std::env::temp_dir().join(format!("taggedviewer-dl-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let dest = dir.join("models").join("model.onnx");
        let mut reader = Cursor::new(b"hello model".to_vec());
        let written = write_atomic_from_reader(&mut reader, &dest, Some(11)).unwrap();
        assert_eq!(written, 11);
        assert_eq!(std::fs::read(&dest).unwrap(), b"hello model");
        assert!(!PathBuf::from(format!("{}.part", dest.display())).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_atomic_rejects_incomplete_download_and_removes_part() {
        let dir = std::env::temp_dir().join(format!("taggedviewer-dl-test-{}-bad", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let dest = dir.join("model.onnx");
        let mut reader = Cursor::new(b"short".to_vec());
        let err = write_atomic_from_reader(&mut reader, &dest, Some(100)).unwrap_err();
        assert!(err.contains("incomplete download"), "{err}");
        assert!(!dest.exists());
        assert!(!PathBuf::from(format!("{}.part", dest.display())).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn model_selection_prefers_fp16_on_directml_and_fp32_on_cpu() {
        let paths = ModelPaths {
            fp32: Some(PathBuf::from("m32.onnx")),
            fp16: Some(PathBuf::from("m16.onnx")),
            tags: PathBuf::from("tags.csv"),
        };
        assert_eq!(directml_model(&paths), Some((Path::new("m16.onnx"), "fp16")));
        assert_eq!(cpu_model(&paths), Some((Path::new("m32.onnx"), "fp32")));

        let only_fp16 = ModelPaths { fp32: None, ..paths };
        assert_eq!(directml_model(&only_fp16), Some((Path::new("m16.onnx"), "fp16")));
        assert_eq!(cpu_model(&only_fp16), Some((Path::new("m16.onnx"), "fp16")));
        let none = ModelPaths { fp32: None, fp16: None, tags: PathBuf::from("tags.csv") };
        assert_eq!(directml_model(&none), None);
        assert_eq!(cpu_model(&none), None);
    }

    #[test]
    fn session_candidates_fall_back_to_cpu_and_honor_force_cpu() {
        let both = ModelPaths {
            fp32: Some(PathBuf::from("m32.onnx")),
            fp16: Some(PathBuf::from("m16.onnx")),
            tags: PathBuf::from("tags.csv"),
        };
        let candidates = session_candidates(&both, false);
        assert_eq!(
            candidates,
            vec![
                (Provider::DirectMl, Path::new("m16.onnx"), "fp16"),
                (Provider::Cpu, Path::new("m32.onnx"), "fp32"),
            ]
        );
        // CPU 固定では DirectML を試さない
        assert_eq!(
            session_candidates(&both, true),
            vec![(Provider::Cpu, Path::new("m32.onnx"), "fp32")]
        );
        // fp16 しか無ければ CPU でも fp16 を使う
        let only_fp16 = ModelPaths { fp32: None, ..both };
        assert_eq!(
            session_candidates(&only_fp16, false),
            vec![
                (Provider::DirectMl, Path::new("m16.onnx"), "fp16"),
                (Provider::Cpu, Path::new("m16.onnx"), "fp16"),
            ]
        );
        let none = ModelPaths { fp32: None, fp16: None, tags: PathBuf::from("tags.csv") };
        assert!(session_candidates(&none, false).is_empty());
    }

    #[test]
    fn resolve_in_dir_finds_fp16_and_fp32_with_tags() {
        let root = std::env::temp_dir().join(format!("taggedviewer-models-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        // モデルだけ無い置き場は無視される
        assert!(resolve_in_dir(&root).is_none());
        std::fs::write(root.join("model.onnx"), b"m").unwrap();
        assert!(resolve_in_dir(&root).is_none());
        std::fs::write(root.join("selected_tags.csv"), b"tag_id,name\n0,a\n").unwrap();
        let found = resolve_in_dir(&root).unwrap();
        assert_eq!(found.fp32, Some(root.join("model.onnx")));
        assert_eq!(found.fp16, None);
        // fp16 があれば両方返し、使用側が選ぶ
        std::fs::write(root.join("model.fp16.onnx"), b"m").unwrap();
        let found = resolve_in_dir(&root).unwrap();
        assert_eq!(found.fp16, Some(root.join("model.fp16.onnx")));
        assert!(found.fp32.is_some());
        let _ = std::fs::remove_dir_all(&root);
    }
}
