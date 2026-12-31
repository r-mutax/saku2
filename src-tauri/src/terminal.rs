use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::thread;

use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::fs_ops::{validate_existing_directory, FsState};

pub const MAX_CHUNK_BYTES: usize = 64 * 1024;

#[derive(Clone, Serialize)]
pub struct TerminalOutputPayload {
    pub session_id: u64,
    pub chunk: String,
}

#[derive(Clone, Serialize)]
pub struct TerminalExitPayload {
    pub session_id: u64,
}

#[cfg(windows)]
struct JobHandle(windows_sys::Win32::Foundation::HANDLE);

#[cfg(windows)]
unsafe impl Send for JobHandle {}

#[cfg(windows)]
impl Drop for JobHandle {
    fn drop(&mut self) {
        unsafe {
            if !self.0.is_null() {
                windows_sys::Win32::Foundation::CloseHandle(self.0);
            }
        }
    }
}

#[cfg(windows)]
fn attach_kill_on_close_job(pid: u32) -> Option<JobHandle> {
    use std::mem::size_of;
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE};

    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return None;
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let ok = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const _,
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        if ok == 0 {
            CloseHandle(job);
            return None;
        }
        let proc_handle = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
        if proc_handle.is_null() {
            CloseHandle(job);
            return None;
        }
        let assigned = AssignProcessToJobObject(job, proc_handle);
        CloseHandle(proc_handle);
        if assigned == 0 {
            CloseHandle(job);
            return None;
        }
        Some(JobHandle(job))
    }
}

struct ActiveSession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
    #[cfg(windows)]
    job: Option<JobHandle>,
}

fn shutdown_session(mut sess: ActiveSession) {
    // Windows では Job Object を先に閉じて孫プロセスごと終了させてから wait する
    #[cfg(windows)]
    drop(sess.job.take());
    let _ = sess.child.kill();
    let _ = sess.child.wait();
}

#[derive(Default)]
pub struct TerminalState {
    session: Mutex<Option<ActiveSession>>,
    next_session_id: AtomicU64,
}

impl TerminalState {
    pub fn stop_internal(&self) {
        // ロックを解放してから kill/wait を実行しデッドロックを防ぐ
        let old = self.session.lock().ok().and_then(|mut g| g.take());
        if let Some(sess) = old {
            shutdown_session(sess);
        }
    }
}

impl Drop for TerminalState {
    fn drop(&mut self) {
        self.stop_internal();
    }
}

fn resolve_safe_cwd(fs_state: &FsState, file_id: Option<&str>) -> PathBuf {
    if let Some(parent) = fs_state.parent_dir_for_handle(file_id) {
        return parent;
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        let candidate = PathBuf::from(profile);
        if let Ok(valid) = validate_existing_directory(&candidate) {
            return valid;
        }
    }
    let tmp = std::env::temp_dir();
    if let Ok(valid) = validate_existing_directory(&tmp) {
        return valid;
    }
    tmp
}

/// 任意バイト境界で分割された UTF-8 ストリームから安全な文字列を取り出し、
/// 不完全な末尾マルチバイト列（1〜3 バイト）を `pending` に残す。
fn decode_utf8_streaming(pending: &mut Vec<u8>, incoming: &[u8]) -> String {
    pending.extend_from_slice(incoming);
    let mut out = String::new();
    let mut idx = 0;
    while idx < pending.len() {
        match std::str::from_utf8(&pending[idx..]) {
            Ok(valid) => {
                out.push_str(valid);
                idx = pending.len();
            }
            Err(err) => {
                let valid_len = err.valid_up_to();
                if valid_len > 0 {
                    if let Ok(valid) = std::str::from_utf8(&pending[idx..idx + valid_len]) {
                        out.push_str(valid);
                    }
                    idx += valid_len;
                }
                match err.error_len() {
                    Some(invalid_len) => {
                        out.push('\u{FFFD}');
                        idx += invalid_len;
                    }
                    None => break, // 末尾が不完全な UTF-8 シーケンス → 次チャンクへ持ち越し
                }
            }
        }
    }
    pending.drain(..idx);
    out
}

#[tauri::command]
pub fn terminal_start(
    cols: Option<u16>,
    rows: Option<u16>,
    file_id: Option<String>,
    app: AppHandle,
    fs_state: State<'_, FsState>,
    term_state: State<'_, TerminalState>,
) -> Result<u64, String> {
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.unwrap_or(18).clamp(4, 120),
            cols: cols.unwrap_or(90).clamp(20, 300),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|_| "pty_open_failed".to_string())?;

    let cwd = resolve_safe_cwd(&fs_state, file_id.as_deref());
    let mut cmd = CommandBuilder::new("powershell.exe");
    cmd.args(["-NoLogo", "-NoProfile"]);
    cmd.cwd(cwd);

    let mut child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|_| "shell_spawn_failed".to_string())?;

    #[cfg(windows)]
    let job = child.process_id().and_then(attach_kill_on_close_job);

    let mut reader = match pair.master.try_clone_reader() {
        Ok(r) => r,
        Err(_) => {
            #[cfg(windows)]
            drop(job);
            let _ = child.kill();
            let _ = child.wait();
            return Err("pty_reader_failed".to_string());
        }
    };
    let writer = match pair.master.take_writer() {
        Ok(w) => w,
        Err(_) => {
            #[cfg(windows)]
            drop(job);
            let _ = child.kill();
            let _ = child.wait();
            return Err("pty_writer_failed".to_string());
        }
    };

    let session_id = term_state.next_session_id.fetch_add(1, Ordering::Relaxed) + 1;
    let new_session = ActiveSession {
        master: pair.master,
        writer,
        child,
        #[cfg(windows)]
        job,
    };

    // アトミックに入れ替えて旧セッションをロック外で確実に停止
    let old_session = match term_state.session.lock() {
        Ok(mut guard) => guard.replace(new_session),
        Err(_) => {
            shutdown_session(new_session);
            return Err("internal_lock_error".to_string());
        }
    };
    if let Some(old) = old_session {
        shutdown_session(old);
    }

    thread::spawn(move || {
        let mut buf = vec![0u8; MAX_CHUNK_BYTES];
        let mut pending = Vec::<u8>::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    let chunk = decode_utf8_streaming(&mut pending, &buf[..n]);
                    if !chunk.is_empty()
                        && app
                            .emit("terminal-output", TerminalOutputPayload { session_id, chunk })
                            .is_err()
                    {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
        if !pending.is_empty() {
            let chunk = String::from_utf8_lossy(&pending).into_owned();
            let _ = app.emit("terminal-output", TerminalOutputPayload { session_id, chunk });
        }
        let _ = app.emit("terminal-exit", TerminalExitPayload { session_id });
    });

    Ok(session_id)
}

#[tauri::command]
pub fn terminal_write(data: String, term_state: State<'_, TerminalState>) -> Result<(), String> {
    if data.len() > MAX_CHUNK_BYTES {
        return Err("chunk_too_large".to_string());
    }
    let mut guard = term_state
        .session
        .lock()
        .map_err(|_| "internal_lock_error".to_string())?;
    let sess = guard
        .as_mut()
        .ok_or_else(|| "terminal_not_running".to_string())?;
    sess.writer
        .write_all(data.as_bytes())
        .map_err(|_| "write_failed".to_string())?;
    sess.writer.flush().map_err(|_| "flush_failed".to_string())?;
    Ok(())
}

#[tauri::command]
pub fn terminal_resize(
    cols: u16,
    rows: u16,
    term_state: State<'_, TerminalState>,
) -> Result<(), String> {
    let guard = term_state
        .session
        .lock()
        .map_err(|_| "internal_lock_error".to_string())?;
    let sess = guard
        .as_ref()
        .ok_or_else(|| "terminal_not_running".to_string())?;
    sess.master
        .resize(PtySize {
            rows: rows.clamp(4, 120),
            cols: cols.clamp(20, 300),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|_| "resize_failed".to_string())?;
    Ok(())
}

#[tauri::command]
pub fn terminal_stop(term_state: State<'_, TerminalState>) {
    term_state.stop_internal();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_safe_cwd_never_returns_empty() {
        let fs = FsState::default();
        let cwd = resolve_safe_cwd(&fs, None);
        assert!(cwd.exists());
        assert!(cwd.is_dir());
    }

    #[test]
    fn decode_utf8_streaming_preserves_multibyte_across_chunks() {
        let full = "こんにちは世界".as_bytes();
        let mut pending = Vec::new();
        let part1 = decode_utf8_streaming(&mut pending, &full[..5]); // 途中分断
        let part2 = decode_utf8_streaming(&mut pending, &full[5..]);
        assert_eq!(format!("{part1}{part2}"), "こんにちは世界");
        assert!(pending.is_empty());
    }
}
