import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CONFIRM_GUARD_MS, CONFIRM_WINDOW_MS, ConfirmButton } from "../src/ui/confirm-button";

describe("ConfirmButton", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    const listeners: Record<string, () => void> = {};
    const element = {
      textContent: "IMPORT",
      dataset: {} as Record<string, string>,
      addEventListener(type: string, fn: () => void) {
        listeners[type] = fn;
      },
    };
    const onConfirm = vi.fn();
    const button = new ConfirmButton(element as unknown as HTMLElement, {
      label: () => "IMPORT",
      question: () => "REPLACE ALL?",
      onConfirm,
    });

    return { button, element, onConfirm, fire: (type: string) => listeners[type]?.() };
  }

  it("asks on the first click and goes ahead on the second", () => {
    const { element, onConfirm, fire } = setup();

    fire("click");
    expect(element.textContent).toBe("REPLACE ALL?");
    expect(onConfirm).not.toHaveBeenCalled();

    vi.advanceTimersByTime(CONFIRM_GUARD_MS);
    fire("click");
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(element.textContent).toBe("IMPORT");
  });

  it("does not take a double-click for an answer", () => {
    const { element, onConfirm, fire } = setup();

    fire("click");
    vi.advanceTimersByTime(CONFIRM_GUARD_MS - 1);
    fire("click");

    expect(onConfirm).not.toHaveBeenCalled();
    expect(element.textContent).toBe("REPLACE ALL?");
  });

  it("withdraws the question when nobody answers, so a later click asks again", () => {
    const { element, onConfirm, fire } = setup();

    fire("click");
    vi.advanceTimersByTime(CONFIRM_WINDOW_MS);
    expect(element.textContent).toBe("IMPORT");

    fire("click");
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it.each(["blur", "disarm"])("withdraws the question on %s", (how) => {
    const { button, element, onConfirm, fire } = setup();

    fire("click");
    vi.advanceTimersByTime(CONFIRM_GUARD_MS);
    if (how === "blur") {
      fire("blur");
    } else {
      button.disarm();
    }

    expect(element.textContent).toBe("IMPORT");
    fire("click");
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
