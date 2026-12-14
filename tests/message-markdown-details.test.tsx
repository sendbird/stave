import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MarkdownMessage } from "@/components/ai-elements/message-markdown";
import { MessageFindQueryContext, detailsMatchQuery } from "@/components/ai-elements/markdown-details";
import {
  markdownRenderBlocks,
  splitMessageMarkdown,
} from "@/components/ai-elements/message-markdown-blocks";
import { parseDetailsOpening, summaryPlainText } from "@/components/ai-elements/message-markdown-details";
import { applyAppLocale } from "@/i18n";

applyAppLocale("en");

function render(content: string, options: { isStreaming?: boolean; findQuery?: string } = {}): string {
  const message: ReactElement = createElement(MarkdownMessage, {
    content,
    isStreaming: options.isStreaming ?? false,
    messageCodeFontSize: 14,
    messageFontSize: 16,
  });
  return renderToStaticMarkup(
    options.findQuery === undefined
      ? message
      : createElement(MessageFindQueryContext.Provider, { value: options.findQuery }, message),
  );
}

const LONG_INTRO = Array.from(
  { length: 24 },
  (_, index) => `Paragraph ${index + 1} explains one more step of the change in enough words to wrap a line.`,
).join("\n\n");

const APPENDIX = [
  "<details>",
  "<summary>Raw log <b>(appendix)</b></summary>",
  "",
  "| Step | Result |",
  "| --- | --- |",
  "| build | `ok` |",
  "",
  "The needle is here with **bold** text.",
  "",
  "</details>",
].join("\n");

const detailsTags = (html: string) => html.match(/<details[^>]*>/g) ?? [];

describe("<details> appendices", () => {
  test("a long reply folds the author's appendix and keeps its body as Markdown", () => {
    const html = render(`${LONG_INTRO}\n\n${APPENDIX}\n\nAfter the appendix.`);
    const [tag] = detailsTags(html);
    expect(tag).toBeDefined();
    expect(tag).not.toContain(" open");
    // The summary is plain text: the <b> inside it is dropped, not rendered.
    expect(html).toContain("Raw log (appendix)");
    expect(html).not.toContain("&lt;b&gt;");
    // The body is Markdown: a table, inline code and bold, inside the appendix.
    const body = html.slice(html.indexOf("<details"), html.indexOf("</details>"));
    expect(body).toContain("<table");
    expect(body).toContain("<strong");
    expect(html.indexOf("After the appendix.")).toBeGreaterThan(html.indexOf("</details>"));
    // Nothing else in the long reply folds.
    expect(detailsTags(html)).toHaveLength(1);
  });

  test("a short reply shows its appendix open; `<details open>` starts open in a long one", () => {
    expect(detailsTags(render(APPENDIX))[0]).toContain(" open");
    const written = render(`${LONG_INTRO}\n\n${APPENDIX.replace("<details>", "<details open>")}`);
    expect(detailsTags(written)[0]).toContain(" open");
  });

  test("a find query in the appendix opens it while the search lasts", () => {
    const content = `${LONG_INTRO}\n\n${APPENDIX}`;
    const searching = render(content, { findQuery: "NEEDLE" });
    expect(detailsTags(searching)[0]).toContain(" open");
    expect(searching).toContain('data-find-opened="true"');
    // One character does not search yet; no query means the search ended.
    expect(detailsTags(render(content, { findQuery: "n" }))[0]).not.toContain(" open");
    expect(detailsTags(render(content, { findQuery: "" }))[0]).not.toContain(" open");
    // A query found elsewhere leaves it folded.
    expect(detailsTags(render(content, { findQuery: "Paragraph 3" }))[0]).not.toContain(" open");
  });

  test("details written on one HTML line still fold their body", () => {
    const html = render(`${LONG_INTRO}\n\n<details><summary>Inline</summary>\nraw **text**\n</details>`);
    expect(detailsTags(html)).toHaveLength(1);
    expect(html).toContain("Inline");
    expect(html).toContain("<strong");
  });

  test("nested appendices fold separately", () => {
    const nested = "<details>\n<summary>Outer</summary>\n\nA\n\n<details>\n<summary>Inner</summary>\n\nB\n\n</details>\n\nC\n\n</details>";
    const html = render(nested);
    expect(detailsTags(html)).toHaveLength(2);
    expect(html.indexOf("Inner")).toBeGreaterThan(html.indexOf("Outer"));
    expect(html.lastIndexOf("C</p>")).toBeGreaterThan(html.indexOf("B</p>"));
  });

  test("an unclosed appendix while streaming runs to the end of the reply", () => {
    const html = render(`Intro\n\n<details>\n<summary>Log</summary>\n\nline one`, { isStreaming: true });
    expect(detailsTags(html)).toHaveLength(1);
    expect(html).toContain("line one");
  });

  test("the block splitter keeps an appendix in one block", () => {
    const source = `Before\n\n${APPENDIX}\n\nAfter`;
    const blocks = markdownRenderBlocks(splitMessageMarkdown(source, null, false));
    expect(blocks).toHaveLength(3);
    expect(blocks[1]).toContain("<details>");
    expect(blocks[1]).toContain("</details>");
    expect(blocks[1]).toContain("| build |");
  });
});

describe("other HTML stays text", () => {
  test("scripts, event handlers and unknown tags are shown, never run", () => {
    const html = render(
      '<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">\n\nText <span style="color:red">red</span> <iframe src="https://example.com"></iframe>',
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("<span style");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;img");
  });

  test("a details tag with any attribute but `open` is not an appendix", () => {
    const html = render('<details onclick="alert(1)">\n<summary>x</summary>\n\nbody\n\n</details>');
    expect(detailsTags(html)).toHaveLength(0);
    expect(html).toContain("&lt;details onclick=");
  });

  test("markup inside a summary becomes text", () => {
    expect(summaryPlainText('<img src=x onerror="alert(1)">Log &amp; <i>trace</i>')).toBe("Log & trace");
    expect(parseDetailsOpening("<details open>")?.open).toBe(true);
    expect(parseDetailsOpening("<details open=\"\">\n<summary>A</summary>\nrest")).toEqual({
      open: true,
      summary: "A",
      rest: "\nrest",
    });
    expect(parseDetailsOpening("<details class=x>")).toBeNull();
  });
});

describe("detailsMatchQuery", () => {
  test("matches case-insensitively from two characters", () => {
    expect(detailsMatchQuery("Build Log", "log")).toBe(true);
    expect(detailsMatchQuery("Build Log", "l")).toBe(false);
    expect(detailsMatchQuery("Build Log", "  ")).toBe(false);
    expect(detailsMatchQuery("Build Log", "trace")).toBe(false);
  });
});
