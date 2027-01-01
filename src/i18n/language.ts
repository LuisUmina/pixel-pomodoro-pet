/** The two languages the whole app -- chrome, dialogue, reminders -- can speak. */
export const LANGUAGES = ["en", "es"] as const;

export type Language = (typeof LANGUAGES)[number];

export const DEFAULT_LANGUAGE: Language = "en";

export function isLanguage(value: unknown): value is Language {
  return typeof value === "string" && (LANGUAGES as readonly string[]).includes(value);
}

/**
 * The language to open in before anyone has picked one: the first the system
 * prefers that the app speaks. Takes tags like `es-PE`, most wanted first,
 * as `navigator.languages` lists them; the region makes no difference here.
 */
export function systemLanguage(preferred: readonly string[]): Language {
  for (const tag of preferred) {
    const language = tag.toLowerCase().split("-")[0];
    if (isLanguage(language)) {
      return language;
    }
  }

  return DEFAULT_LANGUAGE;
}

/** A value with one variant per language. Content files are built from this. */
export type Localized<T> = Readonly<Record<Language, T>>;

export function localize<T>(value: Localized<T>, language: Language): T {
  return value[language];
}
