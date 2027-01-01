/**
 * Decides when to ask for the latest version and whether it is news. Pure,
 * like the rest of `core/`: the clock and the answer arrive as arguments.
 */

/** Once a day is plenty for an app that publishes every few weeks. */
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60_000;

/** How soon to ask again after no answer, usually for want of a network. */
export const UPDATE_RETRY_MS = 60 * 60_000;

export interface UpdateState {
  /** Epoch millis of the last answer; 0 before the first one. */
  readonly checkedAt: number;
  /** Latest version published, as of `checkedAt`; "" before the first answer. */
  readonly latest: string;
  /** The version the mascot already brought up, so it says so only once. */
  readonly announced: string;
}

export const INITIAL_UPDATE: UpdateState = { checkedAt: 0, latest: "", announced: "" };

/** `v0.3.0` or `0.3.0` to `0.3.0`. Null for anything else, pre-releases included. */
export function parseVersion(tag: unknown): string | null {
  const match = typeof tag === "string" ? /^v?(\d{1,6}\.\d{1,6}\.\d{1,6})$/.exec(tag) : null;
  return match?.[1] ?? null;
}

export function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate)?.split(".").map(Number);
  const b = parseVersion(current)?.split(".").map(Number);
  if (!a || !b) {
    return false;
  }

  for (let i = 0; i < 3; i += 1) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference !== 0) {
      return difference > 0;
    }
  }

  return false;
}

/** `triedAt` is the last attempt this run, answered or not; 0 before any. */
export function updateCheckDue(state: UpdateState, triedAt: number, now: number): boolean {
  return (
    elapsed(state.checkedAt, now) >= UPDATE_CHECK_INTERVAL_MS &&
    elapsed(triedAt, now) >= UPDATE_RETRY_MS
  );
}

/** A clock corrected backwards counts as long ago, or it would stop the checks. */
function elapsed(since: number, now: number): number {
  return now < since ? Number.POSITIVE_INFINITY : now - since;
}
