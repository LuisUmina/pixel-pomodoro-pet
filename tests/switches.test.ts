import { describe, expect, it } from "vitest";

import { defaultPreferences, isImportablePreferences } from "../src/store/preferences";
import {
  DEFAULT_SWITCHES,
  SWITCH_IDS,
  isSwitchId,
  readSwitches,
  restoreSwitches,
  type Switches,
} from "../src/switches";

const FLIPPED = Object.fromEntries(
  SWITCH_IDS.map((id) => [id, !DEFAULT_SWITCHES[id]]),
) as Switches;

describe("switches", () => {
  it("ships with the values people already have", () => {
    expect(DEFAULT_SWITCHES).toEqual({
      soundEnabled: true,
      flowMode: false,
      miniMode: false,
      taskChecklist: false,
      typingReaction: false,
      updateCheck: true,
    });
  });

  it("reads back every stored choice", () => {
    expect(readSwitches({ ...FLIPPED })).toEqual(FLIPPED);
  });

  it("starts over on a missing or malformed value, and drops what it does not know", () => {
    expect(readSwitches({ miniMode: "yes", updateCheck: 0, retired: true })).toEqual(
      DEFAULT_SWITCHES,
    );
  });

  it("restores what the panel resets and leaves the rest to the user", () => {
    expect(restoreSwitches(FLIPPED)).toEqual({
      ...FLIPPED,
      flowMode: false,
      taskChecklist: false,
      typingReaction: false,
    });
  });

  it("only recognizes its own ids", () => {
    expect(isSwitchId("miniMode")).toBe(true);
    expect(isSwitchId("toString")).toBe(false);
    expect(isSwitchId(undefined)).toBe(false);
  });
});

describe("switches in a backup", () => {
  it.each(SWITCH_IDS)("accepts one that only carries %s", (id) => {
    expect(isImportablePreferences({ [id]: false })).toBe(true);
    expect(isImportablePreferences({ [id]: "false" })).toBe(false);
  });

  it("accepts the untouched profile a fresh export writes", () => {
    expect(isImportablePreferences(defaultPreferences("2027-01-01"))).toBe(true);
  });
});
