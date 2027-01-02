import { formatMinutes } from "../core/format";
import { heatLevel, type HeatmapCell } from "../core/history";
import type { Language } from "../i18n/language";
import { t } from "../i18n/strings";
import { element } from "./dom";

export interface HistoryModel {
  readonly streak: number;
  readonly bestStreak: number;
  readonly totalSessions: number;
  readonly bestDayCount: number;
  /** Focus time today; 0 before the first session. */
  readonly todayMinutes: number;
  readonly bestWeekCount: number;
  readonly cells: readonly HeatmapCell[];
}

/**
 * The streak and heatmap overlay behind the tally. Read-only, so unlike
 * {@link SettingsPanel} it never calls back out — the caller decides when to
 * hand it a fresh {@link HistoryModel}, which is only ever while it is open.
 */
export class HistoryPanel {
  readonly #root: HTMLElement;
  readonly #streak: HTMLElement;
  readonly #bestStreak: HTMLElement;
  readonly #total: HTMLElement;
  readonly #bestWeek: HTMLElement;
  readonly #heatmap: HTMLElement;
  readonly #caption: HTMLElement;

  constructor() {
    this.#root = element("history");
    this.#streak = element("hist-streak");
    this.#bestStreak = element("hist-best-streak");
    this.#total = element("hist-total");
    this.#bestWeek = element("hist-best-week");
    this.#heatmap = element("hist-heatmap");
    this.#caption = element("hist-caption");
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
    this.#root.hidden = false;
  }

  close(): void {
    this.#root.hidden = true;
  }

  render(model: HistoryModel, language: Language): void {
    this.#streak.textContent = String(model.streak);
    this.#bestStreak.textContent = String(model.bestStreak);
    this.#total.textContent = String(model.totalSessions);
    this.#bestWeek.textContent = String(model.bestWeekCount);
    this.#caption.textContent = caption(model, language);

    // Rebuilt in full on every render rather than diffed: this only ever
    // runs when the panel opens or a session lands while it is already
    // open, nothing like the per-tick paths elsewhere that earn a diff.
    this.#heatmap.replaceChildren(
      ...model.cells.map((cell) => {
        const node = document.createElement("i");
        node.className = "heatmap__cell";
        node.dataset["level"] = String(heatLevel(cell.count, cell.minutes));
        node.title = [
          cell.day,
          sessions(cell.count, language),
          ...(cell.minutes > 0 ? [formatMinutes(cell.minutes)] : []),
        ].join(" · ");
        return node;
      }),
    );
  }
}

function caption(model: HistoryModel, language: Language): string {
  if (model.bestDayCount <= 0) {
    return t("history.noSessions", language);
  }

  const best = `${t("history.bestDay", language)}: ${sessions(model.bestDayCount, language)}`;
  return model.todayMinutes > 0
    ? `${t("history.today", language)}: ${formatMinutes(model.todayMinutes)} · ${best}`
    : best;
}

function sessions(count: number, language: Language): string {
  return `${count} ${t(count === 1 ? "history.session" : "history.sessions", language)}`;
}
