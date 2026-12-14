import { ClipboardCopy, Download, FileText, Table2 } from "lucide-react";
import { Button } from "@/components/aui/components/Button";
import { DropdownMenu, type DropdownMenuItem } from "@/components/aui/components/DropdownMenu";
import { copyTextWithToasts } from "@/hooks/use-clipboard-copy";
import { i18n, useTranslation } from "@/i18n";

/**
 * The copy menu of a table in a reply: the rows on screen, in their current
 * order, as Markdown or TSV (and, for a structured view, as a CSV file). The
 * menu names what it copies, so a filtered or sorted table never copies more
 * or less than the reader expects.
 */
export function TableCopyMenu(props: {
  /** Rows the copy holds: the filtered rows, or all of them. */
  rowCount: number;
  totalRows: number;
  /** A column is sorted, so the copy follows that order rather than the written one. */
  sorted: boolean;
  getMarkdown: () => string;
  getTsv: () => string;
  onExportCsv?: () => void;
  /** Show "Export" beside the icon (a structured view's toolbar). */
  showLabel?: boolean;
  /** `xs` for the button that floats over a short table's corner. @default "sm" */
  size?: "sm" | "xs";
}) {
  useTranslation();
  const { rowCount, totalRows } = props;
  const filtered = rowCount < totalRows;
  const scope = filtered
    ? i18n.t("composer:richContent.copyScopeFiltered", { count: rowCount, total: totalRows })
    : i18n.t("composer:richContent.copyScopeAll", { count: rowCount });
  const order = props.sorted
    ? i18n.t("composer:richContent.copyOrderSorted")
    : i18n.t("composer:richContent.copyOrderWritten");
  const copy = (text: string, format: "markdown" | "tsv") =>
    void copyTextWithToasts(
      text,
      i18n.t(format === "markdown" ? "composer:richContent.copiedMarkdown" : "composer:richContent.copiedTsv", {
        count: rowCount,
      }),
    );
  const items: DropdownMenuItem[] = [
    {
      icon: <FileText />,
      label: i18n.t("composer:richContent.copyMarkdown", { count: rowCount }),
      onSelect: () => copy(props.getMarkdown(), "markdown"),
    },
    {
      icon: <Table2 />,
      label: i18n.t("composer:richContent.copyTsv", { count: rowCount }),
      onSelect: () => copy(props.getTsv(), "tsv"),
    },
  ];
  if (props.onExportCsv) {
    items.push({
      icon: <Download />,
      label: i18n.t("composer:richContent.exportCsv", { count: rowCount }),
      onSelect: props.onExportCsv,
    });
  }
  const label = props.showLabel
    ? i18n.t("composer:richContent.exportTable")
    : i18n.t("composer:richContent.copyTable");
  return (
    <DropdownMenu
      placement="bottom-end"
      trigger={
        <Button
          size={props.size ?? "sm"}
          variant="quiet"
          iconOnly={!props.showLabel}
          aria-label={props.showLabel ? undefined : label}
          title={label}
          data-table-copy-menu=""
        >
          <ClipboardCopy aria-hidden />
          {props.showLabel ? label : null}
        </Button>
      }
      groups={[{ label: `${scope} · ${order}`, items }]}
    />
  );
}
