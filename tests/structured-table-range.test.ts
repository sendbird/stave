import { expect, test } from "bun:test";
import { displayedTsv } from "../src/components/ai-elements/structured-table-range";
import { dataTableToCsv } from "../src/components/aui/components/DataTable.csv";

test("clipboard receives displayed values only and CSV respects masked and hidden columns", () => {
  const rows = [{ account: "private", internal: "hidden" }];
  const columns = [
    { id: "account", cell: () => "••••", exportValue: () => "••••", sortValue: () => rows[0]!.account },
    { id: "internal", hidden: true, cell: () => rows[0]!.internal },
  ];
  const cells = columns.filter(col => !col.hidden).map(col => col.cell());
  expect(displayedTsv([cells], { anchor: { row: 0, col: 0 }, end: { row: 0, col: 0 } })).toBe("••••");
  expect(dataTableToCsv({ rows, columns })).toBe("account\r\n••••");
});

test("pasted text cannot introduce a spreadsheet formula or additional cells", () => {
  expect(displayedTsv([["skip", "=A1", "-12"], ["skip", "a\tb\nc", " +1+2"]],
    { anchor: { row: 1, col: 2 }, end: { row: 0, col: 1 } })).toBe("'=A1\t-12\na b c\t' +1+2");
});

test("a selected range preserves formatted negatives and still quotes expressions", () => {
  expect(displayedTsv([["skip", "-1,234", "-12.5%", "-12%+1"]],
    { anchor: { row: 0, col: 1 }, end: { row: 0, col: 3 } })).toBe("-1,234\t-12.5%\t'-12%+1");
});
