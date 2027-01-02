/**
 * Every on/off preference, mirroring `scale.ts` and `dim.ts`.
 *
 * Storage, backups, Restore Defaults and the settings panel all read this
 * table, so a new switch needs a row here, a `data-switch` checkbox in
 * `index.html` and its words in `i18n/strings.ts` -- and nothing that could be
 * forgotten halfway.
 */

interface SwitchDefinition {
  /** Where it starts on a new profile, or when a stored value is unreadable. */
  readonly initial: boolean;
  /**
   * Whether Restore Defaults puts it back with the rest of the panel. Mini mode
   * says no because it goes back along with the window's size, in `main.ts`.
   * The update check says no because someone who told the app not to go online
   * should not have that undone by a reset.
   */
  readonly restored: boolean;
}

const SWITCHES = {
  soundEnabled: { initial: true, restored: false },
  /** Focus counts up until the user ends it, instead of down to a bell. */
  flowMode: { initial: false, restored: true },
  /** Frame shrunk to just the mascot and the clock. */
  miniMode: { initial: false, restored: false },
  /** Floating checklist under the mascot, only shown while `miniMode` is on. */
  taskChecklist: { initial: false, restored: true },
  /** Whether the mascot livens up while the user types, in any app. */
  typingReaction: { initial: false, restored: true },
  /** Whether to ask GitHub, once a day, if there is a newer version. */
  updateCheck: { initial: true, restored: false },
} as const satisfies Readonly<Record<string, SwitchDefinition>>;

export type SwitchId = keyof typeof SWITCHES;

export type Switches = Readonly<Record<SwitchId, boolean>>;

export const SWITCH_IDS = Object.keys(SWITCHES) as readonly SwitchId[];

export const DEFAULT_SWITCHES: Switches = pick((id) => SWITCHES[id].initial);

export function isSwitchId(value: unknown): value is SwitchId {
  return typeof value === "string" && Object.hasOwn(SWITCHES, value);
}

/** Keeps the stored choices that are actually booleans; the rest start over. */
export function readSwitches(raw: Readonly<Record<string, unknown>>): Switches {
  return pick((id) => {
    const stored = raw[id];
    return typeof stored === "boolean" ? stored : DEFAULT_SWITCHES[id];
  });
}

/** What Restore Defaults leaves each switch at. */
export function restoreSwitches(current: Switches): Switches {
  return pick((id) => (SWITCHES[id].restored ? DEFAULT_SWITCHES[id] : current[id]));
}

export function sameSwitches(a: Switches, b: Switches): boolean {
  return SWITCH_IDS.every((id) => a[id] === b[id]);
}

function pick(value: (id: SwitchId) => boolean): Switches {
  return Object.fromEntries(SWITCH_IDS.map((id) => [id, value(id)])) as Switches;
}
