import { describe, expect, it } from "vitest";

import {
  INITIAL_UPDATE,
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_RETRY_MS,
  isNewer,
  parseVersion,
  updateCheckDue,
} from "../src/core/update-check";
import { UI_STRINGS } from "../src/i18n/strings";
import { MAX_LINE_LENGTH } from "../src/messages/types";
import { memoryStore } from "../src/store/persistence";
import { loadUpdate, saveUpdate } from "../src/store/update";

const NOW = 1_800_000_000_000;

describe("parseVersion", () => {
  it("takes a release tag with or without the v", () => {
    expect(parseVersion("v0.3.0")).toBe("0.3.0");
    expect(parseVersion("10.20.30")).toBe("10.20.30");
  });

  it.each(["", "latest", "v1.2", "v1.2.3-beta", "v1.2.3\n<b>", "1.2.3.4", null, 3])(
    "rejects %j",
    (tag) => {
      expect(parseVersion(tag)).toBeNull();
    },
  );
});

describe("isNewer", () => {
  it.each([
    ["0.3.0", "0.2.0", true],
    ["0.2.1", "0.2.0", true],
    ["1.0.0", "0.9.9", true],
    // Compared as numbers: as text, "10" would sort before "9".
    ["0.10.0", "0.9.0", true],
    ["0.2.0", "0.2.0", false],
    ["0.1.9", "0.2.0", false],
    ["", "0.2.0", false],
  ])("%s over %s is %s", (candidate, current, expected) => {
    expect(isNewer(candidate, current)).toBe(expected);
  });
});

describe("updateCheckDue", () => {
  const answered = { ...INITIAL_UPDATE, checkedAt: NOW };

  it("asks on a first run, then once a day", () => {
    expect(updateCheckDue(INITIAL_UPDATE, 0, NOW)).toBe(true);
    expect(updateCheckDue(answered, NOW, NOW + UPDATE_CHECK_INTERVAL_MS - 1)).toBe(false);
    expect(updateCheckDue(answered, NOW, NOW + UPDATE_CHECK_INTERVAL_MS)).toBe(true);
  });

  it("waits before asking again when nobody answered", () => {
    expect(updateCheckDue(INITIAL_UPDATE, NOW, NOW + UPDATE_RETRY_MS - 1)).toBe(false);
    expect(updateCheckDue(INITIAL_UPDATE, NOW, NOW + UPDATE_RETRY_MS)).toBe(true);
  });

  it("is not stopped for years by a clock that was ahead", () => {
    expect(updateCheckDue(answered, 0, NOW - 1)).toBe(true);
  });
});

describe("the announcement", () => {
  it("fits the bubble in both languages", () => {
    for (const text of Object.values(UI_STRINGS["update.announce"])) {
      expect(text.replace("{version}", "10.20.30").length).toBeLessThanOrEqual(MAX_LINE_LENGTH);
    }
  });
});

describe("store/update", () => {
  it("round-trips through a store", () => {
    const store = memoryStore();
    const state = { checkedAt: NOW, latest: "0.3.0", announced: "0.2.1" };
    saveUpdate(store, state);

    expect(loadUpdate(store)).toEqual(state);
  });

  it("drops what it cannot trust", () => {
    const store = memoryStore();
    expect(loadUpdate(store)).toEqual(INITIAL_UPDATE);

    store.set("pixel-pomodoro-pet:update", { checkedAt: "x", latest: "<b>", announced: 3 });
    expect(loadUpdate(store)).toEqual(INITIAL_UPDATE);
  });
});
