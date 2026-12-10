import * as stylex from "@stylexjs/stylex";
import { useEffect, useState } from "react";
import { useTranslation } from "@/i18n";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import {
  readArchiveRetention,
  type ArchiveRetention,
  type ArchiveRetentionItem,
} from "@/lib/agent-runs/archive-retention";

/** Rows shown per list before the rest fold into "and N more". */
const VISIBLE_ITEMS = 4;

/**
 * Reads what archiving `workspaceIds` keeps and what will need a running
 * server, for the archive confirmation. A read that is pending or failed
 * shows nothing: the summary informs the choice and never holds it up.
 */
export function useArchiveRetention(workspaceIds: readonly string[] | null): ArchiveRetention | null {
  const key = workspaceIds?.join("\n") ?? "";
  const [state, setState] = useState<{ key: string; retention: ArchiveRetention | null }>({ key: "", retention: null });
  useEffect(() => {
    if (!key) {
      return;
    }
    let cancelled = false;
    void readArchiveRetention(key.split("\n")).then((retention) => {
      if (!cancelled) setState({ key, retention });
    });
    return () => {
      cancelled = true;
    };
  }, [key]);
  return state.key === key ? state.retention : null;
}

export function WorkspaceArchiveRetention(args: { retention: ArchiveRetention | null }) {
  const { t } = useTranslation(["workspace"]);
  const retention = args.retention;
  if (!retention || (retention.kept.length === 0 && retention.needsServer.length === 0)) {
    return null;
  }
  const label = (item: ArchiveRetentionItem) => {
    switch (item.kind) {
      case "report":
        return t("repositoryWorkspaceSidebar.archiveRetention.report", { name: item.label });
      case "saved-page":
        return t("repositoryWorkspaceSidebar.archiveRetention.savedPage", { label: item.label });
      case "saved-file":
        return t("repositoryWorkspaceSidebar.archiveRetention.savedFile", { label: item.label });
      case "live-preview":
        return item.label;
    }
  };
  const section = (kind: "kept" | "needs-server", items: ArchiveRetentionItem[], title: string, description: string) =>
    items.length === 0 ? null : (
      <section className={sx(styles.section)} data-archive-retention={kind} aria-label={title}>
        <h4 className={sx(styles.title)}>{title}</h4>
        <p className={sx(styles.description)}>{description}</p>
        <ul className={sx(styles.list)}>
          {items.slice(0, VISIBLE_ITEMS).map((item) => (
            <li key={item.key} className={sx(styles.item)} title={label(item)}>{label(item)}</li>
          ))}
          {items.length > VISIBLE_ITEMS ? (
            <li className={sx(styles.item)}>
              {t("repositoryWorkspaceSidebar.archiveRetention.more", { count: items.length - VISIBLE_ITEMS })}
            </li>
          ) : null}
        </ul>
      </section>
    );
  return (
    <div className={sx(styles.root)} data-testid="archive-retention">
      {section("kept", retention.kept, t("repositoryWorkspaceSidebar.archiveRetention.keptTitle"), t("repositoryWorkspaceSidebar.archiveRetention.keptDescription"))}
      {section("needs-server", retention.needsServer, t("repositoryWorkspaceSidebar.archiveRetention.needsServerTitle"), t("repositoryWorkspaceSidebar.archiveRetention.needsServerDescription"))}
    </div>
  );
}

const styles = stylex.create({
  root: { display: "flex", flexDirection: "column", gap: vars["--aui-space-12"] },
  section: { display: "flex", flexDirection: "column", gap: vars["--aui-space-4"], minWidth: 0 },
  title: {
    color: vars["--aui-color-text"],
    fontSize: vars["--aui-font-size-body"],
    fontWeight: vars["--aui-font-weight-medium"],
    margin: 0,
  },
  description: { color: vars["--aui-color-text-muted"], fontSize: vars["--aui-font-size-caption"], margin: 0 },
  list: {
    color: vars["--aui-color-text-muted"],
    display: "flex",
    flexDirection: "column",
    fontSize: vars["--aui-font-size-caption"],
    gap: vars["--aui-space-2"],
    margin: 0,
    paddingInlineStart: vars["--aui-space-24"],
  },
  item: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
});
