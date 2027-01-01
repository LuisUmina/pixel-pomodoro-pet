import type { ShortcutMap } from "../core/shortcuts";
import type { Language } from "./language";
import { t } from "./strings";

/** Ids of the tray menu items. Mirror of `src-tauri/src/tray.rs`. */
export type TrayItemId = "toggle" | "skip" | "reset" | "ghost" | "mini" | "show" | "quit";

export interface TrayItem {
  readonly text: string;
  /** Shown next to the text; null for an item without a hotkey. */
  readonly accelerator: string | null;
}

export type TrayMenu = Readonly<Record<TrayItemId, TrayItem>>;

/** The tray menu in the app's language, showing the hotkeys currently set. */
export function trayMenu(language: Language, shortcuts: ShortcutMap): TrayMenu {
  return {
    toggle: { text: t("shortcuts.toggle", language), accelerator: shortcuts.toggle },
    skip: { text: t("shortcuts.skip", language), accelerator: shortcuts.skip },
    reset: { text: t("shortcuts.reset", language), accelerator: shortcuts.reset },
    ghost: { text: t("shortcuts.ghost", language), accelerator: shortcuts.ghost },
    mini: { text: t("shortcuts.mini", language), accelerator: shortcuts.mini },
    show: { text: t("tray.show", language), accelerator: shortcuts.hide },
    quit: { text: t("tray.quit", language), accelerator: null },
  };
}
