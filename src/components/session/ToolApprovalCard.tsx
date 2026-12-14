import { i18n, Trans, useTranslation } from "@/i18n";
import * as stylex from "@stylexjs/stylex";
import { useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import {
  Approval,
  type ApprovalDecision,
  type ApprovalOutcome,
} from "@/components/aui/components/Approval";
import { Button } from "@/components/aui/components/Button";
import { Kbd } from "@/components/aui/components/Kbd";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx, type StyleXValue } from "@/components/aui/utils/stylex";
import { describeApprovalDecider } from "@/components/approvals/ApprovalRecord";
import { getToolTitle } from "@/components/session/message/assistant-trace.utils";
import { APPROVAL_DELIVERY_GUARD_MS } from "@/components/session/approval-delivery-guard";
import { formatTime } from "@/i18n/format";
import { readApprovalDeadline } from "@/lib/approvals/approval-expiry";
import type { ApprovalRisk } from "@/lib/approvals/approval-resolution";
import {
  formatKeyStepParts,
  parseKeyStep,
  resolveKeybindingPlatform,
} from "@/lib/keybindings/key-chord";
import { getDefaultKeybindingKeys, getKeybinding } from "@/lib/keybindings/keybinding-registry";
import {
  formatTrustedToolEntry,
  hasTrustedToolEntry,
  isTrustedToolEntryForBash,
  removeTrustedToolEntry,
} from "@/lib/providers/trusted-tools";
import { useAppStore } from "@/store/app.store";
import type { ApprovalPart } from "@/types/chat";

export { APPROVAL_DELIVERY_GUARD_MS };

export interface ToolApprovalDecision {
  approved: boolean;
  scope: "once" | "always";
}

export function describeShellAlwaysAllowScope(entry: string | undefined) {
  return entry && isTrustedToolEntryForBash(entry)
    ? i18n.t("ui:approval.shellAlwaysAllowScope")
    : undefined;
}

/** The status word for a risk the request reported. */
export function describeApprovalRisk(risk: ApprovalRisk): string {
  switch (risk) {
    case "network-access": return i18n.t("ui:approval.risk.networkAccess");
    case "file-system-access": return i18n.t("ui:approval.risk.fileSystemAccess");
    case "write-outside-repository": return i18n.t("ui:approval.risk.writeOutsideRepository");
    case "credential-access": return i18n.t("ui:approval.risk.credentialAccess");
    case "irreversible-remote": return i18n.t("ui:approval.risk.irreversibleRemote");
  }
}

/**
 * "Auto-denies at 16:24 if nobody answers": when the runtime's timer will deny
 * a pending request, read from the request's `expiresAt`. A wall-clock time and
 * no countdown, so nothing ticks on screen; nothing shows for a request with
 * no deadline ahead.
 */
export function ApprovalExpiryNote(props: { part: Pick<ApprovalPart, "expiresAt" | "state">; xstyle?: StyleXValue }) {
  useTranslation();
  const deadline = props.part.state === "approval-requested" ? readApprovalDeadline(props.part.expiresAt) : null;
  if (!deadline) return null;
  return (
    <span className={sx(styles.actionNote, props.xstyle)} data-approval-expiry="">
      <Trans
        i18n={i18n}
        ns="ui"
        i18nKey="approval.autoDeniesAt"
        components={{ time: <time dateTime={deadline.toISOString()}>{formatTime(deadline)}</time> }}
      />
    </span>
  );
}

/**
 * "Couldn't confirm delivery": the delivery guard passed while the request is
 * still pending. Shown only then, so a confirmed answer never reopens the
 * decisions; choosing again answers the same request.
 */
export function ApprovalDeliveryUnconfirmedNote(props: { xstyle?: StyleXValue }) {
  useTranslation();
  return (
    <span
      className={sx(styles.actionNote, props.xstyle)}
      data-approval-delivery-unconfirmed=""
      role="status"
    >
      {i18n.t("ui:approval.deliveryUnconfirmed")}
    </span>
  );
}

/**
 * A recorded approval, or `null` while the gate is still open.
 *
 * The decision word follows the part's state; who decided and when come from
 * its `resolution`. A person's allow names its grant (once or always) when it
 * was recorded; a part from before the record, or one allowed automatically,
 * is AUI's `allowed`, because a scoped word would state a fact nobody wrote
 * down. `approval-interrupted` is `lapsed` — the turn that asked ended —
 * which is neither a denial nor a pending gate.
 */
export function toApprovalOutcome(
  part: Pick<ApprovalPart, "state" | "resolution">,
): ApprovalOutcome | null {
  const { resolution } = part;
  const audit = resolution
    ? { by: describeApprovalDecider(resolution), at: formatTime(resolution.decidedAt) }
    : {};
  switch (part.state) {
    case "approval-requested":
      return null;
    case "approval-responded":
      return {
        decision: resolution?.source === "user" && resolution.scope
          ? (resolution.scope === "always" ? "allow-always" : "allow-once")
          : "allowed",
        ...audit,
      };
    case "output-denied":
      return { decision: "deny", ...audit };
    case "approval-interrupted":
      return { decision: "lapsed" };
  }
}

export function toToolApprovalDecision(
  decision: ApprovalDecision,
): ToolApprovalDecision {
  return {
    approved: decision !== "deny",
    scope: decision === "allow-always" ? "always" : "once",
  };
}

/**
 * The card's "Allow once" shortcut, from the keybinding registry so the
 * shortcut list, its docs and the card agree: Cmd+Enter on macOS, Ctrl+Enter
 * elsewhere. The keycaps are decoration; `aria-keyshortcuts` carries it.
 */
export function useAllowOnceShortcut() {
  return useMemo(() => {
    const platform = resolveKeybindingPlatform();
    const [keys = "mod+enter"] = getDefaultKeybindingKeys(getKeybinding("approval.allow-once"), platform);
    const parts = formatKeyStepParts(parseKeyStep(keys), platform);
    return {
      ariaKeyShortcuts: platform === "mac" ? "Meta+Enter" : "Control+Enter",
      hint: (
        <span aria-hidden="true" className={sx(styles.keys)} data-approval-shortcut="">
          {parts.map((part, index) => (
            <Kbd key={`${part}-${index}`} size="sm">
              {part}
            </Kbd>
          ))}
        </span>
      ),
    };
  }, []);
}

/**
 * The resolved card's note when "Always allow" kept a Stave trusted-tools
 * entry: what it trusts and a Remove that revokes it in place. Shown while
 * the entry is still trusted; after Remove it says so where the button was,
 * so a keyboard user keeps a position.
 */
function TrustedRuleNote(props: { entry: string }) {
  useTranslation();
  const { entry } = props;
  const trusted = useAppStore((state) =>
    hasTrustedToolEntry({ entries: state.settings.trustedTools, entry }),
  );
  const updateSettings = useAppStore((state) => state.updateSettings);
  const [removedHere, setRemovedHere] = useState(false);
  const removedRef = useRef<HTMLSpanElement>(null);
  const reclaimFocusRef = useRef(false);

  useEffect(() => {
    if (removedHere && reclaimFocusRef.current) {
      reclaimFocusRef.current = false;
      removedRef.current?.focus({ preventScroll: true });
    }
  }, [removedHere]);

  if (removedHere && !trusted) {
    return (
      <span ref={removedRef} role="status" tabIndex={-1} data-trusted-rule-removed="">
        {i18n.t("ui:approval.trustedRemoved")}
      </span>
    );
  }
  if (!trusted) {
    return null;
  }
  const label = formatTrustedToolEntry(entry);
  return (
    <span className={sx(styles.trusted)} data-trusted-rule="">
      <Trans
        i18n={i18n}
        ns="ui"
        i18nKey="approval.trusted"
        components={{ entry: <code className={sx(styles.entry)}>{label}</code> }}
      />
      <span aria-hidden="true">·</span>
      <Button
        aria-label={i18n.t("ui:approval.removeTrustedLabel", { entry: label })}
        onClick={(event) => {
          reclaimFocusRef.current = event.currentTarget.contains(document.activeElement)
            || event.currentTarget === document.activeElement;
          const entries = useAppStore.getState().settings.trustedTools;
          updateSettings({ patch: { trustedTools: removeTrustedToolEntry({ entries, entry }) } });
          setRemovedHere(true);
        }}
        size="xs"
        variant="link"
      >
        {i18n.t("ui:approval.removeTrusted")}
      </Button>
    </span>
  );
}

export type ToolApprovalCardProps = {
  part: ApprovalPart;
  onDecide: (decision: ToolApprovalDecision) => void;
  /** `compact` outside the transcript: the composer, a child slot, Bridge. */
  density?: "default" | "compact" | "grouped";
  /** Controlled in-flight state; omit to let the card track its own. */
  busy?: boolean;
  /**
   * With a controlled `busy`: the caller's delivery guard passed while the
   * request is still pending. Ignored when the card tracks its own.
   */
  deliveryUnconfirmed?: boolean;
  /** Blocks the decisions without claiming one is being recorded. */
  disabled?: boolean;
  /** Why the controls are blocked, shown after the decision set. */
  note?: ReactNode;
  /** Host actions after the decision set (a keyboard hint, for example). */
  actions?: ReactNode;
  /**
   * Offer "Always allow" here. It is shown only when the runtime said the
   * grant is honored on later calls (`supportsAllowAlways`); `false` hides it
   * where the answer goes through the host, which keeps no grant. It never
   * widens what the runtime supports.
   */
  allowAlways?: boolean;
  /**
   * The subagent that asked, when the caller found its starting call. A
   * request with an owner but no name says a subagent asked, without one.
   */
  requestedBy?: string;
} & Omit<
  ComponentProps<typeof Approval>,
  | "title"
  | "description"
  | "arguments"
  | "outcome"
  | "busy"
  | "onDecide"
  | "allowAlways"
  | "allowOnceShortcut"
  | "density"
  | "actions"
  | "risk"
  // `part` is also an HTML attribute (CSS shadow parts); here it is the
  // approval part.
  | "part"
>;

function approvalInput(input: string) {
  // Keep the entire payload whenever an approval has scope beyond the command.
  try {
    const args: unknown = JSON.parse(input);
    if (args && typeof args === "object" && Object.keys(args).length === 1 &&
      "command" in args && typeof args.command === "string" && args.command.trim()) return args.command;
  } catch {
    // Already plain text.
  }
  return input;
}

/**
 * The one approval card: a tool approval part drawn with AUI `Approval`
 * wherever it is answered — the transcript, a delegated child's slot and
 * Bridge. Every surface shows the same title, description and input and the
 * same decision words ("Allow once", "Always allow" wherever the runtime
 * honors it and the answer goes straight to it, "Deny"), answers Cmd/Ctrl+Enter
 * as "Allow once" while the card holds focus, and blocks the decision set from
 * the moment one is sent until the part leaves pending or the delivery guard
 * passes; then, with the request still pending, it says delivery could not be
 * confirmed and offers the decisions again. A surface that coordinates
 * several cards passes `busy` itself; otherwise the card keeps its own.
 */
export function ToolApprovalCard(props: ToolApprovalCardProps) {
  useTranslation();
  const {
    part,
    onDecide,
    density = "default",
    busy: controlledBusy,
    deliveryUnconfirmed,
    disabled = false,
    note,
    actions,
    allowAlways,
    requestedBy,
    ...rest
  } = props;
  const pending = part.state === "approval-requested";
  // The decision this card sent, and whether the guard passed before the
  // request left pending. Both read against the current part, so a card
  // reused for another request starts clean.
  const [sent, setSent] = useState<{
    requestId: string;
    phase: "sending" | "unconfirmed";
  } | null>(null);
  const ownSent = pending && sent?.requestId === part.requestId ? sent.phase : null;
  const ownBusy = ownSent === "sending";
  const allowOnceShortcut = useAllowOnceShortcut();

  useEffect(() => {
    if (!ownBusy) {
      return;
    }
    const requestId = part.requestId;
    const timer = window.setTimeout(
      () => setSent({ requestId, phase: "unconfirmed" }),
      APPROVAL_DELIVERY_GUARD_MS,
    );
    return () => window.clearTimeout(timer);
  }, [ownBusy, part.requestId]);

  const busy = controlledBusy ?? ownBusy;
  const unconfirmed = pending && !busy && (
    controlledBusy === undefined ? ownSent === "unconfirmed" : deliveryUnconfirmed === true
  );
  const offersAllowAlways = part.supportsAllowAlways === true && allowAlways !== false;
  const shellScope = pending && offersAllowAlways
    ? describeShellAlwaysAllowScope(part.trustedToolEntry)
    : undefined;
  const expires = pending && readApprovalDeadline(part.expiresAt) !== null;
  const hostActions =
    note != null || actions != null || expires || shellScope || unconfirmed ? (
      <>
        {actions}
        {unconfirmed ? <ApprovalDeliveryUnconfirmedNote /> : null}
        {note}
        {expires ? <ApprovalExpiryNote part={part} /> : null}
        {shellScope ? <span className={sx(styles.actionNote)}>{shellScope}</span> : null}
      </>
    ) : undefined;
  const outcome = toApprovalOutcome(part);
  const trustedEntry =
    outcome?.decision === "allow-always" && part.trustedToolEntry
      ? part.trustedToolEntry
      : null;
  const toolTitle = getToolTitle(part.toolName);
  const title = part.ownerAgentId ? (
    <>
      {toolTitle}
      <span className={sx(styles.requester)}>
        {requestedBy ? (
          <Trans
            i18n={i18n}
            ns="ui"
            i18nKey="approval.requestedBy"
            components={{ agent: <span className={sx(styles.requesterName)}>{requestedBy}</span> }}
          />
        ) : (
          i18n.t("ui:approval.requestedBySubagent")
        )}
      </span>
    </>
  ) : (
    toolTitle
  );

  return (
    <Approval
      {...rest}
      actions={hostActions}
      allowAlways={offersAllowAlways}
      allowOnceShortcut={allowOnceShortcut}
      arguments={
        part.input
          ? [
              {
                id: "input",
                label: i18n.t("session:turnEventDecisions.label"),
                value: approvalInput(part.input),
              },
            ]
          : undefined
      }
      loading={busy}
      data-approval-request-id={part.requestId}
      density={density}
      description={part.description || undefined}
      onDecide={
        disabled || !pending
          ? undefined
          : (decision) => {
              if (busy) {
                return;
              }
              setSent({ requestId: part.requestId, phase: "sending" });
              onDecide(toToolApprovalDecision(decision));
            }
      }
      outcome={
        outcome && trustedEntry
          ? { ...outcome, note: <TrustedRuleNote entry={trustedEntry} /> }
          : outcome
      }
      risk={part.risk ? describeApprovalRisk(part.risk) : undefined}
      title={title}
    />
  );
}

const styles = stylex.create({
  keys: {
    alignItems: "center",
    display: "inline-flex",
    gap: vars["--aui-space-2"],
    marginInlineStart: vars["--aui-space-4"],
  },
  requester: {
    color: vars["--aui-color-text-muted"],
    fontWeight: vars["--aui-font-weight-regular"],
    marginInlineStart: vars["--aui-space-4"],
  },
  actionNote: {
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-body"],
    lineHeight: vars["--aui-line-height-normal"],
    overflowWrap: "anywhere",
  },
  requesterName: {
    color: vars["--aui-color-text"],
    fontWeight: vars["--aui-font-weight-medium"],
  },
  trusted: {
    alignItems: "baseline",
    display: "inline-flex",
    flexWrap: "wrap",
    gap: vars["--aui-space-4"],
  },
  entry: {
    fontFamily: vars["--aui-font-mono"],
    overflowWrap: "anywhere",
  },
});
