// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import html from "../index.html?raw";
import { DEFAULT_SHORTCUTS } from "../src/core/shortcuts";
import { TYPING_TEMPO, type TypingPace } from "../src/core/typing";
import type { DesktopBridge } from "../src/platform/desktop";
import { SHELL_EVENTS, type ShellEvent } from "../src/platform/events";
import type { PetCanvas } from "../src/ui/pet-canvas";

/**
 * Boots the whole app -- `main.ts` on the real `index.html` -- with only the
 * desktop shell, the sound and the canvas replaced. The pure modules have
 * tests of their own; these cover the wiring between them, which is where a
 * rule that works on its own can still fail to reach the screen or the disk.
 */

const PREFIX = "pixel-pomodoro-pet:";
const NOW = new Date("2026-12-15T10:00:00").getTime();
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const body = html.slice(html.indexOf("<body>") + 6, html.indexOf("<script"));

const playChime = vi.fn();
const shellHandlers = new Map<ShellEvent, () => void>();
let reportTyping: (pace: TypingPace) => void = () => {};
const desktop = {
  available: true,
  on: vi.fn((event: ShellEvent, handler: () => void) => void shellHandlers.set(event, handler)),
  onTyping: vi.fn((handler: (pace: TypingPace) => void) => void (reportTyping = handler)),
  watchTyping: vi.fn(),
  setClickThrough: vi.fn(),
  setScale: vi.fn(),
  resizeKeepCenter: vi.fn(),
  updateShortcuts: vi.fn<DesktopBridge["updateShortcuts"]>(),
  updateTray: vi.fn<DesktopBridge["updateTray"]>(),
  autostart: vi.fn<DesktopBridge["autostart"]>(),
  setAutostart: vi.fn<DesktopBridge["setAutostart"]>(),
  latestRelease: vi.fn<DesktopBridge["latestRelease"]>(),
  openDownloads: vi.fn(),
  notify: vi.fn(),
  hide: vi.fn(),
  exportBackup: vi.fn<DesktopBridge["exportBackup"]>(),
  importBackup: vi.fn<DesktopBridge["importBackup"]>(),
} satisfies DesktopBridge;

vi.mock("../src/platform/desktop", () => ({ desktop }));
vi.mock("../src/audio/chime", () => ({ playChime }));

/** One-minute phases that wait to be started, so a test can walk the cycle. */
const SHORT = {
  settings: {
    focusMinutes: 1,
    shortBreakMinutes: 1,
    longBreakMinutes: 1,
    roundsPerCycle: 4,
    autoStartBreaks: false,
    autoStartFocus: false,
  },
};

const TASK = {
  id: "a",
  text: "fix login bug",
  section: "",
  estimatePomodoros: 0,
  completedPomodoros: 0,
  done: false,
  createdAt: "2026-12-15",
};

/** Opens the app. Leaves storage alone, so calling it twice is a restart. */
async function boot(seed: Record<string, unknown> = {}): Promise<void> {
  for (const [key, value] of Object.entries(seed)) {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  }

  // Dropping the timers of the previous run also rewinds the fake clock.
  const now = Date.now();
  vi.clearAllTimers();
  vi.setSystemTime(now);
  vi.resetModules();
  document.body.innerHTML = body;
  await import("../src/main");
}

function stored<T = Record<string, any>>(key: string): T {
  return JSON.parse(localStorage.getItem(PREFIX + key) ?? "null") as T;
}

function $<T extends HTMLElement = HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) {
    throw new Error(`nothing matches ${selector}`);
  }
  return found;
}

const click = (selector: string): void => $(selector).click();
const text = (selector: string): string => $(selector).textContent?.trim() ?? "";
const openSettings = (): void => click('.titlebar [data-action="settings"]');

/** Answers the question a {@link ConfirmButton} asks. */
function confirm(selector: string): void {
  click(selector);
  vi.advanceTimersByTime(500);
  click(selector);
}

const minutes = (count: number) => vi.advanceTimersByTimeAsync(count * MINUTE);

/** The clock jumps and the timers only notice after, as when a machine sleeps. */
function sleep(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
  vi.advanceTimersByTime(MINUTE);
}

beforeEach(() => {
  localStorage.clear();
  shellHandlers.clear();
  vi.clearAllMocks();
  vi.useFakeTimers({ now: NOW });
  desktop.updateShortcuts.mockResolvedValue({ success: true });
  desktop.latestRelease.mockResolvedValue(null);
  desktop.autostart.mockResolvedValue(false);

  const context = { clearRect() {}, fillRect() {} } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a focus session", () => {
  it("is recorded, announced and heard when it runs out", async () => {
    await boot({ preferences: SHORT });
    click("#toggle");
    vi.advanceTimersByTime(MINUTE + SECOND);

    expect(stored("history")).toMatchObject({ totalSessions: 1, days: { "2026-12-15": 1 } });
    expect(stored("preferences")["completedToday"]).toBe(1);
    expect(desktop.notify).toHaveBeenCalledTimes(1);
    expect(playChime.mock.calls).toEqual([["start"], ["focusDone"]]);
    expect(text("#path")).toBe("~/break");
  });

  it("earns nothing when skipped", async () => {
    await boot({ preferences: SHORT });
    click("#toggle");
    click('[data-action="skip"]');

    expect(stored("history")).toBeNull();
    expect(desktop.notify).not.toHaveBeenCalled();
    expect(text("#path")).toBe("~/break");
  });

  it("pauses when the machine sleeps, without counting", async () => {
    await boot();
    click("#toggle");
    vi.advanceTimersByTime(5 * MINUTE);
    sleep(8 * HOUR);

    expect(text("#toggle")).toBe("RESUME");
    expect($("#progress").style.width).toBe("20.0%");
    expect(stored("history")).toBeNull();
  });

  it("credits a task ticked off before the bell", async () => {
    await boot({ preferences: SHORT, tasks: { tasks: [TASK], activeId: "a" } });
    click("#toggle");
    vi.advanceTimersByTime(30 * SECOND);
    click('.task-row [data-action="tasks"]');
    click("#task-list .task-item__done");
    vi.advanceTimersByTime(MINUTE);

    expect(stored("tasks")["tasks"][0]).toMatchObject({ done: true, completedPomodoros: 1 });
  });

  it("does not credit a task from a session that was reset", async () => {
    await boot({ preferences: SHORT, tasks: { tasks: [TASK], activeId: "a" } });
    click("#toggle");
    vi.advanceTimersByTime(30 * SECOND);
    click('.task-row [data-action="tasks"]');
    click("#task-list .task-item__done");
    click('[data-action="reset"]');
    click("#toggle");
    vi.advanceTimersByTime(MINUTE + SECOND);

    expect(stored("history")["totalSessions"]).toBe(1);
    expect(stored("tasks")["tasks"][0]["completedPomodoros"]).toBe(0);
  });
});

describe("auto-fade", () => {
  it("fades a running widget and comes back when the session pauses", async () => {
    await boot();
    click("#toggle");
    vi.advanceTimersByTime(7 * SECOND);
    expect($("#frame").classList.contains("is-dimmed")).toBe(true);

    click("#toggle");
    expect($("#frame").classList.contains("is-dimmed")).toBe(false);
  });
});

describe("the language", () => {
  const speak = (...tags: string[]): void =>
    void vi.spyOn(navigator, "languages", "get").mockReturnValue(tags);

  it("is the system's on a first run", async () => {
    speak("es-PE", "en-US");
    await boot();

    expect([...document.querySelectorAll(".controls .btn")].map((b) => b.textContent)).toEqual([
      "INICIAR",
      "SALTAR",
      "REINICIAR",
    ]);
    expect(document.documentElement.lang).toBe("es");
    expect(desktop.updateTray.mock.lastCall?.[0].quit.text).toBe("Salir");
  });

  it("is the one picked in settings from then on", async () => {
    speak("es-PE");
    await boot({ preferences: { language: "en" } });

    expect(text("#toggle")).toBe("START");
  });

  it.each([
    ["preferences without a language", { preferences: { dailyGoal: 6 } }],
    ["nothing but tasks", { tasks: { tasks: [TASK] } }],
  ])("does not change when an imported backup has %s", async (_, content) => {
    speak("es-PE");
    await boot();
    openSettings();
    desktop.importBackup.mockResolvedValue({ status: "read", content: JSON.stringify(content) });
    confirm('[data-action="import-data"]');
    await vi.advanceTimersByTimeAsync(0);

    expect(text("#toggle")).toBe("INICIAR");
    expect(text("#set-backup-status")).toBe("¡Datos importados correctamente!");
  });

  it("goes into the backup even before any setting was saved", async () => {
    speak("es-PE");
    await boot();
    openSettings();
    desktop.exportBackup.mockResolvedValue("saved");
    click('[data-action="export-data"]');

    expect(stored("preferences")).toBeNull();
    const backup = JSON.parse(desktop.exportBackup.mock.lastCall?.[0] ?? "null");
    expect(backup.preferences.language).toBe("es");
  });
});

describe("quiet", () => {
  it("holds back every sound and notification until it runs out", async () => {
    await boot({ preferences: { ...SHORT, quietUntil: NOW + 30 * MINUTE } });
    click("#toggle");
    vi.advanceTimersByTime(MINUTE + SECOND);

    expect(stored("history")["totalSessions"]).toBe(1);
    expect(playChime).not.toHaveBeenCalled();
    expect(desktop.notify).not.toHaveBeenCalled();

    vi.advanceTimersByTime(30 * MINUTE);
    click("#toggle");
    expect(playChime).toHaveBeenCalledWith("start");
  });
});

describe("a restart", () => {
  it("brings a focus session back paused where it was", async () => {
    await boot();
    click("#toggle");
    vi.advanceTimersByTime(12 * MINUTE + 30 * SECOND);

    vi.setSystemTime(Date.now() + HOUR);
    await boot();

    expect(text("#toggle")).toBe("RESUME");
    expect($("#progress").style.width).toBe("50.0%");
  });

  it("takes the time away off a break once, however often it is reopened", async () => {
    await boot();
    click("#toggle");
    vi.advanceTimersByTime(26 * MINUTE);

    vi.setSystemTime(Date.now() + MINUTE);
    await boot();
    // One minute taken, one minute away, out of five.
    expect(parseFloat($("#progress").style.width)).toBeCloseTo(40, 0);

    vi.setSystemTime(Date.now() + MINUTE);
    await boot();
    expect(text("#path")).toBe("~/break");
    expect(parseFloat($("#progress").style.width)).toBeCloseTo(40, 0);
  });

  it("keeps a session paused for hours, as long as the app was open", async () => {
    await boot();
    click("#toggle");
    vi.advanceTimersByTime(5 * MINUTE);
    click("#toggle");
    sleep(9 * HOUR);
    await boot();

    expect(text("#toggle")).toBe("RESUME");
  });
});

describe("a restart much later", () => {
  it("starts a fresh cycle", async () => {
    await boot();
    click("#toggle");
    vi.advanceTimersByTime(5 * MINUTE);
    vi.setSystemTime(Date.now() + 9 * HOUR);
    await boot();

    expect(text("#toggle")).toBe("START");
    expect($("#progress").style.width).toBe("0.0%");
  });
});

describe("a new day", () => {
  it("clears the tally on an idle widget, but not the history", async () => {
    await boot({ preferences: SHORT });
    click("#toggle");
    vi.advanceTimersByTime(MINUTE + SECOND);
    expect(text("#tally")).toBe("1 today");

    sleep(15 * HOUR);

    expect(text("#tally")).toBe("0 today");
    expect(stored("preferences")).toMatchObject({ day: "2026-12-16", completedToday: 0 });
    expect(stored("history")["totalSessions"]).toBe(1);
  });
});

describe("the task list", () => {
  it("never shows a tick it did not save", async () => {
    await boot({ tasks: { tasks: [TASK, { ...TASK, id: "b" }], activeId: null } });
    click('.task-row [data-action="tasks"]');
    click("#task-list .task-item__done");
    click("#task-list .task-item__done");

    const onScreen = [...document.querySelectorAll<HTMLInputElement>("#task-list .task-item__done")];
    expect(onScreen.map((box) => box.checked)).toEqual([false, true]);
    expect(stored("tasks")["tasks"].map((task: typeof TASK) => task.done)).toEqual([true, false]);
  });
});

describe("shortcuts", () => {
  function press(init: KeyboardEventInit): void {
    $(".shortcut__input").dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
  }

  it("refuses a lone key and says why", async () => {
    await boot();
    openSettings();
    press({ key: "Backspace", code: "Backspace" });
    await vi.advanceTimersByTimeAsync(0);

    expect(desktop.updateShortcuts).not.toHaveBeenCalled();
    expect($<HTMLInputElement>(".shortcut__input").value).toBe(DEFAULT_SHORTCUTS.toggle);
    expect($("#set-shortcuts-error").hidden).toBe(false);
  });

  it("saves a safe one and passes it on to the shell and the tray", async () => {
    await boot();
    openSettings();
    press({ key: "p", code: "KeyP", ctrlKey: true, altKey: true });
    await vi.advanceTimersByTimeAsync(0);

    expect(stored("preferences")["shortcuts"]["toggle"]).toBe("Ctrl+Alt+P");
    expect(desktop.updateTray.mock.lastCall?.[0].toggle.accelerator).toBe("Ctrl+Alt+P");
  });

  it("keeps the old one when the system refuses the new one", async () => {
    await boot();
    openSettings();
    desktop.updateShortcuts.mockResolvedValue({ success: false, error: "taken" });
    press({ key: "p", code: "KeyP", ctrlKey: true, altKey: true });
    await vi.advanceTimersByTimeAsync(0);

    expect(stored("preferences")?.["shortcuts"]?.["toggle"] ?? DEFAULT_SHORTCUTS.toggle).toBe(
      DEFAULT_SHORTCUTS.toggle,
    );
    expect($("#set-shortcuts-error").hidden).toBe(false);
  });
});

describe("the shell", () => {
  it("drives the timer and the click-through mode through its events", async () => {
    await boot();
    shellHandlers.get(SHELL_EVENTS.toggle)?.();
    expect(text("#toggle")).toBe("PAUSE");

    shellHandlers.get(SHELL_EVENTS.ghost)?.();
    expect(desktop.setClickThrough).toHaveBeenLastCalledWith(true);
    expect(text("#path")).toBe("~/focus [ghost]");
  });

  it("relabels the tray only when the language changes", async () => {
    await boot();
    expect(desktop.updateTray).toHaveBeenCalledTimes(1);

    openSettings();
    const spanish = [...document.querySelectorAll<HTMLElement>("#set-language .chip")].find(
      (chip) => chip.textContent === "ES",
    );
    spanish?.click();
    click("#toggle");
    vi.advanceTimersByTime(MINUTE);

    expect(desktop.updateTray).toHaveBeenCalledTimes(2);
    expect(desktop.updateTray.mock.lastCall?.[0].quit.text).toBe("Salir");
    expect(text("#toggle")).toBe("PAUSA");
  });
});

describe("a new version", () => {
  const DOT = '.titlebar [data-action="settings"]';
  const said = (): boolean => text("#bubble-text").startsWith("Version 99.0.0 is out");

  beforeEach(() => {
    desktop.latestRelease.mockResolvedValue("v99.0.0");
    // No idle chatter, so the bubble only ever holds the announcement.
    vi.spyOn(Math, "random").mockReturnValue(0.99);
  });

  it("is announced once and offered in settings", async () => {
    await boot();
    expect(desktop.latestRelease).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2 * MINUTE + 5 * SECOND);
    expect(text("#bubble-text")).toBe("Version 99.0.0 is out! Get it from the gear up top.");
    expect($(DOT).dataset["update"]).toBe("true");

    openSettings();
    expect(text("#set-update-text")).toBe("New version: 99.0.0");
    click("#set-update-open");
    expect(desktop.openDownloads).toHaveBeenCalledTimes(1);

    $("#bubble-text").textContent = "";
    await boot();
    await minutes(5);
    expect(said()).toBe(false);
    expect($(DOT).dataset["update"]).toBe("true");
    expect(desktop.latestRelease).toHaveBeenCalledTimes(1);
  });

  it("waits for the focus session to end", async () => {
    await boot();
    click("#toggle");
    await minutes(5);
    expect(said()).toBe(false);

    click("#toggle");
    await minutes(1);
    await vi.advanceTimersByTimeAsync(5 * SECOND);
    expect(said()).toBe(true);
  });

  it("is never spoken of with the voice off, only shown", async () => {
    await boot({ preferences: { voice: "off" } });
    await minutes(5);

    expect(said()).toBe(false);
    expect($(DOT).dataset["update"]).toBe("true");
  });

  it("is neither looked for nor shown once switched off, and a reset respects it", async () => {
    await boot({
      preferences: { updateCheck: false },
      update: { checkedAt: 0, latest: "99.0.0", announced: "" },
    });
    openSettings();
    confirm('[data-action="defaults"]');
    await minutes(5);

    expect(desktop.latestRelease).not.toHaveBeenCalled();
    expect($("#set-update").hidden).toBe(true);
    expect($(DOT).dataset["update"]).toBe("false");
    expect(stored("preferences")["updateCheck"]).toBe(false);
  });

  it("is asked about again an hour after nobody answered", async () => {
    desktop.latestRelease.mockResolvedValue(null);
    await boot();
    await minutes(1);
    vi.setSystemTime(Date.now() + 58 * MINUTE);
    await minutes(1);
    expect(desktop.latestRelease).toHaveBeenCalledTimes(1);

    await minutes(3);
    expect(desktop.latestRelease).toHaveBeenCalledTimes(2);
    expect($(DOT).dataset["update"]).toBe("false");
  });
});

describe("the switches in settings", () => {
  it("show what is stored, act at once and survive a restart", async () => {
    const mini = () => $<HTMLInputElement>("#set-mini");
    const updates = () => $<HTMLInputElement>("#set-update-check");
    await boot({ preferences: { updateCheck: false } });
    openSettings();
    expect(mini().checked).toBe(false);
    expect(updates().checked).toBe(false);

    updates().click();
    expect(stored("preferences")["updateCheck"]).toBe(true);

    // Mini mode has no room for the panel, and needs the window to follow.
    mini().click();
    expect($("#settings").hidden).toBe(true);
    expect($("#widget").dataset["mini"]).toBe("true");
    expect(desktop.resizeKeepCenter).toHaveBeenCalled();

    click('[data-action="checklist"]');
    expect(stored("preferences")).toMatchObject({ miniMode: true, taskChecklist: true });

    await boot();
    expect($("#widget").dataset["mini"]).toBe("true");
    click('[data-action="mini"]');
    openSettings();
    expect(mini().checked).toBe(false);
    expect(updates().checked).toBe(true);
  });
});

describe("flow mode", () => {
  const skipButton = '.controls [data-action="skip"]';
  const QUIET_VOICE = { voice: "off" };

  it("counts up until finished, then logs one session with its minutes", async () => {
    await boot({ preferences: { ...QUIET_VOICE, language: "es" } });
    openSettings();
    click("#set-flow");
    expect(text("#phase")).toBe("flow");

    click("#toggle");
    await minutes(4);
    expect(text(skipButton)).toBe("SALTAR");
    await minutes(46);
    expect(text(skipButton)).toBe("TERMINAR");
    expect($(skipButton).title).toContain("Ctrl+Alt+N");
    expect(desktop.notify).not.toHaveBeenCalled();
    expect(stored("history")).toBeNull();

    click(skipButton);
    expect(playChime).toHaveBeenLastCalledWith("focusDone");
    // The user is right here: they pressed the button.
    expect(desktop.notify).not.toHaveBeenCalled();
    expect(text(skipButton)).toBe("SALTAR");
    expect(text("#tally")).toBe("1 hoy");
    expect(stored("history")).toMatchObject({
      totalSessions: 1,
      days: { "2026-12-15": 1 },
      minutes: { "2026-12-15": 50 },
    });
    expect(stored("session")).toMatchObject({ phase: "shortBreak", totalMs: 10 * MINUTE });

    click("#tally");
    expect(text("#hist-caption")).toBe("Hoy: 50 min · Mejor día: 1 sesión");

    // The break still rings on its own.
    await minutes(11);
    expect(desktop.notify).toHaveBeenCalledOnce();
    expect(text("#phase")).toBe("flow");
  });

  it("survives a restart with its time", async () => {
    await boot({ preferences: { ...QUIET_VOICE, flowMode: true } });
    click("#toggle");
    await minutes(30);
    await boot();

    expect(text("#toggle")).toBe("RESUME");
    expect(text(skipButton)).toBe("FINISH");
    click(skipButton);
    expect(stored("history")["minutes"]).toEqual({ "2026-12-15": 30 });
  });
});

describe("reacting to typing", () => {
  const ON = { typingReaction: true };
  // What the mascot was last told to do. The canvas itself draws nothing here.
  const pet = () => ({ state: setState.mock.lastCall?.[0], tempo: setTempo.mock.lastCall?.[0] });
  let setState: MockInstance<PetCanvas["setState"]>;
  let setTempo: MockInstance<PetCanvas["setTempo"]>;

  async function bootWatched(preferences: object): Promise<void> {
    await boot({ preferences });
    const { PetCanvas } = await import("../src/ui/pet-canvas");
    setState = vi.spyOn(PetCanvas.prototype, "setState");
    setTempo = vi.spyOn(PetCanvas.prototype, "setTempo");
  }

  it("is off until asked for, and a reset turns it back off", async () => {
    await bootWatched({});
    expect(desktop.watchTyping).not.toHaveBeenCalled();
    reportTyping("typing");
    expect(setState).not.toHaveBeenCalled();

    openSettings();
    click("#set-typing");
    expect(desktop.watchTyping).toHaveBeenLastCalledWith(true);
    expect(stored("preferences")["typingReaction"]).toBe(true);

    reportTyping("streak");
    confirm('[data-action="defaults"]');
    expect(desktop.watchTyping).toHaveBeenLastCalledWith(false);
    expect(desktop.watchTyping).toHaveBeenCalledTimes(2);
    expect(pet()).toEqual({ state: "idle", tempo: 1 });
  });

  it("gets to work with whoever is typing, and calms down after", async () => {
    await bootWatched(ON);
    expect(desktop.watchTyping).toHaveBeenCalledExactlyOnceWith(true);

    reportTyping("typing");
    expect(pet()).toEqual({ state: "focus", tempo: TYPING_TEMPO.typing });
    reportTyping("streak");
    expect(pet()).toEqual({ state: "focus", tempo: TYPING_TEMPO.streak });
    reportTyping("calm");
    expect(pet()).toEqual({ state: "idle", tempo: 1 });
  });

  it("only speeds up during a focus session, and rests through a break", async () => {
    await bootWatched({ ...SHORT, ...ON });
    click("#toggle");
    expect(pet()).toEqual({ state: "focus", tempo: 1 });
    reportTyping("typing");
    expect(pet()).toEqual({ state: "focus", tempo: TYPING_TEMPO.typing });

    click('[data-action="skip"]');
    click("#toggle");
    expect(pet()).toEqual({ state: "rest", tempo: 1 });
  });
});

describe("opening with Windows", () => {
  const box = () => $<HTMLInputElement>("#set-autostart");
  const settle = () => vi.advanceTimersByTimeAsync(0);

  it("is off until asked for", async () => {
    await boot();
    openSettings();
    await settle();
    expect(box().checked).toBe(false);

    desktop.setAutostart.mockResolvedValue(true);
    box().click();
    expect(desktop.setAutostart).toHaveBeenCalledWith(true);
    await settle();
    expect(box().checked).toBe(true);
    expect($("#set-autostart-error").hidden).toBe(true);
  });

  it("shows what Windows says every time settings opens", async () => {
    desktop.autostart.mockResolvedValue(true);
    await boot();
    openSettings();
    await settle();
    expect(box().checked).toBe(true);

    // Switched off from Task Manager while the app was running.
    desktop.autostart.mockResolvedValue(false);
    openSettings();
    openSettings();
    await settle();
    expect(box().checked).toBe(false);
  });

  it("goes back and says so when Windows refuses", async () => {
    await boot();
    openSettings();
    await settle();
    desktop.setAutostart.mockResolvedValue(false);
    box().click();
    await settle();

    expect(box().checked).toBe(false);
    expect($("#set-autostart-error").hidden).toBe(false);
  });
});

describe("backup", () => {
  const IMPORT = '[data-action="import-data"]';
  const RESTORE = '[data-action="defaults"]';
  const tea = { id: "x", text: "tea", everyMinutes: 30, anchor: "focus" };

  it("asks before importing, then replaces the data and stops the timer", async () => {
    await boot({ preferences: SHORT });
    click("#toggle");
    openSettings();
    desktop.importBackup.mockResolvedValue({
      status: "read",
      content: JSON.stringify({ preferences: { dailyGoal: 6 }, tasks: { tasks: [TASK] } }),
    });

    click(IMPORT);
    expect(desktop.importBackup).not.toHaveBeenCalled();

    vi.advanceTimersByTime(500);
    click(IMPORT);
    await vi.advanceTimersByTimeAsync(0);

    expect(stored("preferences")["dailyGoal"]).toBe(6);
    expect(stored("tasks")["tasks"][0]["text"]).toBe(TASK.text);
    expect(text("#toggle")).toBe("START");
    expect(text("#set-backup-status")).toBe("Data imported successfully!");
  });

  it.each([
    ["an unreadable file", { status: "failed" }, "Error importing data."],
    ["a file that is not JSON", { status: "read", content: "" }, "Invalid JSON file."],
  ] as const)("leaves the data alone and says so for %s", async (_, result, message) => {
    await boot({ tasks: { tasks: [TASK], activeId: "a" } });
    openSettings();
    desktop.importBackup.mockResolvedValue(result);
    confirm(IMPORT);
    await vi.advanceTimersByTimeAsync(0);

    expect(stored("tasks")["tasks"]).toHaveLength(1);
    expect($("#set-backup-status").dataset["failed"]).toBe("true");
    expect(text("#set-backup-status")).toBe(message);
  });

  it.each([
    ["saved", "Data exported successfully!"],
    ["failed", "Couldn't save the file. Nothing was exported."],
    ["cancelled", ""],
  ] as const)("reports an export that was %s", async (result, message) => {
    await boot();
    openSettings();
    desktop.exportBackup.mockResolvedValue(result);
    click('[data-action="export-data"]');
    await vi.advanceTimersByTimeAsync(0);

    expect(text("#set-backup-status")).toBe(message);
  });

  it("asks before restoring the defaults", async () => {
    await boot({ preferences: { ...SHORT, customReminders: [tea] } });
    openSettings();

    click(RESTORE);
    expect($<HTMLInputElement>("#set-focus").value).toBe("1");

    vi.advanceTimersByTime(500);
    click(RESTORE);
    expect(stored("preferences")["customReminders"]).toEqual([]);
    expect($<HTMLInputElement>("#set-focus").value).toBe("25");
  });
});
