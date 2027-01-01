import { describe, expect, it } from "vitest";

import {
  ENERGIZED_STREAK_DAYS,
  REST_GAP_MS,
  WEARY_BREAK_GAP_MS,
  WEARY_COMPLETED_TODAY,
  computeMood,
  noteWork,
  stretchMs,
  type MoodInput,
  type WorkStretch,
} from "../src/core/mood";

function input(extra: Partial<MoodInput> = {}): MoodInput {
  return { completedToday: 1, currentStreak: 0, msSinceBreak: 0, ...extra };
}

describe("computeMood", () => {
  it("defaults to steady", () => {
    expect(computeMood(input())).toBe("steady");
  });

  it("goes weary after too long without a real break", () => {
    expect(computeMood(input({ msSinceBreak: WEARY_BREAK_GAP_MS - 1 }))).toBe("steady");
    expect(computeMood(input({ msSinceBreak: WEARY_BREAK_GAP_MS }))).toBe("weary");
  });

  it("goes weary after enough pomodoros in one day, break or no break", () => {
    expect(computeMood(input({ completedToday: WEARY_COMPLETED_TODAY - 1 }))).toBe("steady");
    expect(computeMood(input({ completedToday: WEARY_COMPLETED_TODAY }))).toBe("weary");
  });

  it("goes energized on a long enough streak", () => {
    expect(computeMood(input({ currentStreak: ENERGIZED_STREAK_DAYS - 1 }))).toBe("steady");
    expect(computeMood(input({ currentStreak: ENERGIZED_STREAK_DAYS }))).toBe("energized");
  });

  it("weary wins over a good streak -- tiredness is the more urgent thing to notice", () => {
    expect(
      computeMood(
        input({ currentStreak: ENERGIZED_STREAK_DAYS, msSinceBreak: WEARY_BREAK_GAP_MS }),
      ),
    ).toBe("weary");
  });
});

describe("work stretch", () => {
  const MINUTE = 60_000;

  /** Focus noted every minute over `[from, to]`. */
  function work(stretch: WorkStretch | null, from: number, to: number): WorkStretch | null {
    let next = stretch;
    for (let now = from; now <= to; now += MINUTE) {
      next = noteWork(next, now);
    }
    return next;
  }

  it("is zero before any work", () => {
    expect(stretchMs(null, 5 * WEARY_BREAK_GAP_MS)).toBe(0);
  });

  it("keeps running through a pause too short to rest in", () => {
    const first = work(null, 0, 60 * MINUTE);
    const second = work(first, 70 * MINUTE, 120 * MINUTE);

    expect(stretchMs(second, 120 * MINUTE)).toBe(120 * MINUTE);
  });

  it("starts over after a long enough rest", () => {
    const first = work(null, 0, 60 * MINUTE);
    const resumed = 60 * MINUTE + REST_GAP_MS;

    expect(stretchMs(work(first, resumed, resumed + 10 * MINUTE), resumed + 10 * MINUTE)).toBe(
      10 * MINUTE,
    );
  });

  it("does not leave the mascot weary after a night sitting idle", () => {
    const evening = work(null, 0, WEARY_BREAK_GAP_MS);
    const weary = stretchMs(evening, WEARY_BREAK_GAP_MS);
    const morning = stretchMs(evening, WEARY_BREAK_GAP_MS + 9 * 60 * MINUTE);

    expect(computeMood(input({ msSinceBreak: weary }))).toBe("weary");
    expect(computeMood(input({ msSinceBreak: morning }))).toBe("steady");
  });
});
