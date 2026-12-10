import { i18n, useTranslation } from "@/i18n";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/aui/components/Button";
import { sx } from "@/components/aui/utils/stylex";
import { AsyncBoundary } from "@/components/system/AsyncBoundary";
import { ReviewVersionCompare } from "@/components/system/ReviewVersionCompare";
import type { LensAnnotation } from "@/lib/lens/lens.types";
import { getLensCommentImageId } from "@/lib/lens/lens-annotation-attachment";
import { matchesSession } from "@/lib/lens/lens-log-format";
import { lensResizeSizeFor, lensViewportDifference, lensViewportMatches } from "@/lib/lens/lens-feedback-comparison";
import type { LensReviewRecord, LensReviewVerdict } from "@/lib/lens/lens-review-record";
import { feedbackStyles as styles } from "./lens-feedback.styles";
import { LensReviewRecordView } from "./LensReviewRecordView";
import { useLensReviewRecord } from "./useLensReviewRecord";

/** The target's own proportions, so a narrow or wide element is not letterboxed into 16:9. */
function targetAspectRatio(annotation: LensAnnotation): number {
  const { width, height } = annotation.review.anchor.bounds;
  return width > 0 && height > 0 ? Math.min(4, Math.max(0.25, width / height)) : 16 / 9;
}

/**
 * Sent feedback compared with a fresh capture of its target, kept as a Lens
 * review record once the user decides: confirmed, or needs a re-check. The
 * record survives navigation and restarts; a confirmation only stands while
 * the page is the document it was captured from.
 */
export function LensFeedbackComparison({ taskId, workspaceId, lensSessionId, annotation, original }: {
  taskId: string; workspaceId: string; lensSessionId: string; annotation: LensAnnotation; original?: string;
}) {
  useTranslation();
  const saved = useLensReviewRecord({ taskId, annotationId: annotation.id });
  const [capture, setCapture] = useState<{ dataUrl: string; documentId: string; pageKey: string }>();
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState<"compare" | "save" | "resize" | null>(null);
  /** The page's measured viewport when only its size differs from the capture's. */
  const [sizeGap, setSizeGap] = useState<{ width: number; height: number; devicePixelRatio: number }>();
  const generation = useRef(0);
  const hasCapture = useRef(false);
  hasCapture.current = capture !== undefined;
  const refreshSaved = saved.refresh;
  useEffect(() => {
    const unsubscribe = window.api?.lens?.subscribeStateChangedEvents?.((event) => {
      if (!matchesSession(event, workspaceId, lensSessionId) || !event.loading) return;
      generation.current++;
      setBusy(null);
      // An undecided capture is of a document that is gone; a saved record stays and is read again.
      if (hasCapture.current) setMessage(i18n.t("lens:lensFeedbackComparison.thePageChangedCaptureItAgainTo"));
      setCapture(undefined);
      setSizeGap(undefined);
      refreshSaved();
    });
    return () => { generation.current++; unsubscribe?.(); };
  }, [workspaceId, lensSessionId, refreshSaved]);

  async function compare() {
    const token = ++generation.current;
    setBusy("compare"); setMessage(undefined); setCapture(undefined); setSizeGap(undefined);
    try {
      const result = await window.api?.lens?.compareAnnotation({ workspaceId, lensSessionId, annotation });
      if (token !== generation.current) return;
      // Only the size differs: the capture's size can be restored and compared again. Pixel ratio or page state still need a re-check.
      if (result?.code === "viewport" && result.viewport && lensViewportDifference(annotation.review.page.viewport, result.viewport) === "size") {
        setSizeGap(result.viewport);
        setMessage(result.message);
        return;
      }
      if (!result?.ok || !result.dataUrl || !result.documentId || !result.pageKey) throw new Error(result?.message ?? i18n.t("lens:lensFeedbackComparison.couldNotCaptureTheCurrentTarget"));
      setCapture({ dataUrl: result.dataUrl, documentId: result.documentId, pageKey: result.pageKey });
    } catch (error) { if (token === generation.current) setMessage(error instanceof Error ? error.message : i18n.t("lens:lensFeedbackComparison.captureFailed")); }
    finally { if (token === generation.current) setBusy(null); }
  }

  /**
   * Restores the capture's size with Lens's own resize action, then compares
   * again only when the page measures exactly the captured size; otherwise it
   * says what the page measured and leaves the comparison stopped.
   */
  async function matchSizeAndCompare(size: NonNullable<ReturnType<typeof lensResizeSizeFor>>) {
    const token = ++generation.current;
    const target = annotation.review.page.viewport;
    setBusy("resize"); setMessage(undefined);
    let measured: { width: number; height: number } | null = null;
    try {
      const result = await window.api?.lens?.setViewportSize?.({ workspaceId, lensSessionId, ...size });
      if (token !== generation.current) return;
      if (result?.ok && result.viewport) measured = { width: result.viewport.innerWidth, height: result.viewport.innerHeight };
    } catch { /* The session or window may close mid-resize; reported below. */ }
    if (token !== generation.current) return;
    setBusy(null);
    if (!measured) { setMessage(i18n.t("lens:lensChrome.viewportResizeFailed")); return; }
    if (!lensViewportMatches(target, measured)) {
      setSizeGap({ ...measured, devicePixelRatio: target.devicePixelRatio });
      setMessage(i18n.t("lens:lensFeedbackComparison.sizeStillDiffers", { width: target.width, height: target.height, currentWidth: measured.width, currentHeight: measured.height }));
      return;
    }
    setSizeGap(undefined);
    await compare();
  }

  async function decide(verdict: LensReviewVerdict) {
    const api = window.api?.lens;
    if (!capture || !api?.saveReviewRecord) return;
    const token = ++generation.current;
    setBusy("save"); setMessage(undefined);
    try {
      const result = await api.saveReviewRecord({
        taskId, workspaceId, lensSessionId, annotation, documentId: capture.documentId, pageKey: capture.pageKey, afterDataUrl: capture.dataUrl, verdict,
        beforeImageId: getLensCommentImageId({ workspaceId, lensSessionId, annotationId: annotation.id }),
      });
      if (token !== generation.current) return;
      if (result.ok) { setCapture(undefined); refreshSaved(); return; }
      if (result.code === "page-changed") { setCapture(undefined); setMessage(i18n.t("lens:lensReviewRecord.pageChangedBeforeConfirm")); return; }
      setMessage(i18n.t("lens:lensReviewRecord.saveFailed"));
    } catch { if (token === generation.current) setMessage(i18n.t("lens:lensReviewRecord.saveFailed")); }
    finally { if (token === generation.current) setBusy(null); }
  }

  async function changeVerdict(record: LensReviewRecord, verdict: LensReviewVerdict) {
    const api = window.api?.lens;
    if (!api?.setReviewRecordVerdict) return;
    setBusy("save"); setMessage(undefined);
    try {
      const result = await api.setReviewRecordVerdict({ id: record.id, verdict });
      if (!result.ok) setMessage(result.code === "page-changed" ? i18n.t("lens:lensReviewRecord.pageChangedBeforeConfirm") : i18n.t("lens:lensReviewRecord.saveFailed"));
    } catch { setMessage(i18n.t("lens:lensReviewRecord.saveFailed")); }
    finally { setBusy(null); refreshSaved(); }
  }

  const aspectRatio = targetAspectRatio(annotation);
  const hasRecord = saved.state.status === "ready" && saved.state.data.record !== null;
  const captured = annotation.review.page.viewport;
  // Only a size Lens can set is offered; until the page measures it, comparing stays off.
  const resizeSize = sizeGap && window.api?.lens?.setViewportSize ? lensResizeSizeFor(captured) : null;
  return <div className={sx(styles.editor)}>
    <div className={sx(styles.actions)}>
      <Button size="xs" disabled={busy !== null || !original || resizeSize !== null} onClick={() => void compare()}>
        {busy === "compare" ? i18n.t("lens:lensFeedbackComparison.capturing") : hasRecord ? i18n.t("lens:lensReviewRecord.compareAgain") : i18n.t("lens:lensFeedbackComparison.compareCurrentTarget")}
      </Button>
      {resizeSize !== null ? <Button size="xs" variant="primary" disabled={busy !== null || !original} data-lens-compare-match-size={`${captured.width}x${captured.height}`}
        onClick={() => void matchSizeAndCompare(resizeSize)}>
        {busy === "resize" ? i18n.t("lens:lensFeedbackComparison.matchingSize") : i18n.t("lens:lensFeedbackComparison.matchSize", { width: captured.width, height: captured.height })}
      </Button> : null}
    </div>
    {sizeGap && resizeSize === null ? <p className={sx(styles.hint)} data-lens-compare-size-manual="">
      {i18n.t("lens:lensFeedbackComparison.sizeNotSettable", { width: captured.width, height: captured.height })}</p> : null}
    {!original ? <p className={sx(styles.hint)}>{i18n.t("lens:lensFeedbackComparison.noOriginalImageWasCapturedSelectThe")}</p> : null}
    {capture && original ? (
      <section className={sx(styles.record)} aria-label={i18n.t("lens:lensReviewRecord.pendingRegion")}>
        <ReviewVersionCompare
          defaultMode="side-by-side"
          aspectRatio={aspectRatio}
          baselineLabel={i18n.t("lens:lensFeedbackComparison.before")}
          currentLabel={i18n.t("lens:lensFeedbackComparison.currentCapture")}
          baseline={<img className={sx(styles.compareImage)} src={original} alt={i18n.t("lens:lensFeedbackComparison.originalTarget")} />}
          current={<img className={sx(styles.compareImage)} src={capture.dataUrl} alt={i18n.t("lens:lensFeedbackComparison.currentTargetCandidate")} />}
        />
        <p className={sx(styles.hint)} role="status">{i18n.t("lens:lensFeedbackComparison.confirmThisIsTheSameTargetAnd")}</p>
        <div className={sx(styles.actions)}>
          <Button size="xs" variant="primary" disabled={busy !== null} onClick={() => void decide("confirmed")}>{i18n.t("lens:lensReviewRecord.confirm")}</Button>
          <Button size="xs" variant="outlined" disabled={busy !== null} onClick={() => void decide("needs-recheck")}>{i18n.t("lens:lensReviewRecord.needsRecheck")}</Button>
        </div>
      </section>
    ) : (
      <AsyncBoundary state={saved.state} onRetry={saved.refresh} describeError={() => i18n.t("lens:lensReviewRecord.readFailed")}>
        {(data) => data.record ? (
          <LensReviewRecordView
            record={data.record}
            image={data.image}
            original={original}
            aspectRatio={aspectRatio}
            busy={busy !== null}
            onVerdict={(verdict) => void changeVerdict(data.record!, verdict)}
          />
        ) : null}
      </AsyncBoundary>
    )}
    {message ? <p role="status" className={sx(styles.hint)}>{message}</p> : null}
  </div>;
}
