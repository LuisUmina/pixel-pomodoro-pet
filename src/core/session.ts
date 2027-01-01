/**
 * Carries the timer across a restart. Pure, like the rest of `core/`: the
 * snapshot and the clock arrive as arguments.
 */

import { LONG_AWAY_MS } from "./dialogue";
import { createInitialState, isBreak, phaseDurationMs } from "./pomodoro";
import type { Phase, PomodoroSettings, PomodoroState, TimerStatus } from "./types";

/** How stale a running timer's snapshot may get; the most a crash can cost. */
export const SESSION_SAVE_INTERVAL_MS = 5_000;

export interface SessionSnapshot {
  readonly phase: Phase;
  readonly status: TimerStatus;
  readonly remainingMs: number;
  readonly round: number;
  /** Epoch millis the snapshot was taken at. */
  readonly savedAt: number;
}

export function snapshotSession(state: PomodoroState, now: number): SessionSnapshot {
  return {
    phase: state.phase,
    status: state.status,
    remainingMs: state.remainingMs,
    round: state.round,
    savedAt: now,
  };
}

/** True when `state` has moved far enough from `last` to be worth a write. */
export function shouldSaveSession(
  last: SessionSnapshot | null,
  state: PomodoroState,
  now: number,
): boolean {
  return (
    last === null ||
    last.phase !== state.phase ||
    last.status !== state.status ||
    last.round !== state.round ||
    Math.abs(now - last.savedAt) >= SESSION_SAVE_INTERVAL_MS
  );
}

/**
 * The timer to open with, given what the last run left behind.
 *
 * Follows the rule `tickEvent` applies to a machine that slept. A focus
 * session comes back paused where it was: nobody was focusing while the app
 * was closed. A running break kept going without us, so it comes back with
 * the time away taken off, or gives way to the next focus once it is over.
 *
 * Past `LONG_AWAY_MS` the whole cycle is dropped. That is another sitting,
 * and yesterday's half session is not where anyone wants to start.
 */
export function restoreSession(
  snapshot: SessionSnapshot | null,
  settings: PomodoroSettings,
  now: number,
): PomodoroState {
  const fresh = createInitialState(settings);
  if (snapshot === null) {
    return fresh;
  }

  // A clock corrected backwards makes this negative; no time passed, then.
  const away = Math.max(0, now - snapshot.savedAt);
  if (away > LONG_AWAY_MS) {
    return fresh;
  }

  const { phase, status, round } = snapshot;
  const totalMs = phaseDurationMs(phase, settings);
  if (status === "idle") {
    return { ...fresh, phase, totalMs, remainingMs: totalMs, round };
  }

  const elapsed = isBreak(phase) && status === "running" ? away : 0;
  const remainingMs = Math.min(snapshot.remainingMs, totalMs) - elapsed;
  if (remainingMs <= 0) {
    // Only a break can get here. A long one closes the cycle, as in `reduce`.
    return { ...fresh, round: phase === "longBreak" ? 0 : round };
  }

  return { ...fresh, phase, status: "paused", totalMs, remainingMs, round };
}
