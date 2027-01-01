import { describe, expect, it } from "vitest";

import { systemLanguage } from "../src/i18n/language";

describe("systemLanguage", () => {
  it.each([
    [["es-PE", "en-US"], "es"],
    [["ES"], "es"],
    [["en-GB", "es"], "en"],
    // Neither is a match by prefix alone: Estonian is not Spanish.
    [["et-EE", "pt-BR", "es-MX"], "es"],
    [["est", "fr-FR"], "en"],
    [[], "en"],
  ] as const)("picks from %j", (preferred, expected) => {
    expect(systemLanguage(preferred)).toBe(expected);
  });
});
