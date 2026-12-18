//! 選択画像のコピー / 移動 (Electron 版 `src/main/file-ops.ts` と同じ規則)。
//! 移動先に同名ファイルがあれば連番を付けて上書きしない。中止フラグを見て途中で止まる。

use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;

use serde::Serialize;

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileOpOutcome {
    pub copied: usize,
    pub moved: usize,
    pub failed: usize,
    pub canceled: bool,
    pub moved_from: Vec<String>,
    pub errors: Vec<String>,
}

/** 上書きしない移動先パスを作る (`a.png` → `a (1).png`) */
pub fn unique_target_path(target_dir: &Path, source: &Path) -> PathBuf {
    let name = source.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let direct = target_dir.join(&name);
    if !direct.exists() {
        return direct;
    }
    let path = Path::new(&name);
    let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let ext = path
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    let mut index = 1;
    loop {
        let candidate = target_dir.join(format!("{stem} ({index}){ext}"));
        if !candidate.exists() {
            return candidate;
        }
        index += 1;
    }
}

/** 上書きせずにコピーする。存在確認とコピーの間に同名ができても連番へ逃げる */
pub fn copy_without_overwrite(target_dir: &Path, source: &Path) -> Result<PathBuf, String> {
    let name = source.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let path = Path::new(&name);
    let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let ext = path
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    let mut index = 0;
    loop {
        let target = target_dir.join(if index == 0 {
            name.clone()
        } else {
            format!("{stem} ({index}){ext}")
        });
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&target) {
            Ok(mut out) => {
                let result = (|| -> Result<(), String> {
                    let mut input = std::fs::File::open(source).map_err(|e| e.to_string())?;
                    io::copy(&mut input, &mut out).map_err(|e| e.to_string())?;
                    Ok(())
                })();
                if let Err(err) = result {
                    let _ = std::fs::remove_file(&target);
                    return Err(err);
                }
                return Ok(target);
            }
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
                index += 1;
            }
            Err(err) => return Err(err.to_string()),
        }
    }
}

fn run_one(target_dir: &Path, source: &str, mode: &str) -> Result<Option<PathBuf>, String> {
    let source_path = Path::new(source);
    if mode == "move" {
        let target = unique_target_path(target_dir, source_path);
        match std::fs::rename(source_path, &target) {
            Ok(()) => Ok(Some(target)),
            // EXDEV / ERROR_NOT_SAME_DEVICE はどちらも 17。別ボリュームへはコピーしてから消す
            Err(err) if err.raw_os_error() == Some(17) => {
                let copied = copy_without_overwrite(target_dir, source_path)?;
                std::fs::remove_file(source_path).map_err(|e| e.to_string())?;
                Ok(Some(copied))
            }
            Err(err) => Err(err.to_string()),
        }
    } else {
        copy_without_overwrite(target_dir, source_path)?;
        Ok(None)
    }
}

/** 選択画像を target_dir へコピーまたは移動する (同時 4 件) */
pub fn operate_on_files(
    paths: &[String],
    target_dir: &str,
    mode: &str,
    cancel: &AtomicBool,
    on_progress: &(dyn Fn(usize, usize) + Sync),
) -> FileOpOutcome {
    let outcome = Mutex::new(FileOpOutcome::default());
    let total = paths.len();
    if std::fs::create_dir_all(target_dir).is_err() {
        let mut out = outcome.into_inner().unwrap();
        out.failed = total;
        out.errors.push(format!("cannot create target directory: {target_dir}"));
        return out;
    }
    let dir = PathBuf::from(target_dir);
    let next = AtomicUsize::new(0);
    let done = AtomicUsize::new(0);
    let workers = total.min(4).max(1);
    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| loop {
                let index = next.fetch_add(1, Ordering::SeqCst);
                if index >= total {
                    break;
                }
                let source = &paths[index];
                if cancel.load(Ordering::SeqCst) {
                    outcome.lock().unwrap().canceled = true;
                    continue;
                }
                match run_one(&dir, source, mode) {
                    Ok(moved_from) => {
                        let mut out = outcome.lock().unwrap();
                        if mode == "move" {
                            out.moved += 1;
                            if let Some(path) = moved_from {
                                // 元のパスを DB から外すため、元の文字列を記録する
                                let _ = path;
                                out.moved_from.push(source.clone());
                            }
                        } else {
                            out.copied += 1;
                        }
                    }
                    Err(err) => {
                        let mut out = outcome.lock().unwrap();
                        out.failed += 1;
                        let name = Path::new(source)
                            .file_name()
                            .map(|n| n.to_string_lossy().to_string())
                            .unwrap_or_default();
                        out.errors.push(format!("{name}: {err}"));
                    }
                }
                let current = done.fetch_add(1, Ordering::SeqCst) + 1;
                on_progress(current, total);
            });
        }
    });
    if cancel.load(Ordering::SeqCst) {
        outcome.lock().unwrap().canceled = true;
    }
    outcome.into_inner().unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("taggedviewer-files-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn copy_does_not_overwrite_and_uses_numbered_name() {
        let root = temp_dir("copy");
        let src_dir = root.join("src");
        let dst_dir = root.join("dst");
        std::fs::create_dir_all(&src_dir).unwrap();
        std::fs::create_dir_all(&dst_dir).unwrap();
        let src = src_dir.join("a.png");
        std::fs::write(&src, b"one").unwrap();
        std::fs::write(dst_dir.join("a.png"), b"existing").unwrap();

        let outcome = operate_on_files(
            &[src.to_string_lossy().to_string()],
            &dst_dir.to_string_lossy(),
            "copy",
            &AtomicBool::new(false),
            &|_, _| {},
        );
        assert_eq!((outcome.copied, outcome.failed), (1, 0));
        assert_eq!(std::fs::read(dst_dir.join("a.png")).unwrap(), b"existing");
        assert_eq!(std::fs::read(dst_dir.join("a (1).png")).unwrap(), b"one");
        assert!(src.exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn move_removes_source_and_reports_moved_from() {
        let root = temp_dir("move");
        let dst_dir = root.join("dst");
        std::fs::create_dir_all(&dst_dir).unwrap();
        let a = root.join("a.png");
        let b = root.join("b b.png");
        std::fs::write(&a, b"a").unwrap();
        std::fs::write(&b, b"b").unwrap();
        let paths = vec![a.to_string_lossy().to_string(), b.to_string_lossy().to_string()];
        let outcome = operate_on_files(
            &paths,
            &dst_dir.to_string_lossy(),
            "move",
            &AtomicBool::new(false),
            &|_, _| {},
        );
        assert_eq!((outcome.moved, outcome.failed, outcome.moved_from.len()), (2, 0, 2));
        assert!(!a.exists() && !b.exists());
        assert_eq!(std::fs::read(dst_dir.join("a.png")).unwrap(), b"a");
        assert_eq!(std::fs::read(dst_dir.join("b b.png")).unwrap(), b"b");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn cancel_skips_remaining_files() {
        let root = temp_dir("cancel");
        let dst_dir = root.join("dst");
        std::fs::create_dir_all(&dst_dir).unwrap();
        let a = root.join("a.png");
        std::fs::write(&a, b"a").unwrap();
        let cancel = AtomicBool::new(true);
        let outcome = operate_on_files(
            &[a.to_string_lossy().to_string()],
            &dst_dir.to_string_lossy(),
            "copy",
            &cancel,
            &|_, _| {},
        );
        assert!(outcome.canceled);
        assert_eq!(outcome.copied, 0);
        assert!(!dst_dir.join("a.png").exists());
        let _ = std::fs::remove_dir_all(&root);
    }
}
