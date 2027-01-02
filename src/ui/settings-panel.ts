import { version } from "../../package.json";
import { DEFAULT_SETTINGS } from "../core/pomodoro";
import {
  CUSTOM_REMINDER_MAX_MINUTES,
  CUSTOM_REMINDER_TEXT_MAX_LENGTH,
  type CustomReminder,
} from "../core/reminders";
import { QUIET_PRESETS, formatQuiet } from "../core/quiet";
import type { Phase, PomodoroSettings } from "../core/types";
import { DAILY_GOAL_PRESETS, formatDailyGoal } from "../dailyGoal";
import { DIM_OPACITY_PRESETS, formatDimOpacity } from "../dim";
import { petHintTitle, shortcutUpdateFailedMessage } from "../i18n/chrome-titles";
import { DEFAULT_LANGUAGE, LANGUAGES, type Language } from "../i18n/language";
import { t, type UiStringKey } from "../i18n/strings";
import { reminderPacksFor } from "../messages/reminders";
import { VOICES, type Voice } from "../messages/types";
import { UI_SCALE_PRESETS, formatScale } from "../scale";
import { CHARACTERS, getCharacter } from "../sprites/characters";
import type { Theme } from "../sprites/themes";
import { isSwitchId, sameSwitches, type SwitchId, type Switches } from "../switches";
import {
  SHORTCUT_DEFINITIONS,
  findShortcutConflicts,
  isSafeGlobalShortcut,
  normalizeShortcut,
  type ShortcutAction,
  type ShortcutMap,
} from "../core/shortcuts";
import { ConfirmButton } from "./confirm-button";
import { actionElement, element } from "./dom";
import { PetCanvas } from "./pet-canvas";

export interface SettingsPanelActions {
  changeSettings(settings: PomodoroSettings): void;
  changeScale(scale: number): void;
  changeVoice(voice: Voice): void;
  changeLanguage(language: Language): void;
  changeReminder(id: string, enabled: boolean): void;
  changeCustomReminders(reminders: readonly CustomReminder[]): void;
  changeShortcuts(shortcuts: ShortcutMap): Promise<{ success: boolean; error?: string }>;
  /** Minutes of silence from now; 0 turns it back off. */
  changeQuiet(minutes: number): void;
  changeCharacter(id: string): void;
  changeSwitch(id: SwitchId, enabled: boolean): void;
  /** Asked of Windows each time the panel opens; it can change behind our back. */
  viewAutostart(): Promise<boolean>;
  changeAutostart(enabled: boolean): Promise<boolean>;
  openDownloads(): void;
  /** Opacity while auto-faded; 0 turns auto-fade off. */
  changeDimOpacity(value: number): void;
  /** Pomodoros that make a good day; 0 turns the goal off. */
  changeDailyGoal(value: number): void;
  /** Everything this panel controls, not just the durations. */
  restoreDefaults(): void;
  exportData(): void;
  importData(): void;
}

export interface SettingsModel extends Switches {
  readonly settings: PomodoroSettings;
  readonly uiScale: number;
  readonly voice: Voice;
  readonly language: Language;
  readonly reminders: Readonly<Record<string, boolean>>;
  readonly customReminders: readonly CustomReminder[];
  readonly shortcuts: ShortcutMap;
  readonly quietMinutesLeft: number;
  readonly characterId: string;
  /** A newer version than the one running; null when there is none to offer. */
  readonly newVersion: string | null;
  readonly dimOpacity: number;
  readonly dailyGoal: number;
  readonly theme: Theme;
}

const MIN_MINUTES = 1;
const MAX_MINUTES = 180;
const MIN_ROUNDS = 1;
const MAX_ROUNDS = 12;

// Voice badges read as short codes, the same way a character badge (DUCK,
// PULPO...) does, so they stay untranslated on purpose — see
// `i18n/strings.ts`'s own note on that choice.
const VOICE_LABELS: Readonly<Record<Voice, string>> = {
  dev: "DEV",
  hype: "HYPE",
  plain: "PLAIN",
  medic: "MEDIC",
  off: "OFF",
};

const VOICE_HINT_KEYS: Readonly<Record<Voice, UiStringKey>> = {
  dev: "voice.dev.hint",
  hype: "voice.hype.hint",
  plain: "voice.plain.hint",
  medic: "voice.medic.hint",
  off: "voice.off.hint",
};

const LANGUAGE_LABEL_KEYS: Readonly<Record<Language, UiStringKey>> = {
  en: "language.en",
  es: "language.es",
};

const PHASE_WORD_KEYS: Readonly<Record<Phase, UiStringKey>> = {
  focus: "phase.focus",
  shortBreak: "phase.breaks",
  longBreak: "phase.breaks",
};

const SHORTCUT_LABEL_KEYS: Readonly<Record<ShortcutAction, UiStringKey>> = {
  toggle: "shortcuts.toggle",
  skip: "shortcuts.skip",
  reset: "shortcuts.reset",
  ghost: "shortcuts.ghost",
  mini: "shortcuts.mini",
  hide: "shortcuts.hide",
};

/** The durations and widget size, behind the gear button. */
export class SettingsPanel {
  readonly #root: HTMLElement;
  readonly #focus: HTMLInputElement;
  readonly #shortBreak: HTMLInputElement;
  readonly #longBreak: HTMLInputElement;
  readonly #rounds: HTMLInputElement;
  readonly #autoBreaks: HTMLInputElement;
  readonly #autoFocus: HTMLInputElement;
  readonly #switches: ReadonlyMap<SwitchId, HTMLInputElement>;
  readonly #autostart: HTMLInputElement;
  readonly #autostartError: HTMLElement;
  readonly #update: HTMLElement;
  readonly #updateText: HTMLElement;
  readonly #sizes: HTMLElement;
  readonly #voices: HTMLElement;
  readonly #languages: HTMLElement;
  readonly #reminders: HTMLElement;
  readonly #customReminders: HTMLElement;
  readonly #customReminderScreen: HTMLElement;
  readonly #shortcuts: HTMLElement;
  readonly #shortcutsError: HTMLElement;
  readonly #quiet: HTMLElement;
  readonly #pets: HTMLElement;
  readonly #dims: HTMLElement;
  readonly #goals: HTMLElement;
  readonly #petPreview: PetCanvas;
  readonly #confirmButtons: readonly ConfirmButton[];
  readonly #backupStatus: HTMLElement;

  readonly #sizeButtons = new Map<number, HTMLButtonElement>();
  readonly #voiceButtons = new Map<Voice, HTMLButtonElement>();
  readonly #languageButtons = new Map<Language, HTMLButtonElement>();
  readonly #reminderBoxes = new Map<string, HTMLInputElement>();
  readonly #shortcutInputs = new Map<ShortcutAction, HTMLInputElement>();
  readonly #quietButtons = new Map<number, HTMLButtonElement>();
  readonly #petButtons = new Map<string, HTMLButtonElement>();
  readonly #dimButtons = new Map<number, HTMLButtonElement>();
  readonly #goalButtons = new Map<number, HTMLButtonElement>();

  #settings: PomodoroSettings = DEFAULT_SETTINGS;
  #scale = 1;
  #language: Language = DEFAULT_LANGUAGE;
  #lastShortcuts: ShortcutMap | null = null;
  #lastModel: SettingsModel | null = null;
  #lastCustomRemindersSignature = "";
  #lastCustomRemindersDisabled: boolean | null = null;
  #forceSync = true;

  constructor(private readonly actions: SettingsPanelActions) {
    this.#root = element("settings");
    this.#focus = element<HTMLInputElement>("set-focus");
    this.#shortBreak = element<HTMLInputElement>("set-short");
    this.#longBreak = element<HTMLInputElement>("set-long");
    this.#rounds = element<HTMLInputElement>("set-rounds");
    this.#autoBreaks = element<HTMLInputElement>("set-auto-breaks");
    this.#autoFocus = element<HTMLInputElement>("set-auto-focus");
    this.#switches = switchInputs(this.#root);
    this.#autostart = element<HTMLInputElement>("set-autostart");
    this.#autostartError = element("set-autostart-error");
    this.#update = element("set-update");
    this.#updateText = element("set-update-text");
    element("set-app-version").textContent = `v${version}`;
    this.#sizes = element("set-sizes");
    this.#voices = element("set-voice");
    this.#languages = element("set-language");
    this.#reminders = element("set-reminders");
    this.#customReminders = element("set-custom-reminders");
    this.#customReminderScreen = element("custom-reminder-screen");
    this.#shortcuts = element("set-shortcuts");
    this.#shortcutsError = element("set-shortcuts-error");
    this.#quiet = element("set-quiet");
    this.#pets = element("set-pet");
    this.#dims = element("set-dim");
    this.#goals = element("set-goal");
    this.#petPreview = new PetCanvas(
      element<HTMLCanvasElement>("set-pet-preview"),
      undefined,
      1,
    );

    for (const input of this.#numberInputs()) {
      // `input` reacts as you type but leaves the field alone; `change` fires
      // on blur, which is the right moment to normalise what was typed.
      input.addEventListener("input", () => this.#emit());
      input.addEventListener("change", () => {
        this.#emit();
        this.#writeSettings();
      });
    }

    for (const toggle of [this.#autoBreaks, this.#autoFocus]) {
      toggle.addEventListener("change", () => this.#emit());
    }

    for (const [id, input] of this.#switches) {
      input.addEventListener("change", () => this.actions.changeSwitch(id, input.checked));
    }
    this.#autostart.addEventListener("change", () => void this.#changeAutostart());
    element("set-update-open").addEventListener("click", () => this.actions.openDownloads());

    const exportBtn = this.#root.querySelector<HTMLButtonElement>('[data-action="export-data"]');
    exportBtn?.addEventListener("click", () => this.actions.exportData());

    this.#backupStatus = element("set-backup-status");
    this.#confirmButtons = [
      new ConfirmButton(actionElement("import-data"), {
        label: () => t("settings.importData", this.#language),
        question: () => t("settings.importConfirm", this.#language),
        onConfirm: () => this.actions.importData(),
      }),
      new ConfirmButton(actionElement("defaults"), {
        label: () => t("settings.restoreDefaults", this.#language),
        question: () => t("settings.restoreConfirm", this.#language),
        onConfirm: () => this.#restoreDefaults(),
      }),
    ];

    this.#buildSizeButtons();
    this.#buildVoiceButtons();
    this.#buildLanguageButtons();
    this.#buildReminderRows();
    this.#buildCustomReminderEditor();
    this.#buildShortcutRows();
    this.#buildQuietButtons();
    this.#buildPetButtons();
    this.#buildDimButtons();
    this.#buildGoalButtons();
  }

  get isOpen(): boolean {
    return !this.#root.hidden;
  }

  toggle(): void {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  open(): void {
    this.#forceSync = true;
    this.#root.hidden = false;
    this.#petPreview.start();
    void this.#readAutostart();
  }

  /** The box waits for Windows, so it never shows a state nobody confirmed. */
  async #readAutostart(): Promise<void> {
    this.#autostartError.hidden = true;
    this.#autostart.disabled = true;
    this.#autostart.checked = await this.actions.viewAutostart();
    this.#autostart.disabled = false;
  }

  async #changeAutostart(): Promise<void> {
    const wanted = this.#autostart.checked;
    this.#autostart.disabled = true;
    const actual = await this.actions.changeAutostart(wanted);
    this.#autostart.checked = actual;
    this.#autostart.disabled = false;
    this.#autostartError.hidden = actual === wanted;
  }

  close(): void {
    this.#root.hidden = true;
    this.#petPreview.stop();
    this.#customReminderScreen.hidden = true;
    this.#disarmConfirmButtons();
    this.#backupStatus.textContent = "";
  }

  /** How an export or import went, next to the buttons that started it. */
  showBackupStatus(message: string, failed: boolean): void {
    this.#backupStatus.textContent = message;
    this.#backupStatus.dataset["failed"] = String(failed);
    this.#backupStatus.scrollIntoView({ block: "nearest" });
  }

  #disarmConfirmButtons(): void {
    for (const button of this.#confirmButtons) {
      button.disarm();
    }
  }

  #restoreDefaults(): void {
    this.#forceSync = true;
    this.actions.restoreDefaults();
  }

  render(model: SettingsModel): void {
    if (!this.#forceSync && this.#lastModel !== null && sameSettingsModel(this.#lastModel, model)) {
      return;
    }

    const forceSync = this.#forceSync;
    const prevModel = this.#lastModel;
    const languageChanged = model.language !== this.#language;

    this.#forceSync = false;
    this.#lastModel = model;
    this.#settings = model.settings;
    this.#scale = model.uiScale;
    this.#lastShortcuts = model.shortcuts;
    this.#writeSettings();

    if (languageChanged) {
      this.#language = model.language;
      this.#disarmConfirmButtons();
      // These are built once and only ever carry the words a language
      // change would touch -- rebuilding them beats threading a relabel
      // path through every row just for the rare moment the toggle is hit.
      this.#buildReminderRows();
      this.#buildShortcutRows();
      for (const [voice, button] of this.#voiceButtons) {
        button.title = t(VOICE_HINT_KEYS[voice], this.#language);
      }
      for (const [id, button] of this.#petButtons) {
        button.title = petHintTitle(id, this.#language, button.title);
      }
    }

    for (const [preset, button] of this.#sizeButtons) {
      button.setAttribute("aria-pressed", String(Math.abs(preset - model.uiScale) < 0.005));
    }

    for (const [candidate, button] of this.#voiceButtons) {
      button.setAttribute("aria-pressed", String(candidate === model.voice));
    }

    for (const [candidate, button] of this.#languageButtons) {
      button.setAttribute("aria-pressed", String(candidate === model.language));
    }

    for (const [id, box] of this.#reminderBoxes) {
      box.checked = model.reminders[id] === true;
      // Reminders arrive by the same bubble, so a silenced mascot delivers
      // none of them; saying so beats letting the switches look live.
      box.disabled = model.voice === "off";
    }
    this.#renderCustomReminders(
      model.customReminders,
      model.voice === "off",
      forceSync || languageChanged,
    );

    if (
      forceSync ||
      languageChanged ||
      prevModel === null ||
      !sameShortcuts(prevModel.shortcuts, model.shortcuts)
    ) {
      for (const [id, input] of this.#shortcutInputs) {
        if (document.activeElement !== input) {
          input.value = model.shortcuts[id] ?? "";
          input.classList.remove("shortcut__input--error");
        }
      }
      this.#shortcutsError.hidden = true;
    }

    const active = activeQuietPreset(model.quietMinutesLeft);
    for (const [preset, button] of this.#quietButtons) {
      button.setAttribute("aria-pressed", String(preset === active));
    }

    for (const [id, button] of this.#petButtons) {
      button.setAttribute("aria-pressed", String(id === model.characterId));
    }
    this.#petPreview.setCharacter(getCharacter(model.characterId));
    this.#petPreview.setPalette(model.theme.sprite);
    this.#petPreview.setState("idle");

    for (const [preset, button] of this.#dimButtons) {
      button.setAttribute("aria-pressed", String(Math.abs(preset - model.dimOpacity) < 0.005));
    }

    for (const [preset, button] of this.#goalButtons) {
      button.setAttribute("aria-pressed", String(preset === model.dailyGoal));
    }

    for (const [id, input] of this.#switches) {
      input.checked = model[id];
    }
    this.#update.hidden = model.newVersion === null;
    this.#updateText.textContent = t("update.available", this.#language).replace(
      "{version}",
      model.newVersion ?? "",
    );
  }

  #numberInputs(): readonly HTMLInputElement[] {
    return [this.#focus, this.#shortBreak, this.#longBreak, this.#rounds];
  }

  /** Pushes the model back into the fields, clamped. */
  #writeSettings(): void {
    write(this.#focus, this.#settings.focusMinutes);
    write(this.#shortBreak, this.#settings.shortBreakMinutes);
    write(this.#longBreak, this.#settings.longBreakMinutes);
    write(this.#rounds, this.#settings.roundsPerCycle);
    this.#autoBreaks.checked = this.#settings.autoStartBreaks;
    this.#autoFocus.checked = this.#settings.autoStartFocus;
  }

  #emit(): void {
    this.actions.changeSettings({
      focusMinutes: read(this.#focus, this.#settings.focusMinutes, MIN_MINUTES, MAX_MINUTES),
      shortBreakMinutes: read(
        this.#shortBreak,
        this.#settings.shortBreakMinutes,
        MIN_MINUTES,
        MAX_MINUTES,
      ),
      longBreakMinutes: read(
        this.#longBreak,
        this.#settings.longBreakMinutes,
        MIN_MINUTES,
        MAX_MINUTES,
      ),
      roundsPerCycle: read(
        this.#rounds,
        this.#settings.roundsPerCycle,
        MIN_ROUNDS,
        MAX_ROUNDS,
      ),
      autoStartBreaks: this.#autoBreaks.checked,
      autoStartFocus: this.#autoFocus.checked,
    });
  }

  #buildSizeButtons(): void {
    for (const preset of UI_SCALE_PRESETS) {
      const button = chip(formatScale(preset), () => this.actions.changeScale(preset));
      button.setAttribute("aria-pressed", String(preset === this.#scale));

      this.#sizeButtons.set(preset, button);
      this.#sizes.append(button);
    }
  }

  #buildVoiceButtons(): void {
    for (const voice of VOICES) {
      const button = chip(VOICE_LABELS[voice], () => this.actions.changeVoice(voice));
      button.title = t(VOICE_HINT_KEYS[voice], this.#language);

      this.#voiceButtons.set(voice, button);
      this.#voices.append(button);
    }
  }

  #buildLanguageButtons(): void {
    for (const language of LANGUAGES) {
      const button = chip(t(LANGUAGE_LABEL_KEYS[language], this.#language), () =>
        this.actions.changeLanguage(language),
      );

      this.#languageButtons.set(language, button);
      this.#languages.append(button);
    }
  }

  /**
   * Rebuildable, not just buildable: a language change swaps every pack's
   * label and hint, so this runs again on the toggle rather than only once
   * from the constructor.
   */
  #buildReminderRows(): void {
    this.#reminderBoxes.clear();
    this.#reminders.replaceChildren();

    for (const pack of reminderPacksFor(this.#language)) {
      const row = document.createElement("label");
      row.className = "reminder";
      row.title = pack.hint;

      const box = document.createElement("input");
      box.type = "checkbox";
      box.addEventListener("change", () =>
        this.actions.changeReminder(pack.id, box.checked),
      );

      const label = document.createElement("span");
      label.className = "reminder__label";
      label.textContent = pack.label;

      const when = document.createElement("span");
      when.className = "reminder__when";
      when.textContent = `${pack.everyMinutes}m · ${phaseWord(pack.phases, this.#language)}`;

      row.append(box, label, when);
      this.#reminderBoxes.set(pack.id, box);
      this.#reminders.append(row);
    }
  }

  #buildCustomReminderEditor(): void {
    const add = element<HTMLButtonElement>("custom-reminder-add");
    element("custom-reminder-open").addEventListener("click", () => {
      this.#customReminderScreen.hidden = false;
    });
    element("custom-reminder-back").addEventListener("click", () => {
      this.#customReminderScreen.hidden = true;
    });
    add.addEventListener("click", () => {
      const text = element<HTMLInputElement>("custom-reminder-text").value.trim();
      const cadence = element<HTMLInputElement>("custom-reminder-cadence").valueAsNumber;
      const anchor = element<HTMLSelectElement>("custom-reminder-anchor").value;
      if (text === "" || !Number.isFinite(cadence) || (anchor !== "focus" && anchor !== "break")) {
        return;
      }

      const current = this.#customReminders.dataset["value"];
      const reminders = current ? (JSON.parse(current) as CustomReminder[]) : [];
      this.actions.changeCustomReminders([
        ...reminders,
        {
          id: crypto.randomUUID(),
          text: text.slice(0, CUSTOM_REMINDER_TEXT_MAX_LENGTH),
          everyMinutes: Math.min(CUSTOM_REMINDER_MAX_MINUTES, Math.max(1, Math.round(cadence))),
          anchor,
        },
      ]);
      element<HTMLInputElement>("custom-reminder-text").value = "";
    });
  }

  #renderCustomReminders(
    reminders: readonly CustomReminder[],
    disabled: boolean,
    force = false,
  ): void {
    const serialized = customRemindersSignature(reminders);
    if (
      shouldSkipCustomReminderRender(
        serialized,
        disabled,
        this.#lastCustomRemindersSignature,
        this.#lastCustomRemindersDisabled,
        force,
      )
    ) {
      return;
    }

    this.#lastCustomRemindersSignature = serialized;
    this.#lastCustomRemindersDisabled = disabled;
    this.#customReminders.dataset["value"] = serialized;
    this.#customReminders.replaceChildren(
      ...reminders.map((reminder) => {
        const row = document.createElement("div");
        row.className = "custom-reminder";

        const text = document.createElement("span");
        text.textContent = reminder.text;
        text.title = reminder.text;

        const detail = document.createElement("span");
        const anchorKey = reminder.anchor === "focus" ? "customReminder.focus" : "customReminder.break";
        detail.textContent = `${reminder.everyMinutes}m · ${t(anchorKey, this.#language)}`;

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "custom-reminder__remove";
        remove.textContent = "×";
        remove.title = t("customReminder.remove", this.#language);
        remove.disabled = disabled;
        remove.addEventListener("click", () =>
          this.actions.changeCustomReminders(reminders.filter((item) => item.id !== reminder.id)),
        );
        row.append(text, detail, remove);
        return row;
      }),
    );
  }

  /** Rebuildable: a language change relabels every row, same as reminders. */
  #buildShortcutRows(): void {
    this.#shortcutInputs.clear();
    this.#shortcuts.replaceChildren();

    for (const def of SHORTCUT_DEFINITIONS) {
      const row = document.createElement("div");
      row.className = "shortcut-row";

      const label = document.createElement("span");
      label.className = "shortcut__label";
      label.textContent = t(SHORTCUT_LABEL_KEYS[def.id], this.#language);

      const input = document.createElement("input");
      input.type = "text";
      input.className = "shortcut__input";
      input.spellcheck = false;
      input.autocomplete = "off";

      const revert = () => {
        input.value = this.#lastShortcuts?.[def.id] ?? def.defaultShortcut;
        input.classList.remove("shortcut__input--error");
      };

      input.addEventListener("keydown", (e) => {
        if (e.key === "Tab" || e.key === "Escape") {
          return;
        }
        e.preventDefault();

        const modifiers: string[] = [];
        if (e.ctrlKey) modifiers.push("Ctrl");
        if (e.altKey) modifiers.push("Alt");
        if (e.shiftKey) modifiers.push("Shift");
        if (e.metaKey) modifiers.push("Super");

        let key = "";
        const rawKey = e.key;
        if (!["Control", "Alt", "Shift", "Meta"].includes(rawKey)) {
          if (e.code === "Space" || rawKey === " ") {
            key = "Space";
          } else if (e.code.startsWith("Key")) {
            key = e.code.slice(3).toUpperCase();
          } else if (e.code.startsWith("Digit")) {
            key = e.code.slice(5);
          } else if (rawKey.length === 1) {
            key = rawKey.toUpperCase();
          } else {
            key = rawKey.charAt(0).toUpperCase() + rawKey.slice(1);
          }
        }

        const combined = [...modifiers, key].filter(Boolean).join("+");
        if (combined) {
          if (key !== "" && !isSafeGlobalShortcut(combined)) {
            revert();
            this.#shortcutsError.textContent = t("shortcuts.needsModifier", this.#language);
            this.#shortcutsError.hidden = false;
          } else if (key !== "") {
            input.value = normalizeShortcut(combined);
            void this.#applyShortcutChanges();
          } else {
            // Partial combination (modifiers only, e.g. "Ctrl+Alt") — show in input field
            // but do NOT trigger IPC to Rust until a non-modifier key is pressed.
            input.value = combined;
          }
        }
      });

      const normalizeOrRevert = () => {
        if (isSafeGlobalShortcut(input.value)) {
          input.value = normalizeShortcut(input.value);
          void this.#applyShortcutChanges();
        } else {
          // Revert to stored value if left incomplete or invalid on blur/change
          revert();
        }
      };

      input.addEventListener("change", normalizeOrRevert);
      input.addEventListener("blur", normalizeOrRevert);

      row.append(label, input);
      this.#shortcutInputs.set(def.id, input);
      this.#shortcuts.append(row);
    }
  }

  async #applyShortcutChanges(): Promise<void> {
    const current: Record<string, string> = {};
    for (const [actionId, input] of this.#shortcutInputs) {
      current[actionId] = normalizeShortcut(input.value);
    }

    const conflicts = findShortcutConflicts(current);
    let hasConflict = false;

    for (const [actionId, input] of this.#shortcutInputs) {
      if (conflicts[actionId] !== null) {
        input.classList.add("shortcut__input--error");
        hasConflict = true;
      } else {
        input.classList.remove("shortcut__input--error");
      }
    }

    if (hasConflict) {
      this.#shortcutsError.textContent = t("shortcuts.conflict", this.#language);
      this.#shortcutsError.hidden = false;
      return;
    }

    this.#shortcutsError.hidden = true;
    const res = await this.actions.changeShortcuts(current as ShortcutMap);
    if (!res.success) {
      this.#shortcutsError.textContent = shortcutUpdateFailedMessage(this.#language);
      this.#shortcutsError.hidden = false;
      for (const input of this.#shortcutInputs.values()) {
        input.classList.add("shortcut__input--error");
      }
    }
  }

  #buildQuietButtons(): void {
    for (const preset of QUIET_PRESETS) {
      const label = preset === 0 ? "OFF" : formatQuiet(preset);
      const button = chip(label, () => this.actions.changeQuiet(preset));

      this.#quietButtons.set(preset, button);
      this.#quiet.append(button);
    }
  }

  #buildPetButtons(): void {
    for (const character of CHARACTERS) {
      const button = chip(character.label, () => this.actions.changeCharacter(character.id));
      button.title = petHintTitle(character.id, this.#language, character.hint);

      this.#petButtons.set(character.id, button);
      this.#pets.append(button);
    }
  }

  #buildDimButtons(): void {
    for (const preset of DIM_OPACITY_PRESETS) {
      const button = chip(formatDimOpacity(preset), () => this.actions.changeDimOpacity(preset));

      this.#dimButtons.set(preset, button);
      this.#dims.append(button);
    }
  }

  #buildGoalButtons(): void {
    for (const preset of DAILY_GOAL_PRESETS) {
      const button = chip(formatDailyGoal(preset), () => this.actions.changeDailyGoal(preset));

      this.#goalButtons.set(preset, button);
      this.#goals.append(button);
    }
  }
}

/** The panel's checkboxes that are nothing more than a switch in the table. */
function switchInputs(root: HTMLElement): ReadonlyMap<SwitchId, HTMLInputElement> {
  const inputs = new Map<SwitchId, HTMLInputElement>();

  for (const input of root.querySelectorAll<HTMLInputElement>("[data-switch]")) {
    const id = input.dataset["switch"];
    if (!isSwitchId(id)) {
      throw new Error(`Unknown switch in the settings panel: ${id}`);
    }
    inputs.set(id, input);
  }

  return inputs;
}

/** Packs anchored to both breaks read as one word, not two. */
function phaseWord(phases: readonly Phase[], language: Language): string {
  const words = phases.map((phase) => t(PHASE_WORD_KEYS[phase], language));
  return [...new Set(words)].join(" + ");
}

/**
 * Which chip a running countdown belongs to: the shortest preset that could
 * still be holding it. The chosen length is not stored, and it does not need
 * to be — the remaining time is on the title bar, and the chips stay a stable
 * set of choices rather than a clock that rewrites itself.
 */
function activeQuietPreset(minutesLeft: number): number {
  if (minutesLeft <= 0) {
    return 0;
  }

  const longest = QUIET_PRESETS[QUIET_PRESETS.length - 1] ?? 0;
  return QUIET_PRESETS.find((preset) => preset > 0 && preset >= minutesLeft) ?? longest;
}

function chip(label: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "chip";
  button.textContent = label;
  button.setAttribute("aria-pressed", "false");
  button.addEventListener("click", onClick);

  return button;
}

/**
 * Never rewrites the field being typed into. Without this, clamping a
 * half-typed value would yank the caret while the user is still going.
 */
function write(input: HTMLInputElement, value: number): void {
  const next = String(value);
  if (document.activeElement !== input && input.value !== next) {
    input.value = next;
  }
}

/** An empty or nonsense field falls back rather than resetting the timer. */
function read(
  input: HTMLInputElement,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = input.valueAsNumber;
  if (!Number.isFinite(value)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, Math.round(value)));
}

export function customRemindersSignature(reminders: readonly CustomReminder[]): string {
  return JSON.stringify(reminders);
}

export function shouldSkipCustomReminderRender(
  serialized: string,
  disabled: boolean,
  lastSerialized: string,
  lastDisabled: boolean | null,
  force = false,
): boolean {
  return !force && serialized === lastSerialized && disabled === lastDisabled;
}

export function sameSettingsModel(a: SettingsModel, b: SettingsModel): boolean {
  return (
    sameSwitches(a, b) &&
    samePomodoroSettings(a.settings, b.settings) &&
    a.uiScale === b.uiScale &&
    a.voice === b.voice &&
    a.language === b.language &&
    sameRecord(a.reminders, b.reminders) &&
    sameCustomReminders(a.customReminders, b.customReminders) &&
    sameShortcuts(a.shortcuts, b.shortcuts) &&
    a.quietMinutesLeft === b.quietMinutesLeft &&
    a.characterId === b.characterId &&
    a.newVersion === b.newVersion &&
    a.dimOpacity === b.dimOpacity &&
    a.dailyGoal === b.dailyGoal &&
    a.theme.id === b.theme.id
  );
}

function samePomodoroSettings(a: PomodoroSettings, b: PomodoroSettings): boolean {
  if (a === b) {
    return true;
  }
  return (
    a.focusMinutes === b.focusMinutes &&
    a.shortBreakMinutes === b.shortBreakMinutes &&
    a.longBreakMinutes === b.longBreakMinutes &&
    a.roundsPerCycle === b.roundsPerCycle &&
    a.autoStartBreaks === b.autoStartBreaks &&
    a.autoStartFocus === b.autoStartFocus
  );
}

function sameRecord(
  a: Readonly<Record<string, boolean>>,
  b: Readonly<Record<string, boolean>>,
): boolean {
  if (a === b) {
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  return keysA.every((key) => a[key] === b[key]);
}

export function sameCustomReminders(
  a: readonly CustomReminder[],
  b: readonly CustomReminder[],
): boolean {
  if (a === b) {
    return true;
  }
  if (a.length !== b.length) {
    return false;
  }
  return a.every((item, index) => {
    const other = b[index];
    return (
      other !== undefined &&
      item.id === other.id &&
      item.text === other.text &&
      item.everyMinutes === other.everyMinutes &&
      item.anchor === other.anchor
    );
  });
}

function sameShortcuts(a: ShortcutMap, b: ShortcutMap): boolean {
  if (a === b) {
    return true;
  }
  return SHORTCUT_DEFINITIONS.every((def) => a[def.id] === b[def.id]);
}
