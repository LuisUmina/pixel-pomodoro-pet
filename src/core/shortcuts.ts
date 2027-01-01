export type ShortcutAction = "toggle" | "skip" | "reset" | "ghost" | "mini" | "hide";

export interface ShortcutDefinition {
  readonly id: ShortcutAction;
  readonly defaultShortcut: string;
}

export type ShortcutMap = Record<ShortcutAction, string>;

// Display labels live in `i18n/strings.ts` (`shortcuts.*` keys) now that the
// settings panel is bilingual -- keeping an English-only copy here would be
// dead weight at best and a silent drift risk at worst.
export const SHORTCUT_DEFINITIONS: readonly ShortcutDefinition[] = [
  { id: "toggle", defaultShortcut: "Ctrl+Alt+Space" },
  { id: "skip", defaultShortcut: "Ctrl+Alt+N" },
  { id: "reset", defaultShortcut: "Ctrl+Alt+R" },
  { id: "ghost", defaultShortcut: "Ctrl+Alt+G" },
  { id: "mini", defaultShortcut: "Ctrl+Alt+Z" },
  { id: "hide", defaultShortcut: "Ctrl+Alt+H" },
];

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  toggle: "Ctrl+Alt+Space",
  skip: "Ctrl+Alt+N",
  reset: "Ctrl+Alt+R",
  ghost: "Ctrl+Alt+G",
  mini: "Ctrl+Alt+Z",
  hide: "Ctrl+Alt+H",
};

export function isShortcutAction(key: string): key is ShortcutAction {
  return SHORTCUT_DEFINITIONS.some((def) => def.id === key);
}

/**
 * Normalizes user-typed or captured key strings into canonical representation (e.g. "Ctrl+Alt+G").
 */
export function normalizeShortcut(str: string): string {
  if (!str) return "";
  const parts = str
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);

  const modifiers: string[] = [];
  let key = "";

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "ctrl" || lower === "control") {
      if (!modifiers.includes("Ctrl")) modifiers.push("Ctrl");
    } else if (lower === "alt" || lower === "option") {
      if (!modifiers.includes("Alt")) modifiers.push("Alt");
    } else if (lower === "shift") {
      if (!modifiers.includes("Shift")) modifiers.push("Shift");
    } else if (lower === "meta" || lower === "super" || lower === "cmd" || lower === "win") {
      if (!modifiers.includes("Super")) modifiers.push("Super");
    } else {
      if (lower === "space") {
        key = "Space";
      } else if (lower.length === 1) {
        key = lower.toUpperCase();
      } else {
        key = part.charAt(0).toUpperCase() + part.slice(1);
      }
    }
  }

  const MODIFIER_ORDER = ["Ctrl", "Alt", "Shift", "Super"];
  modifiers.sort((a, b) => MODIFIER_ORDER.indexOf(a) - MODIFIER_ORDER.indexOf(b));

  if (!key) return modifiers.join("+");
  return [...modifiers, key].join("+");
}

/**
 * Returns true if the shortcut string contains at least one primary (non-modifier) key.
 * (e.g. "Ctrl+Alt+G" -> true, "Ctrl+Alt" -> false).
 */
export function hasPrimaryKey(str: string): boolean {
  if (!str) return false;
  const parts = str
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  const MODIFIERS = ["ctrl", "control", "alt", "option", "shift", "meta", "super", "cmd", "win"];
  return parts.some((part) => !MODIFIERS.includes(part.toLowerCase()));
}

/**
 * Whether a combination is safe to claim system-wide.
 *
 * A global hotkey swallows its keys in every app, so a bare `Backspace` or
 * `Shift+E` would take that key away from the whole desktop. It needs Ctrl,
 * Alt or Super; the function keys are the exception, since nobody types them.
 *
 * Must stay in sync with `is_safe_global` in `src-tauri/src/shortcuts.rs`.
 */
export function isSafeGlobalShortcut(str: string): boolean {
  const parts = normalizeShortcut(str).split("+");
  const key = parts[parts.length - 1] ?? "";
  if (!hasPrimaryKey(key)) {
    return false;
  }

  return (
    /^F([1-9]|1\d|2[0-4])$/.test(key) ||
    parts.some((part) => part === "Ctrl" || part === "Alt" || part === "Super")
  );
}

/**
 * Checks for conflicts between actions in a shortcut map.
 * Returns a map from action ID to conflicting action ID (or null if no conflict).
 */
export function findShortcutConflicts(
  shortcuts: Record<string, string>,
): Record<ShortcutAction, ShortcutAction | null> {
  const normalizedMap: Partial<Record<ShortcutAction, string>> = {};
  for (const def of SHORTCUT_DEFINITIONS) {
    const raw = shortcuts[def.id];
    normalizedMap[def.id] = typeof raw === "string" ? normalizeShortcut(raw) : "";
  }

  const conflicts: Record<ShortcutAction, ShortcutAction | null> = {
    toggle: null,
    skip: null,
    reset: null,
    ghost: null,
    mini: null,
    hide: null,
  };

  const entries = Object.entries(normalizedMap) as Array<[ShortcutAction, string]>;

  for (let i = 0; i < entries.length; i++) {
    const itemA = entries[i];
    if (!itemA) continue;
    const [act1, val1] = itemA;
    if (!val1) continue;

    for (let j = i + 1; j < entries.length; j++) {
      const itemB = entries[j];
      if (!itemB) continue;
      const [act2, val2] = itemB;
      if (!val2) continue;

      if (val1.toLowerCase() === val2.toLowerCase()) {
        conflicts[act1] = act2;
        conflicts[act2] = act1;
      }
    }
  }

  return conflicts;
}

/**
 * Reads shortcut preferences defensively:
 * Validates each action shortcut. If invalid, unsafe to claim globally, or
 * conflicting, falls back to DEFAULT_SHORTCUTS.
 */
export function readShortcuts(value: unknown): ShortcutMap {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ...DEFAULT_SHORTCUTS };
  }

  const raw = value as Record<string, unknown>;
  const result: Partial<ShortcutMap> = {};

  for (const def of SHORTCUT_DEFINITIONS) {
    const val = raw[def.id];
    if (typeof val === "string" && isSafeGlobalShortcut(val)) {
      result[def.id] = normalizeShortcut(val);
    } else {
      result[def.id] = def.defaultShortcut;
    }
  }

  const fullMap = result as ShortcutMap;

  // Conflicting entries fall back to their defaults. Repeated because a
  // default can itself collide with another action's custom combination. The
  // defaults are distinct and each pass restores at least one more of them,
  // so one pass per action is always enough.
  for (let pass = 0; pass < SHORTCUT_DEFINITIONS.length; pass += 1) {
    const conflicts = findShortcutConflicts(fullMap);
    for (const def of SHORTCUT_DEFINITIONS) {
      if (conflicts[def.id] !== null) {
        fullMap[def.id] = def.defaultShortcut;
      }
    }
  }

  return fullMap;
}
