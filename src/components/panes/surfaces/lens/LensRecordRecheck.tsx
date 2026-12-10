import * as stylex from "@stylexjs/stylex";
import { useId, useState, type ReactNode } from "react";
import { i18n, useTranslation } from "@/i18n";
import { Button } from "@/components/aui/components/Button";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import type { LensRecheckBlock, LensRecheckGate } from "@/lib/lens/lens-recheck";
import type { LensReviewRecord } from "@/lib/lens/lens-review-record";
import { recheckLensRecordPage, type LensRecheckOutcome } from "./lens-recheck";

const styles = stylex.create({
  actions: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: vars["--aui-space-4"], minWidth: 0 },
  note: { margin: 0, fontSize: vars["--aui-font-size-caption"], lineHeight: vars["--aui-line-height-normal"], color: vars["--aui-color-text-muted"], overflowWrap: "anywhere" },
  failed: { color: vars["--aui-color-danger-text"] },
});

function recordPort(pageUrl: string) {
  if (!URL.canParse(pageUrl)) return "";
  const url = new URL(pageUrl);
  return url.port || (url.protocol === "https:" ? "443" : "80");
}

export function describeLensRecheckBlock(reason: LensRecheckBlock, pageUrl: string) {
  return i18n.t(`review:lens.recheckBlocked.${reason}`, { port: recordPort(pageUrl), address: pageUrl });
}

/**
 * Next to a kept record's "Show comparison": "Check the current screen
 * again", a separate action. It is enabled only while the record's address is
 * one this workspace's own process serves; otherwise it says why and only the
 * earlier record opens. Opening the page saves nothing, and the earlier
 * verdict is never shown as the new screen's.
 */
export function LensRecordRecheck(props: { record: LensReviewRecord; gate: LensRecheckGate; children?: ReactNode }) {
  useTranslation();
  const { record, gate } = props;
  const noteId = useId();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<LensRecheckOutcome | null>(null);
  const run = async () => {
    setBusy(true);
    setOutcome(null);
    try { setOutcome(await recheckLensRecordPage(record)); } finally { setBusy(false); }
  };
  const note = outcome?.status === "opened" ? { text: i18n.t("review:lens.recheckOpened"), failed: false }
    : outcome?.status === "failed" ? { text: i18n.t(`review:lens.recheckFailed.${outcome.step}`), failed: true }
    : outcome?.status === "blocked" ? { text: describeLensRecheckBlock(outcome.reason, record.pageUrl), failed: true }
    : gate.status === "blocked" ? { text: describeLensRecheckBlock(gate.reason, record.pageUrl), failed: false }
    : null;
  return (
    <>
      <div className={sx(styles.actions)}>
        {props.children}
        <Button size="xs" variant="quiet" disabled={gate.status !== "ready"} loading={busy} aria-describedby={note ? noteId : undefined}
          data-lens-record-recheck={gate.status === "ready" ? "ready" : gate.reason} onClick={() => void run()}>
          {i18n.t("review:lens.recheck")}
        </Button>
      </div>
      {note ? <p id={noteId} className={sx(styles.note, note.failed && styles.failed)} data-lens-record-recheck-note="">{note.text}</p> : null}
    </>
  );
}
