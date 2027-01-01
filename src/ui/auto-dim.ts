/**
 * Fades the widget once a session is underway and the pointer has left it.
 *
 * An always-on-top window that stays at full opacity becomes unbearable within
 * the hour, so the default is to get out of the way and come back on hover.
 */
export const POINTER_MOVE_THROTTLE_MS = 250;

/**
 * While already awake, pointermove is a 60–120 Hz stream of no-ops. Skip
 * until the throttle elapses. A dimmed widget always wakes on the first move.
 */
export function shouldSkipPointerMoveWake(
  dimmed: boolean,
  now: number,
  lastWakeAt: number,
  throttleMs = POINTER_MOVE_THROTTLE_MS,
): boolean {
  return !dimmed && now - lastWakeAt < throttleMs;
}

export class AutoDim {
  #timer: ReturnType<typeof setTimeout> | null = null;
  #enabled = false;
  #dimmed = false;
  #hovered = false;
  #lastWakeAt = 0;

  constructor(
    private readonly element: HTMLElement,
    private readonly delayMs = 6_000,
  ) {
    const wake = (): void => this.wake();

    this.element.addEventListener("pointerenter", () => {
      this.#hovered = true;
      this.wake();
    });
    this.element.addEventListener("pointerleave", () => this.pointerLeft());
    this.element.addEventListener("pointermove", () => {
      this.#hovered = true;
      if (shouldSkipPointerMoveWake(this.#dimmed, Date.now(), this.#lastWakeAt)) {
        return;
      }
      this.wake();
    });
    this.element.addEventListener("pointerdown", wake);
    // Typing in a field is using the widget, wherever the pointer rests.
    this.element.addEventListener("keydown", wake);
    window.addEventListener("focus", wake);
  }

  /** Dimming only ever happens while the timer is actually running. */
  setEnabled(enabled: boolean): void {
    if (enabled === this.#enabled) {
      return;
    }

    this.#enabled = enabled;
    this.wake();
  }

  /**
   * Starts the countdown once the pointer is gone. Public because a widget
   * that turns click-through or hides under the pointer may never hear it
   * leave, and would otherwise count as hovered for good.
   */
  pointerLeft(): void {
    this.#hovered = false;
    this.wake();
  }

  /**
   * Brings the widget back to full opacity and restarts the countdown, which
   * only runs while the pointer is elsewhere.
   *
   * Public because the mascot speaking is exactly the moment you want to be
   * able to read it, dimmed or not.
   */
  wake(): void {
    this.#lastWakeAt = Date.now();
    if (this.#dimmed) {
      this.#dimmed = false;
      this.element.classList.remove("is-dimmed");
    }
    this.#clear();

    if (this.#enabled && !this.#hovered) {
      this.#timer = setTimeout(() => {
        this.#dimmed = true;
        this.element.classList.add("is-dimmed");
      }, this.delayMs);
    }
  }

  #clear(): void {
    if (this.#timer !== null) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
  }
}
