use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{ErrorKind, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{State, Window};
use tempfile::NamedTempFile;

pub const MAX_FILE_BYTES: u64 = 10 * 1024 * 1024;
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;

const RESERVED_DEVICE_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

#[derive(Default)]
pub struct FsState {
    inner: Mutex<FsHandleTable>,
}

#[derive(Default)]
struct FsHandleTable {
    next_id: u64,
    handles: HashMap<String, PathBuf>,
}

impl FsState {
    pub fn register_path(&self, path: PathBuf) -> Result<String, String> {
        let mut table = self.inner.lock().map_err(|_| "internal_lock_error".to_string())?;
        for (id, existing) in &table.handles {
            if existing == &path {
                return Ok(id.clone());
            }
        }
        table.next_id += 1;
        let id = format!("f{}", table.next_id);
        table.handles.insert(id.clone(), path);
        Ok(id)
    }

    pub fn resolve_handle(&self, file_id: &str) -> Result<PathBuf, String> {
        let table = self.inner.lock().map_err(|_| "internal_lock_error".to_string())?;
        table
            .handles
            .get(file_id)
            .cloned()
            .ok_or_else(|| "unauthorized_handle".to_string())
    }

    pub fn close_handle(&self, file_id: &str) {
        if let Ok(mut table) = self.inner.lock() {
            table.handles.remove(file_id);
        }
    }

    pub fn parent_dir_for_handle(&self, file_id: Option<&str>) -> Option<PathBuf> {
        let id = file_id?;
        let path = self.resolve_handle(id).ok()?;
        let parent = path.parent()?.to_path_buf();
        if validate_existing_directory(&parent).is_ok() {
            Some(parent)
        } else {
            None
        }
    }
}

#[derive(Serialize)]
pub struct OpenedFileInfo {
    pub file_id: String,
    pub display_name: String,
    pub bytes: Vec<u8>,
}

#[derive(Serialize)]
pub struct SavedHandleInfo {
    pub file_id: String,
    pub display_name: String,
}

pub fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    let raw = path.to_string_lossy();
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{}", rest));
    }
    if let Some(rest) = raw.strip_prefix(r"\\?\") {
        return PathBuf::from(rest);
    }
    path.to_path_buf()
}

pub fn is_unc_path(path_str: &str) -> bool {
    path_str.starts_with(r"\\") || path_str.starts_with("//")
}

pub fn has_ads_colon(path_str: &str) -> bool {
    let bytes = path_str.as_bytes();
    for (i, b) in bytes.iter().enumerate() {
        if *b == b':' {
            // Windows ドライブレター（例: `C:\` または `C:/`）のみ許可し、
            // ドライブ相対パス（`C:foo.txt`）や NTFS ADS も拒否する。
            let is_drive_root = i == 1
                && bytes[0].is_ascii_alphabetic()
                && matches!(bytes.get(2), Some(b'\\') | Some(b'/'));
            if !is_drive_root {
                return true;
            }
        }
    }
    false
}

pub fn is_reserved_device_name(file_name: &str) -> bool {
    let trimmed = file_name.trim_end_matches(['.', ' ']);
    let stem = trimmed.split('.').next().unwrap_or(trimmed);
    let upper = stem.to_ascii_uppercase();
    RESERVED_DEVICE_NAMES.contains(&upper.as_str())
}

/// TS 側 `src/core/sensitive-path.ts` と同一パターン表（Windows 大文字小文字非区別）。
pub fn is_sensitive_file_name(path_or_name: &str) -> bool {
    let normalized = path_or_name.replace('\\', "/");
    let mut base = normalized.rsplit('/').next().unwrap_or(&normalized);
    if let Some((before_ads, _)) = base.split_once(':') {
        base = before_ads;
    }
    let clean = base.trim_end_matches(['.', ' ']).trim().to_ascii_lowercase();
    if clean.is_empty() {
        return false;
    }
    if clean == ".env" {
        return true;
    }
    if clean.ends_with(".pem") || clean.ends_with(".key") || clean.ends_with(".pfx") {
        return true;
    }
    if clean.starts_with(".env.")
        || clean.starts_with("id_rsa")
        || clean.starts_with("credentials.")
    {
        return true;
    }
    if clean.contains("secret") || clean.contains("token") {
        return true;
    }
    false
}

#[cfg(windows)]
fn is_reparse_meta(meta: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0
}

#[cfg(not(windows))]
fn is_reparse_meta(meta: &fs::Metadata) -> bool {
    meta.file_type().is_symlink()
}

fn validate_path_syntax(raw_path: &Path) -> Result<String, String> {
    let stripped = strip_verbatim_prefix(raw_path);
    let s = stripped.to_string_lossy().to_string();
    if s.is_empty() {
        return Err("empty_path".to_string());
    }
    if is_unc_path(&s) {
        return Err("unc_path_rejected".to_string());
    }
    if has_ads_colon(&s) {
        return Err("ads_path_rejected".to_string());
    }
    for comp in stripped.components() {
        if let Component::Normal(os_name) = comp {
            let name = os_name.to_string_lossy();
            if is_reserved_device_name(&name) {
                return Err("reserved_device_name".to_string());
            }
        }
    }
    Ok(s)
}

/// `Path::exists()` は壊れたシンボリックリンクを追跡して false を返すため、
/// `fs::symlink_metadata` を使って NotFound 以外をすべて検査する。
fn check_no_reparse_in_chain(path: &Path) -> Result<(), String> {
    let mut current = PathBuf::new();
    for comp in path.components() {
        current.push(comp);
        if matches!(comp, Component::Prefix(_) | Component::RootDir) {
            continue;
        }
        match fs::symlink_metadata(&current) {
            Ok(meta) => {
                if is_reparse_meta(&meta) {
                    return Err("reparse_point_rejected".to_string());
                }
            }
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Err(_) => return Err("path_stat_failed".to_string()),
        }
    }
    Ok(())
}

pub fn validate_existing_directory(dir: &Path) -> Result<PathBuf, String> {
    let clean = PathBuf::from(validate_path_syntax(dir)?);
    check_no_reparse_in_chain(&clean)?;
    let meta = fs::symlink_metadata(&clean).map_err(|_| "directory_not_found".to_string())?;
    if is_reparse_meta(&meta) {
        return Err("reparse_point_rejected".to_string());
    }
    if !meta.is_dir() {
        return Err("not_a_directory".to_string());
    }
    let canon = strip_verbatim_prefix(
        &fs::canonicalize(&clean).map_err(|_| "canonicalize_failed".to_string())?,
    );
    validate_path_syntax(&canon)?;
    Ok(canon)
}

pub fn validate_existing_file(path: &Path) -> Result<PathBuf, String> {
    let clean = PathBuf::from(validate_path_syntax(path)?);
    check_no_reparse_in_chain(&clean)?;
    let meta = fs::symlink_metadata(&clean).map_err(|_| "file_not_found".to_string())?;
    if is_reparse_meta(&meta) {
        return Err("reparse_point_rejected".to_string());
    }
    if !meta.is_file() {
        return Err("not_a_file".to_string());
    }
    let canon = strip_verbatim_prefix(
        &fs::canonicalize(&clean).map_err(|_| "canonicalize_failed".to_string())?,
    );
    validate_path_syntax(&canon)?;
    Ok(canon)
}

pub fn validate_save_target(path: &Path) -> Result<PathBuf, String> {
    let clean = PathBuf::from(validate_path_syntax(path)?);
    let file_name = clean
        .file_name()
        .ok_or_else(|| "invalid_file_name".to_string())?
        .to_string_lossy()
        .to_string();
    if file_name.is_empty()
        || file_name.ends_with('.')
        || file_name.ends_with(' ')
        || is_reserved_device_name(&file_name)
        || file_name.contains(':')
    {
        return Err("invalid_file_name".to_string());
    }

    match fs::symlink_metadata(&clean) {
        Ok(meta) => {
            if is_reparse_meta(&meta) {
                return Err("reparse_point_rejected".to_string());
            }
            validate_existing_file(&clean)
        }
        Err(e) if e.kind() == ErrorKind::NotFound => {
            let parent = clean.parent().ok_or_else(|| "parent_not_found".to_string())?;
            let valid_parent = validate_existing_directory(parent)?;
            Ok(valid_parent.join(file_name))
        }
        Err(_) => Err("path_stat_failed".to_string()),
    }
}

pub fn read_file_bounded(path: &Path, max_bytes: u64) -> Result<Vec<u8>, String> {
    let link_meta = fs::symlink_metadata(path).map_err(|_| "file_not_found".to_string())?;
    if is_reparse_meta(&link_meta) {
        return Err("reparse_point_rejected".to_string());
    }
    if !link_meta.is_file() {
        return Err("not_a_file".to_string());
    }
    if link_meta.len() > max_bytes {
        return Err("too_large".to_string());
    }
    let file = File::open(path).map_err(|_| "open_failed".to_string())?;
    let opened_meta = file.metadata().map_err(|_| "path_stat_failed".to_string())?;
    if !opened_meta.is_file() || opened_meta.len() > max_bytes {
        return Err("too_large".to_string());
    }
    let mut buf = Vec::new();
    let mut limited = file.take(max_bytes + 1);
    limited.read_to_end(&mut buf).map_err(|_| "read_failed".to_string())?;
    if (buf.len() as u64) > max_bytes {
        return Err("too_large".to_string());
    }
    Ok(buf)
}

pub fn write_file_atomic(target: &Path, bytes: &[u8], max_bytes: u64) -> Result<(), String> {
    if (bytes.len() as u64) > max_bytes {
        return Err("too_large".to_string());
    }
    let parent = target.parent().ok_or_else(|| "parent_not_found".to_string())?;
    let mut tmp = NamedTempFile::new_in(parent).map_err(|_| "temp_create_failed".to_string())?;
    tmp.write_all(bytes).map_err(|_| "temp_write_failed".to_string())?;
    tmp.as_file().sync_all().map_err(|_| "temp_sync_failed".to_string())?;
    tmp.persist(target).map_err(|_| "atomic_replace_failed".to_string())?;
    Ok(())
}

fn display_name_for(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "untitled".to_string())
}

#[tauri::command]
pub async fn fs_open_dialog(
    window: Window,
    state: State<'_, FsState>,
) -> Result<Option<OpenedFileInfo>, String> {
    let picked = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .pick_file()
        .await;
    let Some(handle) = picked else {
        return Ok(None);
    };
    let path = handle.path().to_path_buf();
    let valid_path = validate_existing_file(&path)?;
    let bytes = read_file_bounded(&valid_path, MAX_FILE_BYTES)?;
    let file_id = state.register_path(valid_path.clone())?;
    Ok(Some(OpenedFileInfo {
        file_id,
        display_name: display_name_for(&valid_path),
        bytes,
    }))
}

#[tauri::command]
pub fn fs_read(file_id: String, state: State<'_, FsState>) -> Result<Vec<u8>, String> {
    let path = state.resolve_handle(&file_id)?;
    let valid_path = validate_existing_file(&path)?;
    read_file_bounded(&valid_path, MAX_FILE_BYTES)
}

#[tauri::command]
pub fn fs_save(
    file_id: String,
    bytes: Vec<u8>,
    state: State<'_, FsState>,
) -> Result<(), String> {
    if (bytes.len() as u64) > MAX_FILE_BYTES {
        return Err("too_large".to_string());
    }
    let path = state.resolve_handle(&file_id)?;
    let valid_path = validate_save_target(&path)?;
    write_file_atomic(&valid_path, &bytes, MAX_FILE_BYTES)
}

#[tauri::command]
pub async fn fs_save_as_dialog(
    bytes: Vec<u8>,
    suggested_name: Option<String>,
    window: Window,
    state: State<'_, FsState>,
) -> Result<Option<SavedHandleInfo>, String> {
    if (bytes.len() as u64) > MAX_FILE_BYTES {
        return Err("too_large".to_string());
    }
    let mut dialog = rfd::AsyncFileDialog::new().set_parent(&window);
    if let Some(name) = suggested_name {
        let base = name.replace(['/', '\\'], "");
        if !base.is_empty() && !is_reserved_device_name(&base) && !base.contains(':') {
            dialog = dialog.set_file_name(&base);
        }
    }
    let Some(handle) = dialog.save_file().await else {
        return Ok(None);
    };
    let valid_path = validate_save_target(handle.path())?;
    write_file_atomic(&valid_path, &bytes, MAX_FILE_BYTES)?;
    let file_id = state.register_path(valid_path.clone())?;
    Ok(Some(SavedHandleInfo {
        file_id,
        display_name: display_name_for(&valid_path),
    }))
}

#[tauri::command]
pub fn fs_close_handle(file_id: String, state: State<'_, FsState>) {
    state.close_handle(&file_id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_unc_ads_drive_relative_and_reserved_names() {
        assert!(is_unc_path(r"\\server\share\file.txt"));
        assert!(is_unc_path("//server/share/file.txt"));
        assert!(!is_unc_path(r"C:\Users\example\a.txt"));

        assert!(has_ads_colon(r"C:\Users\example\a.txt:stream"));
        assert!(has_ads_colon("foo:$DATA"));
        assert!(has_ads_colon("C:relative.txt"));
        assert!(!has_ads_colon(r"C:\Users\example\a.txt"));
        assert!(!has_ads_colon("C:/Users/example/a.txt"));

        assert!(is_reserved_device_name("CON"));
        assert!(is_reserved_device_name("nul.txt"));
        assert!(is_reserved_device_name("COM1."));
        assert!(is_reserved_device_name("lpt9.log"));
        assert!(!is_reserved_device_name("console.txt"));
    }

    #[test]
    fn strips_verbatim_prefix() {
        assert_eq!(
            strip_verbatim_prefix(Path::new(r"\\?\C:\Users\example\test.txt")),
            PathBuf::from(r"C:\Users\example\test.txt")
        );
        assert_eq!(
            strip_verbatim_prefix(Path::new(r"\\?\UNC\server\share\a.txt")),
            PathBuf::from(r"\\server\share\a.txt")
        );
    }

    #[test]
    fn matches_sensitive_fixtures_consistently_with_ts() {
        let positives = [
            ".env",
            ".env.local",
            ".env:stream",
            r"C:\app\.ENV.production",
            "foo.pem",
            "foo.pem.",
            "foo.pem:$DATA",
            "server.KEY",
            "cert.pfx",
            "id_rsa",
            "id_rsa.pub",
            "credentials.json",
            "api_token.txt",
            "my_secret_notes.md",
        ];
        for name in positives {
            assert!(is_sensitive_file_name(name), "expected sensitive: {name}");
        }
        for name in ["README.md", "memo.txt", "main.ts", "env-notes.md"] {
            assert!(!is_sensitive_file_name(name), "expected non-sensitive: {name}");
        }
    }

    #[test]
    fn enforces_size_limit_and_atomic_replace() {
        let dir = tempfile::tempdir().expect("tempdir");
        let target = dir.path().join("sample.txt");

        write_file_atomic(&target, b"hello", 10).expect("initial write");
        assert_eq!(read_file_bounded(&target, 10).expect("read"), b"hello");

        write_file_atomic(&target, b"world!", 10).expect("replace write");
        assert_eq!(read_file_bounded(&target, 10).expect("read2"), b"world!");

        assert_eq!(read_file_bounded(&target, 3), Err("too_large".to_string()));
        assert_eq!(
            write_file_atomic(&target, b"01234567890", 10),
            Err("too_large".to_string())
        );
        assert_eq!(read_file_bounded(&target, 10).expect("preserved"), b"world!");
    }
}
