// The desktop app uses a GUI subsystem in development and release builds.
#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

fn main() {
    tauri_app_lib::run()
}
