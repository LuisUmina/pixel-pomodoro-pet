import { INITIAL_UPDATE, parseVersion, type UpdateState } from "../core/update-check";
import type { JsonStore } from "./persistence";

const STORAGE_KEY = "pixel-pomodoro-pet:update";

/** Anything malformed falls back to "never asked", which only costs one check. */
export function loadUpdate(store: JsonStore): UpdateState {
  const raw = store.get(STORAGE_KEY);
  if (typeof raw !== "object" || raw === null) {
    return INITIAL_UPDATE;
  }

  const { checkedAt, latest, announced } = raw as Record<string, unknown>;
  return {
    checkedAt:
      typeof checkedAt === "number" && Number.isFinite(checkedAt) && checkedAt > 0 ? checkedAt : 0,
    latest: parseVersion(latest) ?? "",
    announced: parseVersion(announced) ?? "",
  };
}

export function saveUpdate(store: JsonStore, state: UpdateState): void {
  store.set(STORAGE_KEY, state);
}
