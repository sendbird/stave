import { describe, expect, test } from "bun:test";
import type { Element, Root } from "hast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import {
  tableCopyModelFromHast,
  tableToMarkdown,
  tableToTsv,
  textRowsToMarkdown,
  textRowsToTsv,
  tsvField,
} from "@/lib/markdown/table-copy";

async function tableOf(source: string): Promise<Element> {
  const tree = (await unified()
    .use(remarkRehype)
    .run(unified().use(remarkParse).use(remarkGfm).parse(source))) as Root;
  const table = tree.children.find(
    (node): node is Element => node.type === "element" && node.tagName === "table",
  );
  if (!table) throw new Error("no table");
  return table;
}

const LINKED = [
  "| Doc | Link | Size |",
  "| :--- | --- | ---: |",
  "| Guide | [open](https://example.com/guide) | 12 |",
  "| API \\| v2 | `src/api.ts` | 3 |",
  "| **Bold** | <https://example.com> | 7 |",
].join("\n");

describe("tableCopyModelFromHast", () => {
  test("keeps each cell's Markdown source: links, code, emphasis and escaped pipes", async () => {
    const model = tableCopyModelFromHast(await tableOf(LINKED), LINKED)!;
    expect(model.header.map((cell) => cell.markdown)).toEqual(["Doc", "Link", "Size"]);
    expect(model.align).toEqual(["left", null, "right"]);
    expect(model.rows.map((row) => row[0]!.markdown)).toEqual(["Guide", "API \\| v2", "**Bold**"]);
    expect(model.rows.map((row) => row[1]!.markdown)).toEqual([
      "[open](https://example.com/guide)",
      "`src/api.ts`",
      "<https://example.com>",
    ]);
  });

  test("without the source, rebuilds the cells' Markdown from the tree", async () => {
    const model = tableCopyModelFromHast(await tableOf(LINKED))!;
    expect(model.rows[0]![1]!.markdown).toBe("[open](https://example.com/guide)");
    expect(model.rows[1]![0]!.markdown).toBe("API \\| v2");
    expect(model.rows[1]![1]!.markdown).toBe("`src/api.ts`");
    expect(model.rows[2]![0]!.markdown).toBe("**Bold**");
  });

  test("a cell's text keeps a link's destination after its label", async () => {
    const model = tableCopyModelFromHast(await tableOf(LINKED), LINKED)!;
    expect(model.rows[0]![1]!.text).toBe("open (https://example.com/guide)");
    // A bare URL is its own label: written once.
    expect(model.rows[2]![1]!.text).toBe("https://example.com");
    expect(model.rows[1]![1]!.text).toBe("src/api.ts");
  });

  test("is null for anything other than a table with a header", async () => {
    expect(tableCopyModelFromHast(undefined)).toBeNull();
  });
});

describe("tableToMarkdown and tableToTsv", () => {
  test("copy the rows in the given order (a sort or filter), header first", async () => {
    const model = tableCopyModelFromHast(await tableOf(LINKED), LINKED)!;
    expect(tableToMarkdown(model, [2, 0])).toBe(
      [
        "| Doc | Link | Size |",
        "| :--- | --- | ---: |",
        "| **Bold** | <https://example.com> | 7 |",
        "| Guide | [open](https://example.com/guide) | 12 |",
      ].join("\n"),
    );
    expect(tableToTsv(model, [1])).toBe("Doc\tLink\tSize\nAPI | v2\tsrc/api.ts\t3");
  });

  test("a copied Markdown table parses back to the same cells", async () => {
    const model = tableCopyModelFromHast(await tableOf(LINKED), LINKED)!;
    const copied = tableToMarkdown(model, [0, 1, 2]);
    const again = tableCopyModelFromHast(await tableOf(copied), copied)!;
    expect(again.rows).toEqual(model.rows);
    expect(again.align).toEqual(model.align);
  });
});

describe("TSV fields", () => {
  test("text a spreadsheet would run as a formula opens as text; numbers stay numbers", () => {
    expect(tsvField("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(tsvField("@cmd")).toBe("'@cmd");
    expect(tsvField("-12")).toBe("-12");
    expect(tsvField("a\tb\nc")).toBe("a b c");
  });

  test("Markdown and structured tables preserve signed grouped numbers and percentages", async () => {
    const values = ["-1,234", "-12.5%", "+1,234,567.89%", "-0.2", "-1e-3"];
    const model = tableCopyModelFromHast(await tableOf([
      "| Amount |", "| --- |", ...values.map((value) => `| ${value} |`),
    ].join("\n")))!;
    expect(tableToTsv(model, values.map((_, index) => index))).toBe(["Amount", ...values].join("\n"));
    expect(textRowsToTsv([values])).toBe(values.join("\t"));
  });

  test("formatted prefixes cannot hide a formula or malformed grouping", () => {
    for (const value of ["-1,23", "-1,,234", "-12%+1", " +1,234-5", "-1,234=2", "-SUM(1,2)", "=1", "@cmd"]) {
      expect(tsvField(value)).toBe("'" + value);
    }
  });

  test("structured rows become TSV and Markdown with escaped pipes", () => {
    expect(textRowsToTsv([["a", "b"], ["1", "+x"]])).toBe("a\tb\n1\t'+x");
    expect(textRowsToMarkdown(["Name", "Count"], [null, "right"], [["a|b", "1,204"]])).toBe(
      "| Name | Count |\n| --- | ---: |\n| a\\|b | 1,204 |",
    );
  });
});
