use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{ErrorKind, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{State, Window};
use tempfile::NamedTempFile;

pub const MAX_FILE_BYTES: u64 = 10 * 1024 * 1024;
pub const MAX_TREE_DEPTH: usize = 8;
pub const MAX_TREE_SCAN_ENTRIES: usize = 2_000;
pub const MAX_TREE_RETURN_ENTRIES: usize = 500;
pub const MAX_TREE_HANDLES_PER_ROOT: usize = 5_000;
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;

const EXCLUDED_DIR_NAMES: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    ".venv",
    "__pycache__",
];

const RESERVED_DEVICE_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

#[derive(Default)]
pub struct FsState {
    inner: Mutex<FsHandleTable>,
}

#[derive(Default)]
struct FolderRoot {
    root_path: PathBuf,
    next_entry_id: u64,
    entries_by_id: HashMap<String, PathBuf>,
    ids_by_path: HashMap<PathBuf, String>,
}

#[derive(Default)]
struct FsHandleTable {
    next_id: u64,
    handles: HashMap<String, PathBuf>,
    next_root_id: u64,
    roots: HashMap<String, FolderRoot>,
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

    pub fn register_root(&self, root_path: PathBuf) -> Result<String, String> {
        let mut table = self.inner.lock().map_err(|_| "internal_lock_error".to_string())?;
        table.next_root_id += 1;
        let root_id = format!("r{}", table.next_root_id);
        table.roots.insert(
            root_id.clone(),
            FolderRoot {
                root_path,
                ..FolderRoot::default()
            },
        );
        Ok(root_id)
    }

    pub fn close_root(&self, root_id: &str) {
        if let Ok(mut table) = self.inner.lock() {
            table.roots.remove(root_id);
        }
    }

    pub fn resolve_root_and_dir(
        &self,
        root_id: &str,
        dir_entry_id: Option<&str>,
    ) -> Result<(PathBuf, PathBuf), String> {
        let table = self.inner.lock().map_err(|_| "internal_lock_error".to_string())?;
        let root = table
            .roots
            .get(root_id)
            .ok_or_else(|| "unauthorized_root".to_string())?;
        let dir = match dir_entry_id {
            Some(eid) => root
                .entries_by_id
                .get(eid)
                .cloned()
                .ok_or_else(|| "unauthorized_entry".to_string())?,
            None => root.root_path.clone(),
        };
        Ok((root.root_path.clone(), dir))
    }

    pub fn resolve_tree_file(&self, root_id: &str, entry_id: &str) -> Result<(PathBuf, PathBuf), String> {
        let table = self.inner.lock().map_err(|_| "internal_lock_error".to_string())?;
        let root = table
            .roots
            .get(root_id)
            .ok_or_else(|| "unauthorized_root".to_string())?;
        let file = root
            .entries_by_id
            .get(entry_id)
            .cloned()
            .ok_or_else(|| "unauthorized_entry".to_string())?;
        Ok((root.root_path.clone(), file))
    }

    pub fn sync_dir_entries(
        &self,
        root_id: &str,
        parent_dir: &Path,
        discovered: Vec<(String, PathBuf, bool, bool)>,
    ) -> Result<Vec<DirEntryInfo>, String> {
        let mut table = self.inner.lock().map_err(|_| "internal_lock_error".to_string())?;
        let root = table
            .roots
            .get_mut(root_id)
            .ok_or_else(|| "unauthorized_root".to_string())?;

        // 対象ディレクトリ直下の消滅済みエントリとその子孫をまとめて掃除
        let keep_set: std::collections::HashSet<&PathBuf> =
            discovered.iter().map(|(_, p, _, _)| p).collect();
        let stale_direct: Vec<PathBuf> = root
            .ids_by_path
            .keys()
            .filter(|p| p.parent() == Some(parent_dir) && !keep_set.contains(p))
            .cloned()
            .collect();
        if !stale_direct.is_empty() {
            let stale_all: Vec<PathBuf> = root
                .ids_by_path
                .keys()
                .filter(|q| stale_direct.iter().any(|s| q.starts_with(s)))
                .cloned()
                .collect();
            for stale in stale_all {
                if let Some(id) = root.ids_by_path.remove(&stale) {
                    root.entries_by_id.remove(&id);
                }
            }
        }

        let mut out = Vec::with_capacity(discovered.len());
        for (name, canon_path, is_dir, sensitive) in discovered {
            let entry_id = if let Some(existing_id) = root.ids_by_path.get(&canon_path) {
                existing_id.clone()
            } else {
                if root.entries_by_id.len() >= MAX_TREE_HANDLES_PER_ROOT {
                    continue;
                }
                root.next_entry_id += 1;
                let id = format!("e{}", root.next_entry_id);
                root.ids_by_path.insert(canon_path.clone(), id.clone());
                root.entries_by_id.insert(id.clone(), canon_path);
                id
            };
            out.push(DirEntryInfo {
                entry_id,
                name,
                kind: if is_dir { "dir".to_string() } else { "file".to_string() },
                sensitive,
            });
        }
        Ok(out)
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

#[derive(Serialize)]
pub struct OpenedFolderInfo {
    pub root_id: String,
    pub display_name: String,
}

#[derive(Serialize, Clone)]
pub struct DirEntryInfo {
    pub entry_id: String,
    pub name: String,
    pub kind: String,
    pub sensitive: bool,
}

#[derive(Serialize)]
pub struct ListDirResult {
    pub entries: Vec<DirEntryInfo>,
    pub truncated: bool,
}

fn is_excluded_dir_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    EXCLUDED_DIR_NAMES.contains(&lower.as_str())
}

fn ensure_within_root_and_depth(root: &Path, target: &Path) -> Result<usize, String> {
    if !target.starts_with(root) {
        return Err("path_outside_root".to_string());
    }
    let rel = target
        .strip_prefix(root)
        .map_err(|_| "path_outside_root".to_string())?;
    let depth = rel.components().count();
    if depth > MAX_TREE_DEPTH {
        return Err("max_depth_exceeded".to_string());
    }
    Ok(depth)
}

/// 1 階層のみ安全に列挙（再帰なし）。
/// - リパースポイント / 予約名 / ADS / 除外ディレクトリ / 個別 `Err` をスキップ
/// - 最大 `MAX_TREE_SCAN_ENTRIES` 件収集→ディレクトリ優先・大小文字非区別昇順ソート→最大 `MAX_TREE_RETURN_ENTRIES` 件返却
pub fn scan_directory_level(
    root: &Path,
    dir: &Path,
) -> Result<(Vec<(String, PathBuf, bool, bool)>, bool), String> {
    let valid_root = validate_existing_directory(root)?;
    let valid_dir = validate_existing_directory(dir)?;
    let parent_depth = ensure_within_root_and_depth(&valid_root, &valid_dir)?;
    if parent_depth >= MAX_TREE_DEPTH {
        return Ok((Vec::new(), false));
    }

    let rd = fs::read_dir(&valid_dir).map_err(|_| "read_dir_failed".to_string())?;
    let mut collected = Vec::<(String, PathBuf, bool, bool)>::new();
    let mut truncated = false;

    for entry_res in rd {
        let Ok(entry) = entry_res else {
            continue;
        };
        if collected.len() >= MAX_TREE_SCAN_ENTRIES {
            truncated = true;
            break;
        }
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if is_reparse_meta(&meta) {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.is_empty()
            || name.contains(':')
            || is_reserved_device_name(&name)
            || (meta.is_dir() && is_excluded_dir_name(&name))
        {
            continue;
        }
        let is_dir = meta.is_dir();
        if !is_dir && !meta.is_file() {
            continue;
        }
        let Ok(canon_raw) = fs::canonicalize(&path) else {
            continue;
        };
        let canon = strip_verbatim_prefix(&canon_raw);
        if validate_path_syntax(&canon).is_err() {
            continue;
        }
        if ensure_within_root_and_depth(&valid_root, &canon).is_err() {
            continue;
        }
        let sensitive = !is_dir && is_sensitive_file_name(&name);
        collected.push((name, canon, is_dir, sensitive));
    }

    collected.sort_by(|a, b| {
        b.2.cmp(&a.2)
            .then_with(|| a.0.to_ascii_lowercase().cmp(&b.0.to_ascii_lowercase()))
            .then_with(|| a.0.cmp(&b.0))
    });

    if collected.len() > MAX_TREE_RETURN_ENTRIES {
        collected.truncate(MAX_TREE_RETURN_ENTRIES);
        truncated = true;
    }

    Ok((collected, truncated))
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
    if let Some(name) = path.file_name() {
        return name.to_string_lossy().to_string();
    }
    let raw = path.to_string_lossy().to_string();
    if raw.is_empty() {
        "untitled".to_string()
    } else {
        raw
    }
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

#[tauri::command]
pub async fn fs_open_folder_dialog(
    window: Window,
    state: State<'_, FsState>,
) -> Result<Option<OpenedFolderInfo>, String> {
    let picked = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .pick_folder()
        .await;
    let Some(handle) = picked else {
        return Ok(None);
    };
    let valid_root = validate_existing_directory(handle.path())?;
    let root_id = state.register_root(valid_root.clone())?;
    Ok(Some(OpenedFolderInfo {
        root_id,
        display_name: display_name_for(&valid_root),
    }))
}

#[tauri::command]
pub fn fs_list_dir(
    root_id: String,
    dir_entry_id: Option<String>,
    state: State<'_, FsState>,
) -> Result<ListDirResult, String> {
    let (root_path, dir_path) = state.resolve_root_and_dir(&root_id, dir_entry_id.as_deref())?;
    let (discovered, mut truncated) = scan_directory_level(&root_path, &dir_path)?;
    let discovered_len = discovered.len();
    let entries = state.sync_dir_entries(&root_id, &dir_path, discovered)?;
    if entries.len() < discovered_len {
        truncated = true;
    }
    Ok(ListDirResult { entries, truncated })
}

#[tauri::command]
pub fn fs_open_tree_file(
    root_id: String,
    entry_id: String,
    state: State<'_, FsState>,
) -> Result<OpenedFileInfo, String> {
    let (root_path, target_path) = state.resolve_tree_file(&root_id, &entry_id)?;
    let valid_root = validate_existing_directory(&root_path)?;
    let valid_file = validate_existing_file(&target_path)?;
    ensure_within_root_and_depth(&valid_root, &valid_file)?;
    let bytes = read_file_bounded(&valid_file, MAX_FILE_BYTES)?;
    let file_id = state.register_path(valid_file.clone())?;
    Ok(OpenedFileInfo {
        file_id,
        display_name: display_name_for(&valid_file),
        bytes,
    })
}

#[tauri::command]
pub fn fs_close_folder(root_id: String, state: State<'_, FsState>) {
    state.close_root(&root_id);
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

    #[test]
    fn scans_directory_with_exclusions_sorting_sensitive_flag_and_depth_guard() {
        let dir = tempfile::tempdir().expect("tempdir");
        let root = dir.path();
        fs::create_dir(root.join("node_modules")).expect("mkdir nm");
        fs::create_dir(root.join(".git")).expect("mkdir git");
        fs::create_dir(root.join("src")).expect("mkdir src");
        fs::write(root.join("README.md"), b"hi").expect("write readme");
        fs::write(root.join(".env.local"), b"k=v").expect("write env");

        let (entries, truncated) = scan_directory_level(root, root).expect("scan");
        assert!(!truncated);
        let names: Vec<&str> = entries.iter().map(|e| e.0.as_str()).collect();
        assert_eq!(names, vec!["src", ".env.local", "README.md"]);
        assert!(entries[0].2); // src is dir
        assert!(entries[1].3); // .env.local is sensitive
        assert!(!entries[2].3); // README.md is not sensitive

        // ルート外のディレクトリは拒否
        let other = tempfile::tempdir().expect("other");
        assert_eq!(
            ensure_within_root_and_depth(
                &validate_existing_directory(root).unwrap(),
                &validate_existing_directory(other.path()).unwrap()
            ),
            Err("path_outside_root".to_string())
        );

        // 深さ上限超過は拒否
        let mut deep = root.to_path_buf();
        for i in 0..=MAX_TREE_DEPTH {
            deep = deep.join(format!("d{i}"));
        }
        assert_eq!(
            ensure_within_root_and_depth(root, &deep),
            Err("max_depth_exceeded".to_string())
        );
    }
}
