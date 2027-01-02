import "./ui/styles.css";

import { version } from "../package.json";
import { playChime, type ChimeName } from "./audio/chime";
import {
  INITIAL_DIALOGUE,
  allowAmbient,
  ambientTrigger,
  noteSpoken,
  speak,
} from "./core/dialogue";
import { completionNotice, formatClock, isoDay } from "./core/format";
import { miniDispatchNeedsResize, shouldSkipMiniResize } from "./core/mini-footprint";
import { RETENTION_DAYS, currentStreak, heatmap, recordSession } from "./core/history";
import { computeMood, noteWork, stretchMs, type WorkStretch } from "./core/mood";
import {
  clockMs,
  createInitialState,
  isBreak,
  reduce,
  tickEvent,
  withSettings,
} from "./core/pomodoro";
import { isQuiet, quietMinutesLeft, quietUntilFrom } from "./core/quiet";
import { withCompletedToday, preferencesUnchanged } from "./core/persist-skip";
import {
  resolveReminderConfig,
  type ReminderConfig,
} from "./core/reminder-config";
import {
  INITIAL_REMINDERS,
  accrueReminders,
  takeReminder,
} from "./core/reminders";
import {
  activeTaskText,
  addTask as addTaskToState,
  attributePomodoro,
  removeTask as removeTaskFromState,
  renameActive,
  setActive,
  toggleDone,
  type TasksState,
} from "./core/tasks";
import { Ticker } from "./core/ticker";
import {
  restoreSession,
  shouldSaveSession,
  snapshotSession,
  type SessionSnapshot,
} from "./core/session";
import { isNewer, parseVersion, updateCheckDue } from "./core/update-check";
import { storedShortcutsAfterRestore } from "./core/shortcut-register";
import { DEFAULT_SHORTCUTS, type ShortcutMap } from "./core/shortcuts";
import { TYPING_TEMPO, type TypingPace } from "./core/typing";
import type { Phase, PomodoroEvent, PomodoroSettings, PomodoroState, TimerSettings } from "./core/types";
import { applyLanguage } from "./i18n/apply";
import { systemLanguage, type Language } from "./i18n/language";
import { t } from "./i18n/strings";
import { trayMenu } from "./i18n/tray-menu";
import { catalogFor } from "./messages/catalog";
import type { Mood, Trigger, Voice } from "./messages/types";
import { clampDailyGoal } from "./dailyGoal";
import { clampDimOpacity } from "./dim";
import { desktop } from "./platform/desktop";
import { SHELL_EVENTS } from "./platform/events";
import { BASE_WIDGET_HEIGHT, BASE_WIDGET_WIDTH, clampUiScale } from "./scale";
import type { PetState } from "./sprites/characters";
import { applyThemeCss, getTheme, nextThemeId } from "./sprites/themes";
import type { SwitchId } from "./switches";
import { exportBackupJson, restoreBackupJson } from "./store/backup";
import { loadHistory, saveHistory } from "./store/history";
import { browserStore } from "./store/persistence";
import {
  defaultPreferences,
  loadPreferences,
  restorePanelDefaults,
  savePreferences,
} from "./store/preferences";
import { loadSession, saveSession } from "./store/session";
import { loadTasks, readLegacyTaskText, saveTasks } from "./store/tasks";
import { loadUpdate, saveUpdate } from "./store/update";
import { AutoDim } from "./ui/auto-dim";
import type { HistoryModel } from "./ui/history-panel";
import { Widget } from "./ui/widget";

/** How long the duck keeps celebrating after a phase completes. */
const CELEBRATION_MS = 3_200;

/** How often the mascot is offered a chance to say something unprompted. */
const AMBIENT_CHECK_MS = 60_000;

function main(): void {
  let preferences = loadPreferences(
    browserStore,
    isoDay(new Date()),
    systemLanguage(navigator.languages),
  );
  // Relabels the static markup before the first paint -- `widget.render()`
  // would get there too on its own first call, but a language other than
  // the HTML's own English defaults should never be visible even for one
  // frame while the rest of boot is still setting up.
  applyLanguage(preferences.language);
  let theme = getTheme(preferences.themeId);
  let tasks = loadTasks(browserStore);

  // One-time bridge for anyone updating from before tasks existed: the free
  // text field used to live directly in preferences. Only worth checking
  // while the task store is genuinely empty -- past that point real use has
  // already superseded whatever was there.
  if (tasks.tasks.length === 0) {
    const legacyTask = readLegacyTaskText(browserStore);
    if (legacyTask !== "") {
      tasks = renameActive(tasks, legacyTask, crypto.randomUUID());
      saveTasks(browserStore, tasks);
    }
  }

  let state: PomodoroState = {
    ...restoreSession(loadSession(browserStore), timerSettings(), Date.now()),
    task: activeTaskText(tasks),
    completedToday: preferences.completedToday,
  };
  let savedSession: SessionSnapshot | null = null;
  let update = loadUpdate(browserStore);
  let updateTriedAt = 0;

  let uiScale = preferences.uiScale;
  let appliedWindowScale: number | null = null;
  let savedPreferences = preferences;
  let savedSignature = JSON.stringify(preferences);
  let ghost = false;
  let celebrating = false;
  let celebrationTimer: ReturnType<typeof setTimeout> | null = null;
  let dialogue = INITIAL_DIALOGUE;
  let reminders = INITIAL_REMINDERS;
  let history = loadHistory(browserStore);
  // Not persisted, same as `dialogue`'s cooldown clock and `ghost` -- a
  // restart is a fair, simple place for the tiredness read to reset.
  let workStretch: WorkStretch | null = null;
  let typingPace: TypingPace = "calm";
  let watchingTyping = false;
  /** Last task active while the current focus session ran. */
  let sessionTaskId: string | null = null;
  let mood: Mood = computeMood({
    completedToday: state.completedToday,
    currentStreak: currentStreak(history.days, isoDay(new Date())),
    msSinceBreak: 0,
  });

  applyThemeCss(theme, document.documentElement);

  const widget = new Widget({
    toggle: () => dispatch({ type: "toggle" }),
    skip: () => dispatch({ type: "skip" }),
    reset: () => dispatch({ type: "reset" }),
    setTask: (task) => {
      tasks = renameActive(tasks, task, crypto.randomUUID());
      saveTasks(browserStore, tasks);
      dispatch({ type: "setTask", task });
    },
    cycleTheme: () => {
      theme = getTheme(nextThemeId(theme.id));
      preferences = { ...preferences, themeId: theme.id };
      applyThemeCss(theme, document.documentElement);
      save();
      render();
    },
    toggleSound: () => {
      preferences = { ...preferences, soundEnabled: !preferences.soundEnabled };
      save();
      chime("start");
      render();
    },
    toggleGhost: () => setGhost(!ghost),
    hide: () => {
      autoDim.pointerLeft();
      desktop.hide();
    },
    changeSettings: (settings) => applySettings(settings),
    changeScale: (scale, persist) => applyScale(scale, persist),
    changeVoice: (voice) => applyVoice(voice),
    changeLanguage: (language) => applyLanguageChange(language),
    changeReminder: (id, enabled) => {
      preferences = { ...preferences, reminders: { ...preferences.reminders, [id]: enabled } };
      save();
      render();
    },
    changeCustomReminders: (customReminders) => {
      preferences = { ...preferences, customReminders };
      reminders = INITIAL_REMINDERS;
      save();
      render();
    },
    changeShortcuts: (shortcuts) => applyShortcuts(shortcuts),
    changeQuiet: (minutes) => applyQuiet(minutes),
    changeCharacter: (id) => {
      preferences = { ...preferences, characterId: id };
      save();
      render();
      syncMiniWindowSize();
    },
    changeSwitch: (id, enabled) => applySwitch(id, enabled),
    viewAutostart: () => desktop.autostart(),
    changeAutostart: (enabled) => desktop.setAutostart(enabled),
    openDownloads: () => desktop.openDownloads(),
    changeDimOpacity: (value) => applyDimOpacity(value, true),
    changeDailyGoal: (value) => applyDailyGoal(value, true),
    addTask: (text, estimatePomodoros, section) =>
      applyTasksChange(
        addTaskToState(tasks, text, estimatePomodoros, crypto.randomUUID(), undefined, section),
      ),
    setActiveTask: (id) => applyTasksChange(setActive(tasks, id)),
    toggleTaskDone: (id) => applyTasksChange(toggleDone(tasks, id)),
    removeTask: (id) => applyTasksChange(removeTaskFromState(tasks, id)),
    restoreDefaults: () => restoreDefaults(),
    exportData: () => void exportData(),
    importData: () => void importData(),
    viewHistory: () => computeHistoryModel(),
    viewTasks: () => ({ tasks: tasks.tasks, activeId: tasks.activeId }),
  });

  const ticker = new Ticker((elapsedMs) => dispatch(tickEvent(state, elapsedMs)));
  const autoDim = new AutoDim(widget.frame);

  function timerSettings(): TimerSettings {
    return { ...preferences.settings, flow: preferences.flowMode };
  }

  function dispatch(event: PomodoroEvent): void {
    if (rollOverDay()) {
      // completedToday just reset to 0; a mood computed off yesterday's
      // tally (e.g. weary from finishing a heavy day) would otherwise bleed
      // into the fresh one until the next unrelated refresh.
      refreshMood();
    }

    const wasRunning = state.status === "running";
    // The phase the elapsed time belongs to, which a completing tick changes.
    const phaseBefore = state.phase;
    const clockLengthBefore = formatClock(clockMs(state)).length;
    const transition = reduce(state, event, timerSettings());
    state = transition.state;

    if (event.type === "tick" && wasRunning && phaseBefore === "focus") {
      workStretch = noteWork(workStretch, Date.now());
    }

    let spoke = true;
    if (transition.completed) {
      announce(transition.completed, event.type === "skip");

      if (transition.completed === "focus") {
        history = recordSession(
          history,
          isoDay(new Date()),
          Math.round((transition.focusedMs ?? 0) / 60_000),
        );
        saveHistory(browserStore, history);
        widget.refreshHistory();

        tasks = attributePomodoro(tasks, sessionTaskId);
        sessionTaskId = null;
        saveTasks(browserStore, tasks);
        widget.refreshTasks();
      } else {
        // A completed break, not a skipped one -- this is the "real break"
        // the weary read is timed from.
        workStretch = null;
      }

      refreshMood();
      say(transition.completed === "focus" ? "focusDone" : "breakDone");
    } else if (!wasRunning && state.status === "running") {
      chime("start");
      say(isBreak(state.phase) ? "breakStart" : "focusStart");
    } else if (wasRunning && state.status === "paused") {
      say("paused");
    } else {
      spoke = false;
    }

    if (event.type === "skip" || event.type === "reset") {
      sessionTaskId = null;
    }
    if (state.status === "running" && state.phase === "focus" && tasks.activeId !== null) {
      sessionTaskId = tasks.activeId;
    }

    if (event.type === "tick" && wasRunning) {
      trackReminders(event.elapsedMs, phaseBefore, spoke);
    }

    if (state.status === "running") {
      ticker.start();
    } else {
      ticker.stop();
    }

    autoDim.setEnabled(state.status === "running" && preferences.dimOpacity > 0);
    keepSession();
    save();
    render();
    if (
      preferences.miniMode &&
      miniDispatchNeedsResize(
        transition.completed,
        clockLengthBefore,
        formatClock(clockMs(state)).length,
      )
    ) {
      syncMiniWindowSize();
    }
  }

  /** The one way anything makes a sound, so quiet and the sound switch always hold. */
  function chime(name: ChimeName): void {
    if (preferences.soundEnabled && !isQuiet(preferences.quietUntil, Date.now())) {
      playChime(name);
    }
  }

  function announce(phase: Phase, byHand: boolean): void {
    // Quiet is for calls and screen shares, where a system notification is as
    // unwelcome as a sound. The celebration below still marks the moment. And
    // whoever just ended a Flow session needs no notification to find out.
    if (!byHand && !isQuiet(preferences.quietUntil, Date.now())) {
      const notice = completionNotice(phase, preferences.language);
      desktop.notify(notice.title, notice.body);
    }
    chime(phase === "focus" ? "focusDone" : "breakDone");

    celebrating = true;
    if (celebrationTimer !== null) {
      clearTimeout(celebrationTimer);
    }
    celebrationTimer = setTimeout(() => {
      celebrating = false;
      render();
    }, CELEBRATION_MS);
  }

  /**
   * Offers the mascot a chance to speak. It may well decline — the cooldown
   * and the chosen voice both live in the selector, not here.
   */
  function say(trigger: Trigger): void {
    const now = Date.now();
    if (isQuiet(preferences.quietUntil, now)) {
      return;
    }

    const result = speak(
      dialogue,
      {
        trigger,
        voice: preferences.voice,
        now,
        completedToday: state.completedToday,
        hour: new Date(now).getHours(),
        mood,
      },
      catalogFor(preferences.language),
    );

    dialogue = result.state;

    if (result.line) {
      utter(result.line.text, now);
    }
  }

  /**
   * Banks a slice of session time and delivers whatever it made due.
   *
   * Driven by the ticker rather than the once-a-minute loop, because only the
   * ticker knows how much of an interval was actually spent running and in
   * which phase. A poll would have to attribute a whole minute to whatever
   * the state happened to be when it woke up.
   */
  let cachedReminderConfig: ReminderConfig | null = null;

  function getReminderConfig(): ReminderConfig {
    const resolved = resolveReminderConfig(cachedReminderConfig, {
      reminders: preferences.reminders,
      customReminders: preferences.customReminders,
      language: preferences.language,
    });
    cachedReminderConfig = resolved.config;
    return resolved.config;
  }

  function trackReminders(elapsedMs: number, phase: Phase, alreadySpoke: boolean): void {
    const now = Date.now();
    const { enabled, allReminders } = getReminderConfig();
    const check = { phase, enabled };
    const delivering =
      preferences.voice !== "off" && !isQuiet(preferences.quietUntil, now);

    reminders = accrueReminders(reminders, elapsedMs, { ...check, delivering }, allReminders);

    // A phase that just ended already has something to say. Skipping leaves
    // the pack's bank alone, so it comes back a quarter of a second later.
    if (!delivering || alreadySpoke) {
      return;
    }

    const due = takeReminder(reminders, check, allReminders);
    if (due) {
      reminders = due.state;
      utter(due.line, now);
    }
  }

  /** The one way anything reaches the bubble, whoever chose the words. */
  function utter(message: string, now: number): void {
    widget.say(message);
    dialogue = noteSpoken(dialogue, now);
    // No point talking to a widget faded down to 42%.
    autoDim.wake();
  }

  function applyQuiet(minutes: number): void {
    const now = Date.now();
    preferences = { ...preferences, quietUntil: quietUntilFrom(minutes, now) };
    save();

    if (minutes > 0) {
      widget.hush();
    }

    render();
  }

  function applyVoice(voice: Voice): void {
    preferences = { ...preferences, voice };
    save();
    render();

    if (voice === "off") {
      widget.hush();
      return;
    }

    // Demonstrate the choice instead of leaving them to guess what it sounds
    // like; clearing the cooldown is what makes the sample land right away.
    dialogue = allowAmbient(dialogue);
    say("idle");
  }

  /**
   * Swaps every piece of chrome, dialogue and reminder text over in one go.
   * `render()` carries the new language into the widget model, which is what
   * actually relabels static markup and any panel currently open -- this
   * only owns the preference and, same as a fresh voice, a spoken sample so
   * the choice is heard, not just read.
   */
  function applyLanguageChange(language: Language): void {
    preferences = { ...preferences, language };
    save();
    render();

    if (preferences.voice === "off") {
      return;
    }

    dialogue = allowAmbient(dialogue);
    say("idle");
  }

  /**
   * How opaque the widget goes once auto-fade kicks in. 0 does not mean "fade
   * to invisible" -- it means auto-fade never engages, mirroring how 0
   * minutes of quiet means "not silenced" rather than "silenced forever".
   */
  function applyDimOpacity(value: number, persist: boolean): void {
    const dimOpacity = clampDimOpacity(value);
    document.documentElement.style.setProperty("--dim-opacity", String(dimOpacity));
    autoDim.setEnabled(state.status === "running" && dimOpacity > 0);

    if (persist) {
      preferences = { ...preferences, dimOpacity };
      save();
    }

    render();
  }

  function applyDailyGoal(value: number, persist: boolean): void {
    if (persist) {
      preferences = { ...preferences, dailyGoal: clampDailyGoal(value) };
      save();
    }

    render();
  }

  /**
   * Every task-panel action funnels through here: persist the checklist,
   * keep the main task field in step in case a different task just became
   * active (or none did), and refresh the panel if it's open to see it.
   * `refreshTasks` reads `tasks` live rather than a cached copy, so unlike
   * the widget's own settings/history panels, the order of these three
   * calls relative to each other genuinely does not matter.
   */
  function applyTasksChange(next: TasksState): void {
    tasks = next;
    saveTasks(browserStore, tasks);
    dispatch({ type: "setTask", task: activeTaskText(tasks) });
    widget.refreshTasks();
    syncMiniWindowSize();
  }

  /**
   * Puts everything the settings panel controls back to shipped values.
   *
   * The button lives at the bottom of a panel that now covers durations, size,
   * voice, reminders and quiet, so resetting only the durations would make the
   * label a lie. The theme and the day's tally are not in that panel, and are
   * deliberately left alone.
   */
  function restoreDefaults(): void {
    const shipped = defaultPreferences(preferences.day);
    const previousShortcuts = preferences.shortcuts;

    preferences = restorePanelDefaults(preferences, shipped);

    state = withSettings(state, timerSettings());
    reminders = INITIAL_REMINDERS;
    applyScale(shipped.uiScale, true);
    applyMiniMode(shipped.miniMode);
    applyDimOpacity(shipped.dimOpacity, true);
    applyDailyGoal(shipped.dailyGoal, true);
    // Keep #5's best-effort OS register (a conflict must not abort Restore
    // Defaults). If the invoke itself fails, the native shell rolled back —
    // put stored shortcuts back so the UI matches the OS.
    void desktop.updateShortcuts(shipped.shortcuts, { bestEffort: true }).then((res) => {
      if (!res.success) {
        preferences = {
          ...preferences,
          shortcuts: storedShortcutsAfterRestore(previousShortcuts, shipped.shortcuts, res.success),
        };
        save();
        render();
      }
    });
  }

  async function applyShortcuts(
    shortcuts: ShortcutMap,
  ): Promise<{ success: boolean; error?: string }> {
    const res = await desktop.updateShortcuts(shortcuts);
    if (res.success) {
      preferences = { ...preferences, shortcuts };
      save();
      render();
    }
    return res;
  }

  function reportBackup(message: string, failed: boolean): void {
    if (!widget.showBackupStatus(message, failed)) {
      utter(message, Date.now());
    }
  }

  async function exportData(): Promise<void> {
    const jsonStr = exportBackupJson(browserStore, preferences.day, preferences.language);
    const result = await desktop.exportBackup(jsonStr);
    if (result === "cancelled") {
      return;
    }

    const failed = result === "failed";
    const key = failed ? "settings.exportFailed" : "settings.exportSuccess";
    reportBackup(t(key, preferences.language), failed);
  }

  async function importData(): Promise<void> {
    const file = await desktop.importBackup();
    if (file.status === "cancelled") {
      return;
    }
    if (file.status === "failed") {
      reportBackup(t("backup.importError", preferences.language), true);
      return;
    }

    const today = isoDay(new Date());
    const result = restoreBackupJson(browserStore, file.content, today, preferences.language);

    if (result.success) {
      ticker.stop();
      if (celebrationTimer !== null) {
        clearTimeout(celebrationTimer);
        celebrationTimer = null;
      }
      celebrating = false;
      dialogue = INITIAL_DIALOGUE;
      reminders = INITIAL_REMINDERS;
      workStretch = null;
      sessionTaskId = null;

      history = loadHistory(browserStore);
      tasks = loadTasks(browserStore);
      preferences = loadPreferences(browserStore, today, preferences.language);
      savedPreferences = preferences;
      savedSignature = JSON.stringify(preferences);
      state = createInitialState(timerSettings(), {
        task: activeTaskText(tasks),
        completedToday: preferences.completedToday,
      });
      refreshMood();
      theme = getTheme(preferences.themeId);
      applyThemeCss(theme, document.documentElement);
      applyScale(preferences.uiScale, false, !preferences.miniMode);
      applyMiniMode(preferences.miniMode);
      applyDimOpacity(preferences.dimOpacity, false);
      applyDailyGoal(preferences.dailyGoal, false);
      applyTasksChange(tasks);
      widget.refreshHistory();
      void desktop.updateShortcuts(preferences.shortcuts, { bestEffort: true });
      render();
      reportBackup(t("settings.importSuccess", preferences.language), false);
    } else {
      reportBackup(result.error ?? t("backup.importError", preferences.language), true);
    }
  }

  function applySwitch(id: SwitchId, enabled: boolean): void {
    // These two also change what the window has to make room for.
    if (id === "miniMode") {
      applyMiniMode(enabled);
      return;
    }
    if (id === "taskChecklist") {
      applyTaskChecklist(enabled);
      return;
    }

    preferences = { ...preferences, [id]: enabled };
    state = withSettings(state, timerSettings());
    save();
    render();
  }

  function applySettings(settings: PomodoroSettings): void {
    preferences = { ...preferences, settings };
    state = withSettings(state, timerSettings());
    save();
    render();
    syncMiniWindowSize();
  }

  /**
   * Scales the widget. The webview zooms its layout and the shell resizes the
   * window by the same factor, so the two never disagree. A drag in progress
   * passes `persist: false` to keep it out of storage until it settles.
   *
   * `resizeWindow: false` is for boot only, when mini mode is about to
   * resize the window again a moment later anyway: doing it here first would
   * make that second resize centre itself on this call's full-size box
   * instead of the mini frame the window was actually left at.
   */
  function applyScale(scale: number, persist: boolean, resizeWindow = true): void {
    uiScale = clampUiScale(scale);
    document.documentElement.style.setProperty("--ui-scale", String(uiScale));

    if (persist) {
      preferences = { ...preferences, uiScale };
      save();
    }

    render();

    if (resizeWindow && uiScale !== appliedWindowScale) {
      appliedWindowScale = uiScale;
      if (preferences.miniMode) {
        // Keep lastMiniSize in lockstep with applyScale's mini resize so a
        // later syncMiniWindowSize does not fire a duplicate IPC.
        syncMiniWindowSize(true);
      } else {
        desktop.setScale(uiScale);
      }
    }
  }

  function setGhost(enabled: boolean): void {
    ghost = enabled;
    desktop.setClickThrough(enabled);
    if (enabled) {
      autoDim.pointerLeft();
    }
    render();
  }

  /**
   * Shrinks the frame down to just the mascot and the clock, or brings the
   * full card back — both through `resizeKeepCenter`, so the mascot's
   * on-screen position never jumps in either direction. `desktop.setScale`
   * was tried for leaving and rejected: it only resizes from the window's
   * top-left, so growing back out from a small mini frame drags the whole
   * widget down-right by roughly half the size difference every time.
   *
   * The two directions still are not symmetric in how they get their target
   * size. Entering measures the DOM after the mode switch has reflowed it,
   * because the mini layout's footprint depends on the current character's
   * sprite size and the clock's rendered text width — neither of which this
   * file has any business computing by formula. Leaving uses
   * `BASE_WIDGET_WIDTH`/`HEIGHT` times `uiScale` instead of measuring: right
   * after the switch the OS window is still the small one until the resize
   * call this function is about to make actually lands, so a measurement
   * taken now would read that still-small viewport and lock the window at
   * whatever full mode could be squeezed into rather than its real size.
   */
  let lastMiniSize: { width: number; height: number } | null = null;

  function syncMiniWindowSize(force = false): void {
    if (!preferences.miniMode) {
      lastMiniSize = null;
      return;
    }

    const size = widget.measureFrame();
    if (shouldSkipMiniResize(lastMiniSize, size, force)) {
      return;
    }

    lastMiniSize = size;
    desktop.resizeKeepCenter(size.width, size.height);
  }

  function applyMiniMode(enabled: boolean): void {
    preferences = { ...preferences, miniMode: enabled };
    save();
    render();

    if (enabled) {
      // A shortcut or the tray can flip this while settings/history is
      // still open from before; mini mode has nowhere to put either panel,
      // and its hover-revealed titlebar sits above them anyway.
      widget.closePanels();
      syncMiniWindowSize(true);
    } else {
      lastMiniSize = null;
      desktop.resizeKeepCenter(BASE_WIDGET_WIDTH * uiScale, BASE_WIDGET_HEIGHT * uiScale);
    }
  }

  /**
   * The floating checklist only has a footprint while mini mode is already
   * on -- `render()` is what actually shows or hides it (off `preferences`,
   * same as everything else in the model), so this only owes the shell a
   * fresh `resize_keep_center` when that footprint could have just changed
   * on screen. Toggling it while still in full mode has nothing to resize:
   * `applyMiniMode` measures the current preference the next time mini mode
   * is entered.
   */
  function applyTaskChecklist(enabled: boolean): void {
    preferences = { ...preferences, taskChecklist: enabled };
    save();
    render();
    syncMiniWindowSize(true);
  }

  /**
   * Keeps the daily tally honest when the widget is left up overnight.
   * Returns whether the day actually turned, since the caller then owes the
   * screen a repaint.
   */
  function rollOverDay(): boolean {
    const today = isoDay(new Date());
    if (today === preferences.day) {
      return false;
    }

    preferences = { ...preferences, day: today, completedToday: 0 };
    state = { ...state, completedToday: 0 };
    return true;
  }

  function petState(): PetState {
    if (celebrating) {
      return "celebrate";
    }
    if (state.status === "running") {
      return isBreak(state.phase) ? "rest" : "focus";
    }
    // With no session running it works along with whoever is typing. During a
    // break it keeps resting: cheering on the typing would be the wrong nudge.
    if (typingPace !== "calm") {
      return "focus";
    }
    if (state.status === "paused") {
      return "sleepy";
    }

    // A weary mascot borrows the sleepy state's animations rather than
    // needing tired-specific art: idle already has nothing scheduled, so
    // "sitting there worn out" and "sitting there waiting" read the same.
    return mood === "weary" ? "sleepy" : "idle";
  }

  /**
   * Recomputes `mood` from the day's tally, the streak and how long work has
   * gone on without a real break. Not run on every tick -- `currentStreak` walks
   * up to a year of history, the same cost the heatmap avoids paying behind
   * a closed panel. Called only at points the inputs can actually have
   * moved: a phase completing, and the periodic ambient check for the one
   * input that drifts on its own, time.
   */
  function refreshMood(): void {
    mood = computeMood({
      completedToday: state.completedToday,
      currentStreak: currentStreak(history.days, isoDay(new Date())),
      msSinceBreak: stretchMs(workStretch, Date.now()),
    });
  }

  /** The version to offer, if the last answer was newer than this one. */
  function newVersion(): string | null {
    return preferences.updateCheck && isNewer(update.latest, version) ? update.latest : null;
  }

  async function checkForUpdate(now: number): Promise<void> {
    if (!preferences.updateCheck || !updateCheckDue(update, updateTriedAt, now)) {
      return;
    }

    updateTriedAt = now;
    const latest = parseVersion(await desktop.latestRelease());
    if (latest === null) {
      return;
    }

    update = { ...update, checkedAt: now, latest };
    saveUpdate(browserStore, update);
    render();
  }

  /**
   * Has the mascot bring up a new version, once. It waits for a moment with no
   * session running and no vow of silence, and leaves a silenced mascot alone:
   * the dot on the gear is there either way. Returns whether it spoke.
   */
  function announceUpdate(now: number): boolean {
    const latest = newVersion();
    if (
      latest === null ||
      latest === update.announced ||
      state.status === "running" ||
      preferences.voice === "off" ||
      isQuiet(preferences.quietUntil, now)
    ) {
      return false;
    }

    update = { ...update, announced: latest };
    saveUpdate(browserStore, update);
    utter(t("update.announce", preferences.language).replace("{version}", latest), now);
    return true;
  }

  /**
   * A snapshot for the history panel. Computed on demand rather than kept in
   * `WidgetModel` — the heatmap is 371 cells and a streak walk, and nothing
   * needs that behind a closed panel four times a second.
   */
  function computeHistoryModel(): HistoryModel {
    const today = isoDay(new Date());

    return {
      streak: currentStreak(history.days, today),
      bestStreak: history.bestStreak,
      totalSessions: history.totalSessions,
      bestDayCount: history.bestDayCount,
      todayMinutes: history.minutes[today] ?? 0,
      bestWeekCount: history.bestWeekCount,
      cells: heatmap(history.days, today, RETENTION_DAYS, history.minutes),
    };
  }

  /** Leaves the timer on disk, so closing the app does not lose the session. */
  function keepSession(): void {
    const now = Date.now();
    if (shouldSaveSession(savedSession, state, now)) {
      savedSession = snapshotSession(state, now);
      saveSession(browserStore, savedSession);
    }
  }

  function save(): void {
    preferences = withCompletedToday(preferences, state.completedToday);

    if (preferencesUnchanged(preferences, savedPreferences)) {
      return;
    }

    // `save` runs on every tick — four times a second for hours. Comparing
    // first keeps that from becoming four synchronous disk writes a second.
    const signature = JSON.stringify(preferences);
    savedPreferences = preferences;
    if (signature === savedSignature) {
      return;
    }

    savedSignature = signature;
    savePreferences(browserStore, preferences);
  }

  let trayLanguage: Language | null = null;
  let trayShortcuts: ShortcutMap | null = null;

  /**
   * Keeps the tray menu in step with the language and hotkeys. Hangs off
   * `render()` so no path that changes either can forget it; comparing
   * references keeps the unchanged case free.
   */
  function syncTray(): void {
    const { language, shortcuts } = preferences;
    if (language === trayLanguage && shortcuts === trayShortcuts) {
      return;
    }

    trayLanguage = language;
    trayShortcuts = shortcuts;
    desktop.updateTray(trayMenu(language, shortcuts));
  }

  /**
   * Starts and stops the shell's watcher with its switch. Hangs off `render()`
   * for the same reason as the tray: a reset or an import can flip it too.
   */
  function syncTypingWatch(): void {
    if (preferences.typingReaction === watchingTyping) {
      return;
    }

    watchingTyping = preferences.typingReaction;
    typingPace = "calm";
    desktop.watchTyping(watchingTyping);
  }

  function render(): void {
    syncTray();
    syncTypingWatch();
    const pet = petState();
    widget.render({
      ...preferences,
      state,
      theme,
      petState: pet,
      petTempo: pet === "focus" ? TYPING_TEMPO[typingPace] : 1,
      ghost,
      // A resize drag moves this long before it is worth storing.
      uiScale,
      quietMinutesLeft: quietMinutesLeft(preferences.quietUntil, Date.now()),
      newVersion: newVersion(),
    });
  }

  /**
   * Unprompted chatter, and the only way the widget notices you were gone:
   * a gap far larger than the interval means the machine slept or locked.
   * What to make of that lives in `core/dialogue`; this only supplies facts.
   *
   * Reminders are deliberately not here. They are measured off the ticker,
   * which knows how much of a stretch was really spent working.
   */
  function ambient(lastCheckAt: number): void {
    const now = Date.now();

    // An idle widget dispatches nothing, so without this the tally on screen
    // — and the tally the mascot talks about — would still be yesterday's.
    if (rollOverDay()) {
      save();
      render();
    }

    expireQuiet(now);
    // Keeps a paused or idle timer's snapshot current. Nothing dispatches
    // then, and its age is what tells a restart from another sitting.
    keepSession();

    // Resting has nothing else forcing a repaint the way a dispatch or a
    // rollover already does -- an idle widget nobody touches would otherwise
    // be rested while still drawing the weary pose.
    refreshMood();
    render();

    const trigger = ambientTrigger({
      sinceLastCheckMs: now - lastCheckAt,
      running: state.status === "running",
      roll: Math.random(),
    });

    // Asked here, its answer is brought up on the next round at the earliest.
    void checkForUpdate(now);

    if (!announceUpdate(now) && trigger) {
      say(trigger);
    }

    setTimeout(() => ambient(now), AMBIENT_CHECK_MS);
  }

  /**
   * Keeps the quiet countdown moving, and clears it once it runs out.
   *
   * Leaving a spent timestamp behind would repaint the widget every minute
   * for the rest of the session, and a clock later corrected backwards would
   * walk straight back into a vow of silence nobody took.
   */
  function expireQuiet(now: number): void {
    if (preferences.quietUntil === 0) {
      return;
    }

    if (isQuiet(preferences.quietUntil, now)) {
      render();
      return;
    }

    preferences = { ...preferences, quietUntil: 0 };
    save();
    render();
  }

  desktop.on(SHELL_EVENTS.toggle, () => dispatch({ type: "toggle" }));
  desktop.on(SHELL_EVENTS.skip, () => dispatch({ type: "skip" }));
  desktop.on(SHELL_EVENTS.reset, () => dispatch({ type: "reset" }));
  desktop.on(SHELL_EVENTS.ghost, () => setGhost(!ghost));
  desktop.on(SHELL_EVENTS.mini, () => applyMiniMode(!preferences.miniMode));

  desktop.onTyping((pace) => {
    // One last report can still be on its way when the switch goes off.
    if (watchingTyping) {
      typingPace = pace;
      render();
    }
  });

  // A widget with no chrome has nothing useful behind a right click.
  document.addEventListener("contextmenu", (event) => event.preventDefault());

  widget.start();
  // The restored timer replaces the snapshot it came from right away, so a
  // break that already had the time away taken off never loses it twice.
  keepSession();
  if (JSON.stringify(preferences.shortcuts) !== JSON.stringify(DEFAULT_SHORTCUTS)) {
    void desktop.updateShortcuts(preferences.shortcuts, { bestEffort: true });
  }
  // Restores the size the widget was left at, window included -- unless
  // mini mode is about to override it right below. The native window
  // already restored its own last position *and size* on its own (see
  // `lib.rs`), so when mini mode was saved on, skipping the resize here
  // leaves that correct starting box alone for `applyMiniMode` to centre
  // around, instead of overwriting it with the full-size box first.
  applyScale(uiScale, false, !preferences.miniMode);
  applyDimOpacity(preferences.dimOpacity, false);

  if (preferences.miniMode) {
    applyMiniMode(true);
  }

  // Taken now rather than inside the callback: read a minute from now it
  // would be the same instant the tick reports, so the first tick would
  // measure nothing and every reminder would lose its opening minute.
  const openedAt = Date.now();
  setTimeout(() => ambient(openedAt), AMBIENT_CHECK_MS);
}

main();
