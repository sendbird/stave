import { afterEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyAppLocale, i18n } from "@/i18n";
import { TarsComposerAttachments } from "@/components/tars/TarsMessageChrome";
import type { AttachmentContext } from "@/lib/providers/attachment-context";

const parts: AttachmentContext[] = [{ type: "file_context", filePath: "notes.md", content: "# Notes", language: "markdown" }];
const render = (textOnlyTo?: string | null) => renderToStaticMarkup(createElement(TarsComposerAttachments, { parts, nameOf: (part) => part.type === "file_context" ? part.filePath : part.label, textOnlyTo }));

afterEach(async () => {
  applyAppLocale("en");
  await i18n.changeLanguage("en");
});

describe("what a draft's files reach", () => {
  test("a draft for existing work says its files stay with Tars and only the text reaches the task", async () => {
    const followUp = render("Fix the settings page");
    expect(followUp).toContain('data-tars-attachment-delivery="textOnly"');
    expect(followUp).toContain("Text only to Fix the settings page");
    expect(followUp).toContain("notes.md");
    applyAppLocale("ko");
    await i18n.changeLanguage("ko");
    expect(render("설정 화면 고치기")).toContain("설정 화면 고치기에는 텍스트만 전달");
  });

  test("a draft without selected work makes no delivery claim", () => {
    expect(render(null)).not.toContain("data-tars-attachment-delivery");
    expect(render()).not.toContain("data-tars-attachment-delivery");
  });
});
