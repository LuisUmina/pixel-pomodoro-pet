import type { SessionSnapshot } from "../core/session";
import type { Phase, TimerStatus } from "../core/types";
import type { JsonStore } from "./persistence";

const STORAGE_KEY = "pixel-pomodoro-pet:session";

const PHASES: readonly unknown[] = ["focus", "shortBreak", "longBreak"] satisfies Phase[];
const STATUSES: readonly unknown[] = ["idle", "running", "paused"] satisfies TimerStatus[];

/**
 * All or nothing, unlike the other stores: half a timer is not worth
 * repairing, and the fallback is simply the fresh one a restart used to give.
 */
export function loadSession(store: JsonStore): SessionSnapshot | null {
  const raw = store.get(STORAGE_KEY);
  if (typeof raw !== "object" || raw === null) {
    return null;
  }

  const { phase, status, remainingMs, round, savedAt, totalMs, elapsedMs, flow } = raw as Record<
    string,
    unknown
  >;
  if (
    !PHASES.includes(phase) ||
    !STATUSES.includes(status) ||
    !isPositive(remainingMs) ||
    !isPositive(savedAt) ||
    typeof round !== "number" ||
    !Number.isInteger(round) ||
    round < 0
  ) {
    return null;
  }

  return {
    phase: phase as Phase,
    status: status as TimerStatus,
    remainingMs,
    round,
    savedAt,
    totalMs: isPositive(totalMs) ? totalMs : undefined,
    elapsedMs: isPositive(elapsedMs) || elapsedMs === 0 ? elapsedMs : undefined,
    flow: typeof flow === "boolean" ? flow : undefined,
  };
}

export function saveSession(store: JsonStore, snapshot: SessionSnapshot): void {
  store.set(STORAGE_KEY, snapshot);
}

function isPositive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}
