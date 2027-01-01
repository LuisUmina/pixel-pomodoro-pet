/** How long the question stays up before the button goes back to normal. */
export const CONFIRM_WINDOW_MS = 4_000;

/** The second half of a double-click is not an answer to the question. */
export const CONFIRM_GUARD_MS = 400;

export interface ConfirmButtonOptions {
  /** The button's everyday text. Read on demand, so it follows the language. */
  readonly label: () => string;
  readonly question: () => string;
  readonly onConfirm: () => void;
}

/**
 * A button that asks before doing something it cannot undo. The first click
 * swaps its label for the question, the second one goes ahead. It stays in
 * the button because a dialog would not fit a widget this small.
 */
export class ConfirmButton {
  #armedAt: number | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly button: HTMLElement,
    private readonly options: ConfirmButtonOptions,
  ) {
    this.button.addEventListener("click", () => this.#press());
    this.button.addEventListener("blur", () => this.disarm());
  }

  /** Withdraws the question, if it is up. */
  disarm(): void {
    if (this.#timer !== null) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }

    if (this.#armedAt !== null) {
      this.#armedAt = null;
      this.button.dataset["armed"] = "false";
      this.button.textContent = this.options.label();
    }
  }

  #press(): void {
    const now = Date.now();

    if (this.#armedAt === null) {
      this.#armedAt = now;
      this.button.dataset["armed"] = "true";
      this.button.textContent = this.options.question();
      this.#timer = setTimeout(() => this.disarm(), CONFIRM_WINDOW_MS);
      return;
    }

    if (now - this.#armedAt < CONFIRM_GUARD_MS) {
      return;
    }

    this.disarm();
    this.options.onConfirm();
  }
}
