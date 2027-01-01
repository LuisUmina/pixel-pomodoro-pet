import { MAX_ESTIMATE, taskSections, type Task } from "../core/tasks";
import type { Language } from "../i18n/language";
import { t } from "../i18n/strings";
import { element } from "./dom";

export interface TasksPanelActions {
  addTask(text: string, estimatePomodoros: number, section: string): void;
  setActive(id: string): void;
  toggleDone(id: string): void;
  removeTask(id: string): void;
}

export interface TasksModel {
  readonly tasks: readonly Task[];
  readonly activeId: string | null;
}

/**
 * A row action re-renders the whole list, and a done task sinks to the
 * bottom -- so the second click of a real double-click, arriving a beat
 * later at the same screen position, can land on whichever row slid in
 * underneath instead of the one that was actually clicked. Comfortably
 * longer than a double-click's own interval, short enough that two clicks
 * meant for two different rows never feel swallowed.
 */
const ACTION_GUARD_MS = 350;

/**
 * The checklist behind the task field. Unlike the field itself, this is
 * where a *second* task gets created -- typing in the field only ever
 * renames whichever one is already active.
 */
export class TasksPanel {
  readonly #root: HTMLElement;
  readonly #list: HTMLElement;
  readonly #newText: HTMLInputElement;
  readonly #newEstimate: HTMLInputElement;
  readonly #newSection: HTMLInputElement;
  readonly #sectionChoices: HTMLDataListElement;

  #lastActionAt = 0;

  constructor(private readonly actions: TasksPanelActions) {
    this.#root = element("tasks");
    this.#list = element("task-list");
    this.#newText = element<HTMLInputElement>("task-new-text");
    this.#newEstimate = element<HTMLInputElement>("task-new-estimate");
    this.#newSection = element<HTMLInputElement>("task-new-section");
    this.#sectionChoices = element<HTMLDataListElement>("task-section-choices");

    element("task-add-btn").addEventListener("click", () => this.#submitNew());
    this.#newText.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        this.#submitNew();
      }
    });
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

  render(model: TasksModel, language: Language): void {
    this.#sectionChoices.replaceChildren(
      ...taskSections(model.tasks).map((section) => {
        const option = document.createElement("option");
        option.value = section;
        return option;
      }),
    );
    this.#list.replaceChildren(
      ...groupedRows(model.tasks, language, (task) => this.#row(task, model.activeId, language)),
    );
  }

  #row(task: Task, activeId: string | null, language: Language): HTMLElement {
    const row = document.createElement("div");
    // Named `task-item`, not `task-row`: that name already belongs to the
    // static wrapper around the main task field and its list-toggle button.
    row.className = "task-item";
    row.dataset["active"] = String(task.id === activeId);
    row.dataset["done"] = String(task.done);

    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "task-item__done";
    box.checked = task.done;
    box.title = t("task.done", language);
    // Otherwise the row's own click, right behind it, would also fire and
    // fight over whether this task ends up active or not.
    box.addEventListener("click", (event) => event.stopPropagation());
    box.addEventListener("change", () => {
      // The checkbox has already flipped itself by now, so a dropped action
      // has to undo that or the row shows a state that was never saved.
      if (!this.#guardedAction(() => this.actions.toggleDone(task.id))) {
        box.checked = task.done;
      }
    });

    const text = document.createElement("span");
    text.className = "task-item__text";
    text.textContent = task.text === "" ? t("task.untitled", language) : task.text;
    // The ellipsis dots barely register at 10px, so a long name needs a
    // second way to be read in full without widening the row.
    text.title = text.textContent;

    const count = document.createElement("span");
    count.className = "task-item__count";
    count.textContent = formatCount(task);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "task-item__remove";
    remove.title = t("task.delete", language);
    remove.textContent = "✕";
    remove.addEventListener("click", (event) => {
      event.stopPropagation();
      this.#guardedAction(() => this.actions.removeTask(task.id));
    });

    row.append(box, text, count, remove);

    // A done task needs its box unchecked first -- a stray click landing on
    // finished work should not silently put it back in play.
    if (!task.done) {
      row.addEventListener("click", () => this.#guardedAction(() => this.actions.setActive(task.id)));
    }

    return row;
  }

  /** Returns whether `run` actually fired, so a rejected checkbox click can be undone. */
  #guardedAction(run: () => void): boolean {
    const now = Date.now();
    if (now - this.#lastActionAt < ACTION_GUARD_MS) {
      return false;
    }

    this.#lastActionAt = now;
    run();
    return true;
  }

  #submitNew(): void {
    const text = this.#newText.value.trim();
    if (text === "") {
      return;
    }

    const estimate = this.#newEstimate.valueAsNumber;
    this.actions.addTask(text, Number.isFinite(estimate) ? estimate : 0, this.#newSection.value);

    this.#newText.value = "";
    this.#newEstimate.value = "";
    this.#newText.focus();
  }
}

/** Shared grouping order: sections first in creation order, then unsectioned. */
export function groupedRows(
  tasks: readonly Task[],
  language: Language,
  row: (task: Task) => HTMLElement,
): readonly HTMLElement[] {
  const sections = [...taskSections(tasks), ""];
  const groups: HTMLElement[] = [];
  for (const section of sections) {
    const members = tasks
      .filter((task) => task.section === section)
      .sort((a, b) => Number(a.done) - Number(b.done));
    if (members.length === 0) {
      continue;
    }
    const group = document.createElement("section");
    group.className = "task-section";
    const heading = document.createElement("p");
    heading.className = "task-section__heading";
    heading.textContent = section === "" ? t("task.noSection", language) : section;
    const rows = document.createElement("div");
    rows.className = "task-section__rows";
    rows.append(...members.map(row));
    group.append(heading, rows);
    groups.push(group);
  }
  return groups;
}

function formatCount(task: Task): string {
  const estimate = Math.min(task.estimatePomodoros, MAX_ESTIMATE);
  return estimate > 0
    ? `${task.completedPomodoros}/${estimate} 🍅`
    : `${task.completedPomodoros} 🍅`;
}
