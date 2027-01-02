/**
 * How the mascot keeps up with the user's typing. The shell only ever reports
 * a pace, never a key: see `src-tauri/src/typing.rs`.
 */

/** Mirror of `Pace` in `src-tauri/src/typing.rs`. */
export const TYPING_PACES = ["calm", "typing", "streak"] as const;

export type TypingPace = (typeof TYPING_PACES)[number];

/** How many times faster the mascot works at each pace. */
export const TYPING_TEMPO: Readonly<Record<TypingPace, number>> = {
  calm: 1,
  typing: 2.5,
  streak: 4,
};

export function isTypingPace(value: unknown): value is TypingPace {
  return (TYPING_PACES as readonly unknown[]).includes(value);
}
