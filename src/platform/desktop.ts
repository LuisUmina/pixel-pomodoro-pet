import { isTypingPace, type TypingPace } from "../core/typing";
import type { TrayMenu } from "../i18n/tray-menu";
import { TYPING_EVENT, type ShellEvent } from "./events";

/**
 * Everything the UI needs from the desktop shell.
 *
 * Going through an interface keeps the Tauri imports in one file and lets
 * `npm run dev` open the widget in a plain browser, where every call is a
 * no-op instead of a crash.
 */
/** Cancelling is the user's choice and stays quiet; a failure has to be told. */
export type ExportResult = "saved" | "cancelled" | "failed";

export type ImportResult =
  | { readonly status: "read"; readonly content: string }
  | { readonly status: "cancelled" }
  | { readonly status: "failed" };

export interface DesktopBridge {
  /** False when running outside Tauri, e.g. a browser dev session. */
  readonly available: boolean;
  on(event: ShellEvent, handler: () => void): void;
  onTyping(handler: (pace: TypingPace) => void): void;
  /** Starts or stops noticing when the user types. Never what. */
  watchTyping(enabled: boolean): void;
  setClickThrough(enabled: boolean): void;
  /** Resizes the native window to match the widget's UI scale. */
  setScale(scale: number): void;
  /** Resizes the native window to an exact size, keeping its centre fixed. */
  resizeKeepCenter(width: number, height: number): void;
  /** Re-registers global hotkeys in the native shell. */
  updateShortcuts(
    shortcuts: Record<string, string>,
    options?: { bestEffort?: boolean },
  ): Promise<{ success: boolean; error?: string }>;
  /** Relabels the tray menu for the current language and hotkeys. */
  updateTray(menu: TrayMenu): void;
  /** Whether Windows opens the app when the user signs in. */
  autostart(): Promise<boolean>;
  /** Resolves with the state it ended up in, which may not be the one asked for. */
  setAutostart(enabled: boolean): Promise<boolean>;
  /** The tag of the latest published version, or null when it cannot be known. */
  latestRelease(): Promise<string | null>;
  /** Opens the download page in the user's browser. */
  openDownloads(): void;
  notify(title: string, body: string): void;
  hide(): void;
  exportBackup(jsonContent: string): Promise<ExportResult>;
  importBackup(): Promise<ImportResult>;
}

/** GitHub's public API. The request carries nothing about the user or the app. */
const LATEST_RELEASE_URL =
  "https://api.github.com/repos/LuisUmina/pixel-pomodoro-pet/releases/latest";

const LATEST_RELEASE_TIMEOUT_MS = 10_000;

const runningInTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function createTauriBridge(): DesktopBridge {
  // Imported lazily so the browser fallback never pulls the Tauri chunks in.
  const core = import("@tauri-apps/api/core");
  const event = import("@tauri-apps/api/event");
  const currentWindow = import("@tauri-apps/api/window");
  const notification = import("@tauri-apps/plugin-notification");
  const dialog = import("@tauri-apps/plugin-dialog");
  const fs = import("@tauri-apps/plugin-fs");

  let notificationsAllowed: Promise<boolean> | null = null;

  async function canNotify(): Promise<boolean> {
    const api = await notification;
    notificationsAllowed ??= api
      .isPermissionGranted()
      .then(async (granted) =>
        granted ? true : (await api.requestPermission()) === "granted",
      )
      .catch(() => false);

    return notificationsAllowed;
  }

  return {
    available: true,

    on(name, handler) {
      void event.then((api) => api.listen(name, () => handler()));
    },

    onTyping(handler) {
      void event.then((api) =>
        api.listen(TYPING_EVENT, ({ payload }) => {
          if (isTypingPace(payload)) {
            handler(payload);
          }
        }),
      );
    },

    watchTyping(enabled) {
      void core.then((api) => api.invoke("watch_typing", { enabled }));
    },

    setClickThrough(enabled) {
      void core.then((api) => api.invoke("set_click_through", { enabled }));
    },

    setScale(scale) {
      void core.then((api) => api.invoke("set_widget_scale", { scale }));
    },

    resizeKeepCenter(width, height) {
      void core.then((api) => api.invoke("resize_keep_center", { width, height }));
    },

    async updateShortcuts(shortcuts, options) {
      const api = await core;
      try {
        await api.invoke("update_shortcuts", {
          shortcuts,
          bestEffort: options?.bestEffort ?? false,
        });
        return { success: true };
      } catch (err: unknown) {
        return { success: false, error: String(err) };
      }
    },

    updateTray(menu) {
      void core.then((api) => api.invoke("update_tray", { menu }));
    },

    async autostart() {
      try {
        return await (await core).invoke<boolean>("autostart_enabled");
      } catch (err) {
        console.error("Could not read the autostart entry", err);
        return false;
      }
    },

    async setAutostart(enabled) {
      try {
        return await (await core).invoke<boolean>("set_autostart", { enabled });
      } catch (err) {
        console.error("Could not change the autostart entry", err);
        return this.autostart();
      }
    },

    async latestRelease() {
      try {
        const response = await fetch(LATEST_RELEASE_URL, {
          cache: "no-store",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          signal: AbortSignal.timeout(LATEST_RELEASE_TIMEOUT_MS),
        });
        const release: unknown = response.ok ? await response.json() : null;
        const tag = (release as { tag_name?: unknown } | null)?.tag_name;
        return typeof tag === "string" ? tag : null;
      } catch {
        // Offline is normal, and not something to bother anyone with.
        return null;
      }
    },

    openDownloads() {
      void core.then((api) => api.invoke("open_downloads"));
    },

    notify(title, body) {
      void (async () => {
        if (await canNotify()) {
          (await notification).sendNotification({ title, body });
        }
      })();
    },

    hide() {
      void currentWindow.then((api) => api.getCurrentWindow().hide());
    },

    async exportBackup(jsonContent) {
      try {
        const dialogApi = await dialog;
        const fsApi = await fs;
        const filePath = await dialogApi.save({
          defaultPath: "pixel-pomodoro-pet-backup.json",
          filters: [{ name: "JSON", extensions: ["json"] }],
        });

        if (filePath && typeof filePath === "string") {
          await fsApi.writeTextFile(filePath, jsonContent);
          return "saved";
        }
        return "cancelled";
      } catch (err) {
        console.error("Export backup failed", err);
        return "failed";
      }
    },

    async importBackup() {
      try {
        const dialogApi = await dialog;
        const fsApi = await fs;
        const filePath = await dialogApi.open({
          multiple: false,
          filters: [{ name: "JSON", extensions: ["json"] }],
        });

        if (filePath && typeof filePath === "string") {
          return { status: "read", content: await fsApi.readTextFile(filePath) };
        }
        return { status: "cancelled" };
      } catch (err) {
        console.error("Import backup failed", err);
        return { status: "failed" };
      }
    },
  };
}

function createBrowserBridge(): DesktopBridge {
  return {
    available: false,
    on() {},
    onTyping() {},
    watchTyping() {},
    setClickThrough() {},
    setScale() {},
    resizeKeepCenter() {},
    updateShortcuts() {
      return Promise.resolve({ success: true });
    },
    updateTray() {},
    autostart: () => Promise.resolve(false),
    setAutostart: (enabled) => Promise.resolve(enabled),
    // A page opened with `npm run dev` is not an installed version.
    latestRelease: () => Promise.resolve(null),
    openDownloads() {},
    notify(title, body) {
      console.info(`[notification] ${title} — ${body}`);
    },
    hide() {},
    async exportBackup(jsonContent) {
      try {
        const blob = new Blob([jsonContent], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "pixel-pomodoro-pet-backup.json";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        return "saved";
      } catch {
        return "failed";
      }
    },
    async importBackup() {
      return new Promise<ImportResult>((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".json";
        input.oncancel = () => resolve({ status: "cancelled" });
        input.onchange = () => {
          const file = input.files?.[0];
          if (!file) {
            resolve({ status: "cancelled" });
            return;
          }
          const reader = new FileReader();
          reader.onload = () => resolve({ status: "read", content: reader.result as string });
          reader.onerror = () => resolve({ status: "failed" });
          reader.readAsText(file);
        };
        input.click();
      });
    },
  };
}

export const desktop: DesktopBridge = runningInTauri
  ? createTauriBridge()
  : createBrowserBridge();
