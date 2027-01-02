import { describe, expect, it } from "vitest";

import { LONG_AWAY_MS } from "../src/core/dialogue";
import { DEFAULT_SETTINGS, createInitialState } from "../src/core/pomodoro";
import {
  SESSION_SAVE_INTERVAL_MS,
  restoreSession,
  shouldSaveSession,
  snapshotSession,
  type SessionSnapshot,
} from "../src/core/session";
import { memoryStore } from "../src/store/persistence";
import { loadSession, saveSession } from "../src/store/session";

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const fresh = createInitialState(DEFAULT_SETTINGS);

function snapshot(extra: Partial<SessionSnapshot> = {}): SessionSnapshot {
  return { phase: "focus", status: "running", remainingMs: 10 * MINUTE, round: 2, savedAt: NOW, ...extra };
}

describe("restoreSession", () => {
  it("opens fresh with nothing saved", () => {
    expect(restoreSession(null, DEFAULT_SETTINGS, NOW)).toEqual(fresh);
  });

  it.each(["running", "paused"] as const)("brings a %s focus back paused where it was", (status) => {
    const state = restoreSession(snapshot({ status }), DEFAULT_SETTINGS, NOW + 60 * MINUTE);

    expect(state).toMatchObject({ phase: "focus", status: "paused", remainingMs: 10 * MINUTE, round: 2 });
  });

  it("takes the time away off a running break", () => {
    const saved = snapshot({ phase: "shortBreak", remainingMs: 4 * MINUTE });

    expect(restoreSession(saved, DEFAULT_SETTINGS, NOW + MINUTE)).toMatchObject({
      phase: "shortBreak",
      status: "paused",
      remainingMs: 3 * MINUTE,
    });
  });

  it("leaves a paused break alone", () => {
    const saved = snapshot({ phase: "shortBreak", status: "paused", remainingMs: 4 * MINUTE });

    expect(restoreSession(saved, DEFAULT_SETTINGS, NOW + 60 * MINUTE).remainingMs).toBe(4 * MINUTE);
  });

  it("moves on to an idle focus when the break ended while closed", () => {
    const short = snapshot({ phase: "shortBreak", remainingMs: MINUTE });
    const long = snapshot({ phase: "longBreak", remainingMs: MINUTE, round: 4 });

    expect(restoreSession(short, DEFAULT_SETTINGS, NOW + MINUTE)).toEqual({ ...fresh, round: 2 });
    expect(restoreSession(long, DEFAULT_SETTINGS, NOW + MINUTE)).toEqual(fresh);
  });

  it("keeps the phase and the round of an idle timer", () => {
    const saved = snapshot({ phase: "longBreak", status: "idle", remainingMs: MINUTE, round: 4 });
    const totalMs = DEFAULT_SETTINGS.longBreakMinutes * MINUTE;

    expect(restoreSession(saved, DEFAULT_SETTINGS, NOW)).toMatchObject({
      phase: "longBreak",
      status: "idle",
      remainingMs: totalMs,
      totalMs,
      round: 4,
    });
  });

  it("never leaves more time than the phase now lasts", () => {
    const shorter = { ...DEFAULT_SETTINGS, focusMinutes: 5 };

    expect(restoreSession(snapshot(), shorter, NOW).remainingMs).toBe(5 * MINUTE);
  });

  it("starts over after a long absence", () => {
    expect(restoreSession(snapshot(), DEFAULT_SETTINGS, NOW + LONG_AWAY_MS).status).toBe("paused");
    expect(restoreSession(snapshot(), DEFAULT_SETTINGS, NOW + LONG_AWAY_MS + 1)).toEqual(fresh);
  });

  it("does not add time when the clock was corrected backwards", () => {
    const saved = snapshot({ phase: "shortBreak", remainingMs: 4 * MINUTE });

    expect(restoreSession(saved, DEFAULT_SETTINGS, NOW - MINUTE).remainingMs).toBe(4 * MINUTE);
  });
});

describe("restoreSession with Flow", () => {
  const flow = { ...DEFAULT_SETTINGS, flow: true };

  it("brings the time spent back, paused, without the time away", () => {
    const state = { ...createInitialState(flow), status: "running" as const, elapsedMs: 42 * MINUTE };
    const back = restoreSession(snapshotSession(state, NOW), flow, NOW + 60 * MINUTE);

    expect(back).toMatchObject({ status: "paused", flow: true, elapsedMs: 42 * MINUTE });
  });

  it("keeps the length of a break it earned", () => {
    const saved = snapshot({
      phase: "shortBreak",
      remainingMs: 15 * MINUTE,
      totalMs: 18 * MINUTE,
      flow: true,
    });

    expect(restoreSession(saved, flow, NOW + MINUTE)).toMatchObject({
      totalMs: 18 * MINUTE,
      remainingMs: 14 * MINUTE,
    });
    expect(restoreSession({ ...saved, status: "idle" }, flow, NOW).remainingMs).toBe(18 * MINUTE);
  });

  it("works out the time spent for a snapshot from before it was kept", () => {
    expect(restoreSession(snapshot(), DEFAULT_SETTINGS, NOW)).toMatchObject({
      flow: false,
      elapsedMs: 15 * MINUTE,
    });
  });
});

describe("shouldSaveSession", () => {
  const running = { ...fresh, status: "running" as const };
  const last = snapshotSession(running, NOW);

  it("skips the ticks in between and writes once the interval is up", () => {
    expect(shouldSaveSession(last, running, NOW + 250)).toBe(false);
    expect(shouldSaveSession(last, running, NOW + SESSION_SAVE_INTERVAL_MS)).toBe(true);
  });

  it("writes at once when the phase, the status or the round moves", () => {
    expect(shouldSaveSession(null, running, NOW)).toBe(true);
    expect(shouldSaveSession(last, { ...running, status: "paused" }, NOW)).toBe(true);
    expect(shouldSaveSession(last, { ...running, phase: "shortBreak" }, NOW)).toBe(true);
    expect(shouldSaveSession(last, { ...running, round: 1 }, NOW)).toBe(true);
  });
});

describe("store/session", () => {
  it("round-trips through a store", () => {
    const store = memoryStore();
    saveSession(store, snapshot());

    expect(loadSession(store)).toEqual(snapshot());
  });

  it.each([
    null,
    "focus",
    [],
    {},
    { ...snapshot(), phase: "nap" },
    { ...snapshot(), status: "late" },
    { ...snapshot(), remainingMs: 0 },
    { ...snapshot(), remainingMs: Number.NaN },
    { ...snapshot(), round: 1.5 },
    { ...snapshot(), round: -1 },
    { ...snapshot(), savedAt: "today" },
  ])("drops a malformed snapshot: %j", (raw) => {
    const store = memoryStore();
    store.set("pixel-pomodoro-pet:session", raw);

    expect(loadSession(store)).toBeNull();
  });
});
