import type {
  Phase,
  PomodoroEvent,
  PomodoroSettings,
  PomodoroState,
  TimerSettings,
  Transition,
} from "./types";

const MS_PER_MINUTE = 60_000;

export const DEFAULT_SETTINGS: PomodoroSettings = {
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  roundsPerCycle: 4,
  autoStartBreaks: true,
  autoStartFocus: false,
};

export function phaseDurationMs(phase: Phase, settings: PomodoroSettings): number {
  switch (phase) {
    case "focus":
      return settings.focusMinutes * MS_PER_MINUTE;
    case "shortBreak":
      return settings.shortBreakMinutes * MS_PER_MINUTE;
    case "longBreak":
      return settings.longBreakMinutes * MS_PER_MINUTE;
  }
}

export function isBreak(phase: Phase): boolean {
  return phase !== "focus";
}

/** A Flow session shorter than this is a false start, not a session. */
export const MIN_FLOW_MS = 5 * MS_PER_MINUTE;

/** Past this the break stops growing: it is a rest, not the end of the day. */
export const MAX_FLOW_BREAK_MINUTES = 30;

/** Whether the phase counts up, with no end of its own. */
export function isOpenEnded(state: Pick<PomodoroState, "phase" | "flow">): boolean {
  return state.flow && !isBreak(state.phase);
}

/** Whether moving on now finishes a Flow session instead of skipping it. */
export function canFinish(
  state: Pick<PomodoroState, "phase" | "flow" | "elapsedMs">,
): boolean {
  return isOpenEnded(state) && state.elapsedMs >= MIN_FLOW_MS;
}

/** What the clock shows: time spent in an open-ended phase, time left in any other. */
export function clockMs(state: PomodoroState): number {
  // The clock rounds up, which would put a count-up a second ahead.
  return isOpenEnded(state) ? Math.floor(state.elapsedMs / 1_000) * 1_000 : state.remainingMs;
}

/**
 * The break a Flow session earns, in the proportion the user's own durations
 * already set: 5 minutes for every 25, as shipped.
 */
export function flowBreakMs(focusedMs: number, settings: PomodoroSettings): number {
  const earned = (focusedMs * settings.shortBreakMinutes) / settings.focusMinutes / MS_PER_MINUTE;
  return Math.min(MAX_FLOW_BREAK_MINUTES, Math.max(1, Math.round(earned))) * MS_PER_MINUTE;
}

export function createInitialState(
  settings: TimerSettings,
  overrides: Partial<PomodoroState> = {},
): PomodoroState {
  const totalMs = phaseDurationMs("focus", settings);

  return {
    phase: "focus",
    status: "idle",
    remainingMs: totalMs,
    totalMs,
    elapsedMs: 0,
    flow: settings.flow ?? false,
    round: 0,
    completedToday: 0,
    task: "",
    ...overrides,
  };
}

/**
 * Re-applies the phase durations after the user edits them.
 *
 * An idle phase simply adopts the new length. A phase already under way keeps
 * the time it has left — shortening the focus duration mid-session should not
 * retroactively decide you are done — except that it can never exceed the new
 * total, which would leave the progress bar reading backwards.
 *
 * Switching Flow on takes effect at once, time already spent included: wanting
 * not to be cut off is exactly when someone reaches for it. Switching it off
 * waits for a session under way to end, because a countdown that should have
 * rung long ago has no sensible time left to show.
 */
export function withSettings(state: PomodoroState, settings: TimerSettings): PomodoroState {
  if (state.flow && isBreak(state.phase)) {
    return state;
  }

  const totalMs = phaseDurationMs(state.phase, settings);
  const flow =
    !isBreak(state.phase) &&
    ((settings.flow ?? false) || (state.flow && state.status !== "idle"));
  if (totalMs === state.totalMs && flow === state.flow) {
    return state;
  }

  return {
    ...state,
    flow,
    totalMs,
    remainingMs:
      state.status === "idle" ? totalMs : Math.min(state.remainingMs, totalMs),
  };
}

/**
 * A gap between ticks longer than this means the machine slept. Comfortably
 * above the once-a-minute firing a webview throttles hidden timers down to.
 */
export const SUSPEND_GAP_MS = 2 * 60_000;

/**
 * What a slice of wall-clock time means to the timer.
 *
 * Nobody focuses through a closed lid, so a focus session the machine slept
 * through pauses where it was: the gap neither counts down nor earns the
 * pomodoro. A break keeps counting, because time away is exactly what it is.
 */
export function tickEvent(state: PomodoroState, elapsedMs: number): PomodoroEvent {
  return state.phase === "focus" && elapsedMs > SUSPEND_GAP_MS
    ? { type: "pause" }
    : { type: "tick", elapsedMs };
}

/**
 * Fraction of the current phase already spent, clamped to 0..1. An open-ended
 * one fills up over a usual focus session and stays full from there on.
 */
export function progress(state: PomodoroState): number {
  if (state.totalMs <= 0) {
    return 0;
  }

  const spentMs = isOpenEnded(state) ? state.elapsedMs : state.totalMs - state.remainingMs;
  const elapsed = spentMs / state.totalMs;
  return Math.min(1, Math.max(0, elapsed));
}

/**
 * The whole timer, as a pure function. Keeping it free of timers and DOM is
 * what makes the awkward cases (long breaks, skipping, auto-start) testable.
 */
export function reduce(
  state: PomodoroState,
  event: PomodoroEvent,
  settings: TimerSettings,
): Transition {
  switch (event.type) {
    case "start":
      return { state: state.status === "running" ? state : { ...state, status: "running" } };

    case "pause":
      return { state: state.status === "running" ? { ...state, status: "paused" } : state };

    case "toggle":
      return reduce(state, { type: state.status === "running" ? "pause" : "start" }, settings);

    case "reset": {
      const resting = isBreak(state.phase);
      const totalMs =
        resting && state.flow ? state.totalMs : phaseDurationMs(state.phase, settings);
      return {
        state: {
          ...state,
          status: "idle",
          remainingMs: totalMs,
          totalMs,
          elapsedMs: 0,
          flow: resting ? state.flow : (settings.flow ?? false),
        },
      };
    }

    case "skip":
      return advance(state, settings, canFinish(state));

    case "tick": {
      if (state.status !== "running") {
        return { state };
      }

      const elapsedMs = state.elapsedMs + event.elapsedMs;
      if (isOpenEnded(state)) {
        return { state: { ...state, elapsedMs } };
      }

      const remainingMs = state.remainingMs - event.elapsedMs;
      return remainingMs > 0
        ? { state: { ...state, remainingMs, elapsedMs } }
        : // The last tick overshoots the end; that bit was not focus time.
          advance({ ...state, elapsedMs: state.elapsedMs + state.remainingMs }, settings, true);
    }

    case "setTask":
      return { state: { ...state, task: event.task } };
  }
}

/**
 * Moves to the next phase. `earned` is false when the user skipped, which
 * keeps the round counter — and therefore the long break — honest. A Flow
 * session leaves that counter alone: its break already matches its length.
 */
function advance(
  state: PomodoroState,
  settings: TimerSettings,
  earned: boolean,
): Transition {
  const finished = state.phase;
  const credited = earned && finished === "focus";

  const flowed = credited && state.flow;

  let round = credited && !flowed ? state.round + 1 : state.round;
  const next: Phase =
    finished === "focus"
      ? !flowed && round > 0 && round % settings.roundsPerCycle === 0
        ? "longBreak"
        : "shortBreak"
      : "focus";

  // A long break closes the cycle, so the next focus starts a fresh count.
  if (finished === "longBreak") {
    round = 0;
  }

  const totalMs = flowed
    ? flowBreakMs(state.elapsedMs, settings)
    : phaseDurationMs(next, settings);
  const autoStart =
    earned && (next === "focus" ? settings.autoStartFocus : settings.autoStartBreaks);

  return {
    state: {
      ...state,
      phase: next,
      status: autoStart ? "running" : "idle",
      remainingMs: totalMs,
      totalMs,
      elapsedMs: 0,
      flow: next === "focus" ? (settings.flow ?? false) : flowed,
      round,
      completedToday: credited ? state.completedToday + 1 : state.completedToday,
    },
    ...(earned ? { completed: finished } : {}),
    ...(credited ? { focusedMs: state.elapsedMs } : {}),
  };
}
