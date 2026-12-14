import { expect, test } from "bun:test";
import { resolveCodeBlockLanguage } from "../src/components/ai-elements/code-block-language";
import { composerFontSize } from "../src/components/ai-elements/prompt-input-text-size";

test("plain fences bypass syntax grammars", () => {
  for (const language of [undefined, "", "text", "plaintext", "plain", "txt", " TEXT "]) {
    expect(resolveCodeBlockLanguage(language)).toBeNull();
  }
  expect(resolveCodeBlockLanguage(" TypeScript ")).toBe("typescript");
});

test("composer follows reader size and proportional mono size", () => {
  for (const size of [12, 16, 20, 24]) {
    expect(composerFontSize(size, false)).toBe(size);
    expect(composerFontSize(size, true)).toBe(size * 15 / 16);
  }
});
