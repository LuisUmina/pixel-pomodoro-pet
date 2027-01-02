import { describe, expect, it } from "vitest";

import {
  DEFAULT_SETTINGS,
  MAX_FLOW_BREAK_MINUTES,
  MIN_FLOW_MS,
  canFinish,
  clockMs,
  createInitialState,
  phaseDurationMs,
  progress,
  reduce,
  withSettings,
  SUSPEND_GAP_MS,
  tickEvent,
} from "../src/core/pomodoro";
import type { PomodoroEvent, PomodoroSettings, PomodoroState } from "../src/core/types";

const settings: PomodoroSettings = { ...DEFAULT_SETTINGS, roundsPerCycle: 4 };

/** Applies a list of events in order and returns the last transition. */
function run(state: PomodoroState, events: readonly PomodoroEvent[], config = settings) {
  return events.reduce(
    (transition, event) => reduce(transition.state, event, config),
    { state } as ReturnType<typeof reduce>,
  );
}

/** Runs the current phase all the way down to zero. */
function finishPhase(state: PomodoroState, config = settings) {
  return run(state, [{ type: "start" }, { type: "tick", elapsedMs: state.totalMs }], config);
}

describe("createInitialState", () => {
  it("opens on an idle focus phase at full length", () => {
    const state = createInitialState(settings);

    expect(state.phase).toBe("focus");
    expect(state.status).toBe("idle");
    expect(state.remainingMs).toBe(phaseDurationMs("focus", settings));
    expect(state.remainingMs).toBe(state.totalMs);
  });
});

describe("start / pause / toggle", () => {
  it("toggles between running and paused", () => {
    const idle = createInitialState(settings);

    const running = reduce(idle, { type: "toggle" }, settings).state;
    expect(running.status).toBe("running");

    const paused = reduce(running, { type: "toggle" }, settings).state;
    expect(paused.status).toBe("paused");
  });

  it("keeps the remaining time when pausing", () => {
    const { state } = run(createInitialState(settings), [
      { type: "start" },
      { type: "tick", elapsedMs: 60_000 },
      { type: "pause" },
    ]);

    expect(state.remainingMs).toBe(phaseDurationMs("focus", settings) - 60_000);
  });
});

describe("tick", () => {
  it("ignores ticks while idle or paused", () => {
    const idle = createInitialState(settings);
    const after = reduce(idle, { type: "tick", elapsedMs: 5_000 }, settings).state;

    expect(after).toEqual(idle);
  });

  it("counts down while running", () => {
    const { state } = run(createInitialState(settings), [
      { type: "start" },
      { type: "tick", elapsedMs: 1_000 },
      { type: "tick", elapsedMs: 1_000 },
    ]);

    expect(state.remainingMs).toBe(phaseDurationMs("focus", settings) - 2_000);
  });
});

describe("tickEvent", () => {
  const focus = run(createInitialState(settings), [{ type: "start" }]).state;

  it("passes ordinary and throttled gaps through as ticks", () => {
    for (const elapsedMs of [250, 60_000, SUSPEND_GAP_MS]) {
      expect(tickEvent(focus, elapsedMs)).toEqual({ type: "tick", elapsedMs });
    }
  });

  it("pauses a focus session the machine slept through, where it was", () => {
    const working = reduce(focus, { type: "tick", elapsedMs: 60_000 }, settings).state;
    const transition = reduce(working, tickEvent(working, 8 * 60 * 60_000), settings);

    expect(transition.completed).toBeUndefined();
    expect(transition.state).toEqual({ ...working, status: "paused" });
  });

  it("lets a break run out while the machine sleeps", () => {
    const resting = { ...focus, phase: "shortBreak" as const };
    const transition = reduce(resting, tickEvent(resting, 8 * 60 * 60_000), settings);

    expect(transition.completed).toBe("shortBreak");
  });
});

describe("phase completion", () => {
  it("reports the finished phase and moves into a short break", () => {
    const transition = finishPhase(createInitialState(settings));

    expect(transition.completed).toBe("focus");
    expect(transition.state.phase).toBe("shortBreak");
    expect(transition.state.remainingMs).toBe(phaseDurationMs("shortBreak", settings));
  });

  it("credits the round and the daily count only on a real completion", () => {
    const transition = finishPhase(createInitialState(settings));

    expect(transition.state.round).toBe(1);
    expect(transition.state.completedToday).toBe(1);
  });

  it("auto-starts breaks but not the next focus, per settings", () => {
    const afterFocus = finishPhase(createInitialState(settings));
    expect(afterFocus.state.status).toBe("running");

    const afterBreak = finishPhase(afterFocus.state);
    expect(afterBreak.state.phase).toBe("focus");
    expect(afterBreak.state.status).toBe("idle");
  });

  it("earns a long break on the fourth focus round and then resets the cycle", () => {
    let state = createInitialState(settings);

    for (let round = 1; round <= 3; round += 1) {
      state = finishPhase(state).state;
      expect(state.phase).toBe("shortBreak");
      state = finishPhase(state).state;
    }

    state = finishPhase(state).state;
    expect(state.phase).toBe("longBreak");
    expect(state.round).toBe(4);

    state = finishPhase(state).state;
    expect(state.phase).toBe("focus");
    expect(state.round).toBe(0);
    expect(state.completedToday).toBe(4);
  });
});

describe("skip", () => {
  it("moves on without crediting the round or announcing a completion", () => {
    const running = reduce(createInitialState(settings), { type: "start" }, settings).state;
    const transition = reduce(running, { type: "skip" }, settings);

    expect(transition.completed).toBeUndefined();
    expect(transition.state.phase).toBe("shortBreak");
    expect(transition.state.round).toBe(0);
    expect(transition.state.completedToday).toBe(0);
  });

  it("leaves the next phase idle, since nothing was earned", () => {
    const running = reduce(createInitialState(settings), { type: "start" }, settings).state;
    const { state } = reduce(running, { type: "skip" }, settings);

    expect(state.status).toBe("idle");
  });

  it("never lets skipped rounds add up to a long break", () => {
    let state = createInitialState(settings);

    for (let attempt = 0; attempt < 8; attempt += 1) {
      state = reduce(state, { type: "skip" }, settings).state;
      expect(state.phase).not.toBe("longBreak");
    }
  });
});

describe("reset", () => {
  it("restores the full duration of the current phase and stops it", () => {
    const { state } = run(createInitialState(settings), [
      { type: "start" },
      { type: "tick", elapsedMs: 120_000 },
      { type: "reset" },
    ]);

    expect(state.status).toBe("idle");
    expect(state.remainingMs).toBe(phaseDurationMs("focus", settings));
  });
});

describe("setTask", () => {
  it("stores the task without disturbing the timer", () => {
    const running = reduce(createInitialState(settings), { type: "start" }, settings).state;
    const { state } = reduce(running, { type: "setTask", task: "refactor auth" }, settings);

    expect(state.task).toBe("refactor auth");
    expect(state.status).toBe("running");
    expect(state.remainingMs).toBe(running.remainingMs);
  });
});

describe("withSettings", () => {
  it("stretches an idle phase to the new duration", () => {
    const state = createInitialState(settings);
    const longer = withSettings(state, { ...settings, focusMinutes: 50 });

    expect(longer.totalMs).toBe(50 * 60_000);
    expect(longer.remainingMs).toBe(50 * 60_000);
  });

  it("keeps the time left on a running phase", () => {
    const { state } = run(createInitialState(settings), [
      { type: "start" },
      { type: "tick", elapsedMs: 60_000 },
    ]);

    const stretched = withSettings(state, { ...settings, focusMinutes: 50 });

    expect(stretched.remainingMs).toBe(state.remainingMs);
    expect(stretched.totalMs).toBe(50 * 60_000);
  });

  it("clamps the time left so it can never exceed the new total", () => {
    const { state } = run(createInitialState(settings), [
      { type: "start" },
      { type: "tick", elapsedMs: 60_000 },
    ]);

    const shortened = withSettings(state, { ...settings, focusMinutes: 5 });

    expect(shortened.totalMs).toBe(5 * 60_000);
    expect(shortened.remainingMs).toBe(5 * 60_000);
    expect(progress(shortened)).toBe(0);
  });

  it("leaves the state untouched when the duration did not move", () => {
    const state = createInitialState(settings);

    expect(withSettings(state, { ...settings, shortBreakMinutes: 9 })).toBe(state);
  });

  it("only touches the phase currently on screen", () => {
    const state = createInitialState(settings);
    const changed = withSettings(state, { ...settings, longBreakMinutes: 30 });

    expect(changed).toBe(state);
    expect(phaseDurationMs("longBreak", { ...settings, longBreakMinutes: 30 })).toBe(
      30 * 60_000,
    );
  });
});

describe("progress", () => {
  it("runs from 0 to 1 across a phase", () => {
    const state = createInitialState(settings);
    expect(progress(state)).toBe(0);

    const halfway = reduce(
      reduce(state, { type: "start" }, settings).state,
      { type: "tick", elapsedMs: state.totalMs / 2 },
      settings,
    ).state;

    expect(progress(halfway)).toBeCloseTo(0.5);
  });

  it("stays clamped if the clock overshoots", () => {
    const state = createInitialState(settings);
    expect(progress({ ...state, remainingMs: -10_000 })).toBe(1);
    expect(progress({ ...state, remainingMs: state.totalMs * 2 })).toBe(0);
  });
});

describe("flow", () => {
  const MINUTE = 60_000;
  const flow = { ...settings, flow: true };
  const start = { type: "start" } as const;
  const skip = { type: "skip" } as const;
  const worked = (minutes: number, config = flow) =>
    run(createInitialState(config), [start, { type: "tick", elapsedMs: minutes * MINUTE }], config)
      .state;

  it("counts up from zero and never rings", () => {
    expect(clockMs(createInitialState(flow))).toBe(0);

    const { state, completed } = run(
      createInitialState(flow),
      [start, { type: "tick", elapsedMs: 50 * MINUTE + 999 }],
      flow,
    );
    expect(completed).toBeUndefined();
    expect(state).toMatchObject({ phase: "focus", status: "running" });
    expect(clockMs(state)).toBe(50 * MINUTE);
  });

  it("fills the bar over a usual session and keeps it full", () => {
    expect(progress(worked(0))).toBe(0);
    expect(progress(worked(12.5))).toBe(0.5);
    expect(progress(worked(80))).toBe(1);
  });

  it("counts as one session however long, and earns a break to match", () => {
    const { state, completed, focusedMs } = reduce(worked(50), skip, flow);

    expect(completed).toBe("focus");
    expect(focusedMs).toBe(50 * MINUTE);
    expect(state).toMatchObject({
      phase: "shortBreak",
      status: "running",
      totalMs: 10 * MINUTE,
      completedToday: 1,
      round: 0,
    });
  });

  it("can be finished while paused", () => {
    const paused = reduce(worked(30), { type: "pause" }, flow).state;
    expect(reduce(paused, skip, flow).completed).toBe("focus");
  });

  it("keeps the break within reason", () => {
    const rest = (minutes: number) => reduce(worked(minutes), skip, flow).state.totalMs / MINUTE;
    expect(rest(5)).toBe(1);
    expect(rest(90)).toBe(18);
    expect(rest(600)).toBe(MAX_FLOW_BREAK_MINUTES);
  });

  it("treats a false start as a skip", () => {
    const short = worked(MIN_FLOW_MS / MINUTE - 1);
    expect(canFinish(short)).toBe(false);
    const { state, completed } = reduce(short, skip, flow);

    expect(completed).toBeUndefined();
    expect(state).toMatchObject({ phase: "shortBreak", status: "idle", completedToday: 0 });
    expect(state.totalMs).toBe(5 * MINUTE);
  });

  it("does not let a settings change or a reset shrink the break it earned", () => {
    const resting = reduce(worked(90), skip, flow).state;

    expect(withSettings(resting, { ...flow, shortBreakMinutes: 3 })).toBe(resting);
    expect(reduce(resting, { type: "reset" }, flow).state.remainingMs).toBe(18 * MINUTE);
  });

  it("goes on to another open-ended focus, or to a countdown once switched off", () => {
    const resting = reduce(worked(90), skip, flow).state;

    expect(reduce(resting, skip, flow).state).toMatchObject({ phase: "focus", flow: true });
    expect(reduce(resting, skip, settings).state).toMatchObject({ phase: "focus", flow: false });
  });

  it("takes over a countdown under way, with the time already spent", () => {
    const state = withSettings(worked(20, settings as typeof flow), flow);

    expect(clockMs(state)).toBe(20 * MINUTE);
    expect(state.status).toBe("running");
  });

  it("switched off, lets the session under way end first", () => {
    const state = withSettings(worked(40), settings);
    expect(state.flow).toBe(true);
    expect(clockMs(state)).toBe(40 * MINUTE);

    const reset = reduce(state, { type: "reset" }, settings).state;
    expect(clockMs(reset)).toBe(25 * MINUTE);
    expect(withSettings(createInitialState(flow), settings).flow).toBe(false);
  });

  it("leaves a countdown's own length as the time it logs", () => {
    const { focusedMs } = run(
      createInitialState(settings),
      [start, { type: "tick", elapsedMs: 24 * MINUTE }, { type: "tick", elapsedMs: 90_000 }],
    );
    expect(focusedMs).toBe(25 * MINUTE);
  });
});
