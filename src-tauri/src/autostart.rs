//! Opening the app when the user signs in to Windows.
//!
//! Windows keeps the answer, not our preferences: the user can also switch the
//! entry off from Task Manager, and a copy of our own would go stale.

use auto_launch::{AutoLaunch, AutoLaunchBuilder, WindowsEnableMode};
use tauri::AppHandle;

/// The uninstaller removes the entry by this same name.
fn entry(app: &AppHandle) -> Result<AutoLaunch, String> {
    let exe = std::env::current_exe().map_err(|error| error.to_string())?;

    AutoLaunchBuilder::new()
        .set_app_name(&app.package_info().name)
        .set_app_path(&exe.to_string_lossy())
        // Never for every user of the machine, even when run as administrator.
        .set_windows_enable_mode(WindowsEnableMode::CurrentUser)
        .build()
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn autostart_enabled(app: AppHandle) -> Result<bool, String> {
    entry(&app)?.is_enabled().map_err(|error| error.to_string())
}

/// Returns the state Windows ended up in, which is the one to show.
#[tauri::command]
pub fn set_autostart(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let entry = entry(&app)?;
    let result = if enabled {
        entry.enable()
    } else {
        entry.disable()
    };

    result
        .and_then(|()| entry.is_enabled())
        .map_err(|error| error.to_string())
}
