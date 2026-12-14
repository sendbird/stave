import type { Parent, Root } from "mdast";

export const TABLE_AFTER_LIST_PARAGRAPH = "data-after-list-paragraph";

export function remarkListTableSpacing() {
  // Tight lists lose their paragraph elements when Markdown becomes HTML.
  // Record the preceding paragraph while both tight and loose lists have it.
  return (tree: Root) => markListTables(tree, false);
}

function markListTables(parent: Parent, inList: boolean) {
  let afterParagraph = false;
  for (const child of parent.children) {
    if (child.type === "definition") continue;
    if (child.type === "table" && inList && afterParagraph) {
      const data = child.data ??= {};
      (data.hProperties ??= {})[TABLE_AFTER_LIST_PARAGRAPH] = true;
    } else if ("children" in child) {
      // Footnotes render in their own section, outside the enclosing list.
      const childInList = child.type === "listItem" ||
        (inList && child.type !== "footnoteDefinition");
      markListTables(child, childInList);
    }
    afterParagraph = child.type === "paragraph";
  }
}
