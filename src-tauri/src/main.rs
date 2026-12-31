#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod fs_ops;
mod terminal;

use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .manage(fs_ops::FsState::default())
        .manage(terminal::TerminalState::default())
        .invoke_handler(tauri::generate_handler![
            fs_ops::fs_open_dialog,
            fs_ops::fs_read,
            fs_ops::fs_save,
            fs_ops::fs_save_as_dialog,
            fs_ops::fs_close_handle,
            fs_ops::fs_open_folder_dialog,
            fs_ops::fs_list_dir,
            fs_ops::fs_open_tree_file,
            fs_ops::fs_close_folder,
            terminal::terminal_start,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_stop,
        ])
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                let term = window.state::<terminal::TerminalState>();
                term.stop_internal();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Saku²");
}
