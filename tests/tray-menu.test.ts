import { describe, expect, it } from "vitest";

import { DEFAULT_SHORTCUTS } from "../src/core/shortcuts";
import { trayMenu } from "../src/i18n/tray-menu";

describe("trayMenu", () => {
  it("shows the hotkeys currently set, not the shipped ones", () => {
    const menu = trayMenu("en", { ...DEFAULT_SHORTCUTS, toggle: "Ctrl+Alt+P", hide: "F9" });

    expect(menu.toggle.accelerator).toBe("Ctrl+Alt+P");
    expect(menu.show.accelerator).toBe("F9");
    expect(menu.skip.accelerator).toBe(DEFAULT_SHORTCUTS.skip);
    expect(menu.quit.accelerator).toBeNull();
  });

  it("follows the language", () => {
    expect(trayMenu("en", DEFAULT_SHORTCUTS).quit.text).toBe("Quit");
    expect(trayMenu("es", DEFAULT_SHORTCUTS).quit.text).toBe("Salir");
  });
});
