//! Notices that the user is typing, without ever knowing what.
//!
//! Nothing here listens to the keyboard. It asks Windows two questions a few
//! times a second: when the last input happened, and where the cursor is. Input
//! while the cursor stays put is taken for typing. Neither answer says which
//! key it was, so there is nothing to record or leak -- and no keyboard hook
//! for an antivirus to object to.
//!
//! The price is that it can be fooled: turning the wheel with the mouse still
//! looks like typing too. For a mascot's mood that is close enough.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, State, WebviewWindow};

use crate::events;

const POLL: Duration = Duration::from_millis(100);
/// Nobody is at the keyboard; still quick enough to react within a second.
const POLL_IDLE: Duration = Duration::from_millis(250);
/// The widget is hidden, so there is no mascot to react.
const POLL_HIDDEN: Duration = Duration::from_millis(1_000);

/// Input this soon after the cursor moved belongs to the mouse. Clicks come
/// right after a movement, and this is what told them apart when measured.
const MOUSE_MS: u64 = 500;
/// How far back taps count towards the current pace.
const WINDOW_MS: u64 = 2_000;
/// Taps in the window that make it typing rather than a stray key or click.
const TYPING_TAPS: usize = 3;
/// A pause to think does not end it; a pause this long does.
const CALM_MS: u64 = 2_500;
/// Typing kept up for this long, at this many taps per window, is a streak.
const STREAK_MS: u64 = 8_000;
const STREAK_TAPS: usize = 10;

/// Mirror of `TypingPace` in `src/core/typing.ts`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Pace {
    Calm,
    Typing,
    Streak,
}

/// What Windows says at one instant. There is deliberately no room for a key.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Sample {
    last_input: u32,
    cursor: (i32, i32),
}

/// Turns samples into a pace. Time is passed in, so it can be tested.
#[derive(Default)]
struct Cadence {
    previous: Option<Sample>,
    moved_at: Option<u64>,
    taps: VecDeque<u64>,
    typing_since: Option<u64>,
}

impl Cadence {
    fn update(&mut self, now: u64, sample: Sample) -> Pace {
        if let Some(previous) = self.previous.replace(sample) {
            if previous.cursor != sample.cursor {
                self.moved_at = Some(now);
            }
            let by_mouse = self.moved_at.is_some_and(|at| now - at <= MOUSE_MS);
            if previous.last_input != sample.last_input && !by_mouse {
                self.taps.push_back(now);
            }
        }

        // The newest tap stays whatever its age: it tells how long the pause is.
        while self.taps.len() > 1 && now - self.taps[0] > WINDOW_MS {
            self.taps.pop_front();
        }
        if self.taps.back().map_or(true, |at| now - at >= CALM_MS) {
            self.taps.clear();
            self.typing_since = None;
            return Pace::Calm;
        }

        if self.typing_since.is_none() && self.taps.len() >= TYPING_TAPS {
            self.typing_since = Some(now);
        }
        match self.typing_since {
            None => Pace::Calm,
            Some(since) if now - since >= STREAK_MS && self.taps.len() >= STREAK_TAPS => {
                Pace::Streak
            }
            Some(_) => Pace::Typing,
        }
    }

    fn is_quiet(&self) -> bool {
        self.taps.is_empty()
    }
}

/// The running watcher's stop flag, when there is one.
#[derive(Default)]
pub struct TypingWatch(Mutex<Option<Arc<AtomicBool>>>);

/// Starts or stops watching. Off until the webview asks, because the setting is
/// a preference and only the webview knows it.
#[tauri::command]
pub fn watch_typing(
    app: AppHandle,
    window: WebviewWindow,
    watch: State<'_, TypingWatch>,
    enabled: bool,
) -> Result<(), String> {
    let mut running = watch.0.lock().map_err(|error| error.to_string())?;

    if !enabled {
        if let Some(stop) = running.take() {
            stop.store(true, Ordering::Relaxed);
        }
        return Ok(());
    }
    if running.is_some() {
        return Ok(());
    }

    let widget = system::Widget::new(&window)?;
    let stop = Arc::new(AtomicBool::new(false));
    let stopped = Arc::clone(&stop);
    std::thread::Builder::new()
        .name("typing".into())
        .spawn(move || run(&app, &widget, &stopped))
        .map_err(|error| error.to_string())?;
    *running = Some(stop);

    Ok(())
}

fn run(app: &AppHandle, widget: &system::Widget, stopped: &AtomicBool) {
    let started = Instant::now();
    let mut cadence = Cadence::default();
    let mut pace = Pace::Calm;

    while !stopped.load(Ordering::Relaxed) {
        let visible = widget.is_visible();
        let next = match system::sample().filter(|_| visible) {
            Some(sample) => cadence.update(started.elapsed().as_millis() as u64, sample),
            None => {
                cadence = Cadence::default();
                Pace::Calm
            }
        };

        if next != pace {
            pace = next;
            let _ = app.emit(events::TYPING, pace);
        }

        std::thread::sleep(if !visible {
            POLL_HIDDEN
        } else if cadence.is_quiet() {
            POLL_IDLE
        } else {
            POLL
        });
    }
}

#[cfg(windows)]
mod system {
    use tauri::WebviewWindow;
    use windows_sys::Win32::Foundation::{HWND, POINT};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetCursorPos, IsWindowVisible};

    use super::Sample;

    /// The widget's handle, kept as a number so the watcher's thread can own it.
    pub struct Widget(isize);

    impl Widget {
        pub fn new(window: &WebviewWindow) -> Result<Self, String> {
            let handle = window.hwnd().map_err(|error| error.to_string())?;
            Ok(Self(handle.0 as isize))
        }

        pub fn is_visible(&self) -> bool {
            // SAFETY: takes any value; one that is no longer a window is false.
            unsafe { IsWindowVisible(self.0 as HWND) != 0 }
        }
    }

    /// None when Windows will not say, as on the lock screen.
    pub fn sample() -> Option<Sample> {
        let mut input = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        let mut cursor = POINT { x: 0, y: 0 };

        // SAFETY: both only write to the local they are given.
        let answered =
            unsafe { GetLastInputInfo(&mut input) != 0 && GetCursorPos(&mut cursor) != 0 };
        answered.then_some(Sample {
            last_input: input.dwTime,
            cursor: (cursor.x, cursor.y),
        })
    }
}

/// Elsewhere the setting does nothing; the app only ships for Windows.
#[cfg(not(windows))]
mod system {
    use super::Sample;

    pub struct Widget;

    impl Widget {
        pub fn new(_window: &tauri::WebviewWindow) -> Result<Self, String> {
            Ok(Self)
        }

        pub fn is_visible(&self) -> bool {
            false
        }
    }

    pub fn sample() -> Option<Sample> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Feeds one sample every 100 ms and keeps the pace after each.
    struct Desk {
        cadence: Cadence,
        now: u64,
        sample: Sample,
    }

    impl Desk {
        fn new() -> Self {
            let sample = Sample {
                last_input: 1,
                cursor: (0, 0),
            };
            let mut cadence = Cadence::default();
            cadence.update(0, sample);
            Self {
                cadence,
                now: 0,
                sample,
            }
        }

        fn step(&mut self, input: bool, moved: bool) -> Pace {
            self.now += 100;
            self.sample.last_input += u32::from(input || moved);
            self.sample.cursor.0 += i32::from(moved);
            self.cadence.update(self.now, self.sample)
        }

        /// One tap every `every` samples, for `ms`.
        fn type_for(&mut self, ms: u64, every: u64) -> Vec<Pace> {
            (0..ms / 100)
                .map(|i| self.step(i % every == 0, false))
                .collect()
        }

        fn rest(&mut self, ms: u64) -> Vec<Pace> {
            (0..ms / 100).map(|_| self.step(false, false)).collect()
        }
    }

    #[test]
    fn typing_is_noticed_within_a_second() {
        assert_eq!(Desk::new().type_for(1_000, 2).last(), Some(&Pace::Typing));
    }

    #[test]
    fn a_stray_key_is_not_typing() {
        let mut desk = Desk::new();
        desk.step(true, false);
        desk.step(true, false);
        assert!(desk.rest(5_000).iter().all(|pace| *pace == Pace::Calm));
    }

    #[test]
    fn keeping_it_up_becomes_a_streak_and_slowing_down_ends_it() {
        let mut desk = Desk::new();
        let paces = desk.type_for(10_000, 1);
        assert_eq!(paces[50], Pace::Typing);
        assert_eq!(paces.last(), Some(&Pace::Streak));
        assert_eq!(desk.type_for(4_000, 5).last(), Some(&Pace::Typing));
    }

    #[test]
    fn a_pause_to_think_is_fine_and_a_longer_one_calms_down() {
        let mut desk = Desk::new();
        desk.type_for(3_000, 1);
        assert!(desk.rest(2_000).iter().all(|pace| *pace == Pace::Typing));
        assert_eq!(desk.rest(1_000).last(), Some(&Pace::Calm));
        // And it starts from scratch, rather than from the taps before.
        assert_eq!(desk.step(true, false), Pace::Calm);
    }

    #[test]
    fn the_mouse_is_not_typing() {
        let mut desk = Desk::new();
        // Moves for 300 ms, clicks twice right after, and again.
        for i in 0..100 {
            let pace = match i % 8 {
                0..=2 => desk.step(true, true),
                4 | 5 => desk.step(true, false),
                _ => desk.step(false, false),
            };
            assert_eq!(pace, Pace::Calm);
        }
    }

    #[test]
    fn paces_go_out_under_the_names_the_webview_knows() {
        let names = [Pace::Calm, Pace::Typing, Pace::Streak]
            .map(|pace| serde_json::to_string(&pace).unwrap());
        assert_eq!(names, ["\"calm\"", "\"typing\"", "\"streak\""]);
    }
}
