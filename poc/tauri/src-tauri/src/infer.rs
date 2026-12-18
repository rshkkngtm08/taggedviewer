//! WD14 Tagger の ONNX Runtime 推論 (ort crate)。DirectML を試し、失敗したら CPU に落とす。

use std::path::{Path, PathBuf};
use std::time::Instant;

use ort::session::Session;
use ort::value::Tensor;

use crate::state::AppState;

pub const TAG_THRESHOLD: f32 = 0.35;
const INPUT_SIZE: u32 = 448;

/** 計測用: 自分のプロセスのメモリ (ワーキングセット / ピーク / プライベート) を stderr に出す */
pub fn log_mem(label: &str) {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
        use windows::Win32::System::Threading::GetCurrentProcess;
        let mut counters = PROCESS_MEMORY_COUNTERS::default();
        counters.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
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
    pub provider: &'static str,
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

pub fn resolve_model_paths(state: &AppState) -> Option<ModelPaths> {
    const FP32_NAMES: [&str; 2] = ["wd-v1-4-convnext-tagger-v2.onnx", "model.onnx"];
    const FP16_NAMES: [&str; 4] = [
        "wd-v1-4-convnext-tagger-v2.fp16.onnx",
        "wd-v1-4-convnext-tagger-v2-fp16.onnx",
        "model.fp16.onnx",
        "model-fp16.onnx",
    ];
    for dir in candidate_dirs(state) {
        let find = |names: &[&str]| names.iter().map(|name| dir.join(name)).find(|p| p.is_file());
        let fp32 = find(&FP32_NAMES);
        let fp16 = find(&FP16_NAMES);
        let tags = ["selected_tags.csv", "tags.csv"]
            .iter()
            .map(|name| dir.join(name))
            .find(|p| p.is_file());
        if (fp32.is_some() || fp16.is_some()) && tags.is_some() {
            return Some(ModelPaths {
                fp32,
                fp16,
                tags: tags.unwrap(),
            });
        }
    }
    None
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
    let directml_model = paths.fp16.as_ref().or(paths.fp32.as_ref());
    let directml = match (force_cpu, directml_model) {
        (false, Some(model)) => {
            let label = if paths.fp16.is_some() { "fp16" } else { "fp32" };
            (|| -> Result<Session, String> {
                let mut builder = Session::builder(env).map_err(|e| format!("session builder: {e}"))?;
                for (key, value) in &entries {
                    builder = builder
                        .with_config_entry(key, value)
                        .map_err(|e| format!("ORT config {key}: {e}"))?;
                }
                if std::env::var("TAGGEDVIEWER_POC_DEVICE_INIT").map(|v| v == "1").unwrap_or(false) {
                    builder = builder
                        .with_device_allocated_initializers()
                        .map_err(|e| format!("device allocated initializers: {e}"))?;
                }
                let mut builder = builder
                    .with_execution_providers([ort::ep::DirectML::default().build()])
                    .map_err(|e| format!("directml provider: {e}"))?;
                let session = builder
                    .commit_from_file(model)
                    .map_err(|e| format!("load model: {e}"))?;
                Ok(session)
            })()
            .map(|session| (session, label))
        }
        (true, _) => Err("TAGGEDVIEWER_POC_PROVIDER=cpu".to_string()),
        (false, None) => Err("no model file".to_string()),
    };
    match directml {
        Ok((session, label)) => Ok((session, "directml", label)),
        Err(err) => {
            crate::dlog!("[Infer] DirectML session failed ({err}); retrying with CPU");
            let model = paths.fp32.as_ref().or(paths.fp16.as_ref()).ok_or("no model file".to_string())?;
            let label = if paths.fp32.is_some() { "fp32" } else { "fp16" };
            let mut builder = Session::builder(env).map_err(|e| format!("create session builder: {e}"))?;
            for (key, value) in &entries {
                builder = builder
                    .with_config_entry(key, value)
                    .map_err(|e| format!("ORT config {key}: {e}"))?;
            }
            let session = builder
                .commit_from_file(model)
                .map_err(|e| format!("load model: {e}"))?;
            Ok((session, "cpu", label))
        }
    }
}

fn ensure_model(state: &AppState) -> Result<(), String> {
    if state.model.lock().unwrap().is_some() {
        return Ok(());
    }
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
        provider: "wd14",
    })
}
