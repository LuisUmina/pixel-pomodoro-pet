//! Desktop shell for the pixel pomodoro widget.
//!
//! All timer/domain logic lives in the webview (`src/core`); the Rust side owns
//! only what the web platform cannot do: an always-on-top frameless window,
//! a system tray, and global hotkeys.

mod autostart;
mod events;
mod shortcuts;
mod tray;
mod typing;
mod window;

use tauri_plugin_window_state::StateFlags;

/// Boots the desktop app. `main.rs` stays a thin shim around this.
pub fn run() {
    tauri::Builder::default()
        // First, as the plugin requires: a second launch has to bow out before
        // anything else runs. Each copy holds the history and tasks in memory
        // and saves them whole, so two of them overwrite each other's sessions.
        // Relaunching is also what people do after hiding the widget and
        // forgetting it, so the copy already running comes back into view.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            window::reveal(app);
        }))
        // Size is restored alongside position now that the widget has two
        // very differently sized modes (full card vs. mini): restoring only
        // position would recreate the window at the config's full size, then
        // `resize_keep_center` would shrink it around *that* box's centre
        // instead of the mini frame's last real one, drifting the widget
        // down-right a little further on every restart spent in mini mode.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::POSITION | StateFlags::SIZE)
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(shortcuts::plugin())
        .manage(typing::TypingWatch::default())
        .setup(|app| {
            window::setup(app)?;
            tray::setup(app)?;
            shortcuts::setup(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            window::set_click_through,
            window::set_widget_scale,
            window::resize_keep_center,
            window::open_downloads,
            autostart::autostart_enabled,
            autostart::set_autostart,
            shortcuts::update_shortcuts,
            tray::update_tray,
            typing::watch_typing
        ])
        .run(tauri::generate_context!())
        .expect("failed to start pixel-pomodoro-pet");
}
