import * as stylex from "@stylexjs/stylex";
import { i18n } from "@/i18n";
import { sx } from "@/components/aui/utils/stylex";
import { Switch } from "@/components/ui";
import { SegmentedControl } from "@/components/system/SegmentedControl";
import type { ConcretePrMergeMethod, RepoMergeSettings } from "../TopBarOpenPR.utils";
import { FIELD_LABEL_CLASS } from "./create-pr-dialog-panels";
import { openPrStyles } from "../top-bar-open-pr.styles";

export interface MergeFields {
  method: ConcretePrMergeMethod;
  autoMerge: boolean;
  /** Open the PR as a draft; a draft is never queued for auto-merge. */
  draft: boolean;
  repoSettings?: RepoMergeSettings;
  onMethodChange: (method: ConcretePrMergeMethod) => void;
  onAutoMergeChange: (enabled: boolean) => void;
  onDraftChange: (draft: boolean) => void;
}

const METHODS = [
  { value: "squash", label: "sourceControl:createPullRequestDialog.squash", allowed: "squashMergeAllowed" },
  { value: "merge", label: "sourceControl:createPullRequestDialog.mergeCommit", allowed: "mergeCommitAllowed" },
  { value: "rebase", label: "sourceControl:createPullRequestDialog.rebase", allowed: "rebaseMergeAllowed" },
] as const satisfies readonly { value: ConcretePrMergeMethod; label: string; allowed: keyof RepoMergeSettings }[];

/**
 * The Create PR dialog's merge settings: Draft, merge method and auto-merge.
 * A draft is never queued for auto-merge, so Draft turns the auto-merge
 * switch off and locks it while it is on.
 */
export function CreatePullRequestMergeSettings(props: { merge: MergeFields; busy: boolean }) {
  return (
    <div className={sx(openPrStyles.mergeCard)}>
      <p className={FIELD_LABEL_CLASS}>{i18n.t("sourceControl:createPullRequestDialog.mergeBehavior")}</p>

      <div className={sx(openPrStyles.settingRow)}>
        <div className={sx(openPrStyles.minWidthZero)}>
          <label
            className={sx(openPrStyles.settingLabel)}
            htmlFor="create-pr-draft"
          >
            {i18n.t("sourceControl:createPullRequestDialog.draft")}
          </label>
          <p className={sx(openPrStyles.settingHint)}>
            {i18n.t("sourceControl:createPullRequestDialog.draftHint")}
          </p>
        </div>
        <Switch
          id="create-pr-draft"
          // The label's `htmlFor` reaches the hidden input, not the switch a screen reader focuses.
          aria-label={i18n.t("sourceControl:createPullRequestDialog.draft")}
          className={sx(openPrStyles.autoMergeSwitch)}
          checked={props.merge.draft}
          onCheckedChange={props.merge.onDraftChange}
          disabled={props.busy}
        />
      </div>

      <div
        {...stylex.props(openPrStyles.divider)}
        aria-hidden="true"
      />

      <div className={sx(openPrStyles.settingRow)}>
        <div className={sx(openPrStyles.minWidthZero)}>
          <span
            id="create-pr-merge-method-label"
            className={sx(openPrStyles.settingLabel)}
          >
            {i18n.t("sourceControl:createPullRequestDialog.mergeMethod")}
          </span>
          <p className={sx(openPrStyles.settingHint)}>
            {i18n.t("sourceControl:createPullRequestDialog.usedWhenThePRIsMerged")}
          </p>
        </div>
        {/* Three short choices: a segmented control, as Settings uses for the same shape. */}
        <SegmentedControl<ConcretePrMergeMethod>
          aria-labelledby="create-pr-merge-method-label"
          density="regular"
          xstyle={styles.methodControl}
          value={props.merge.method}
          onValueChange={props.merge.onMethodChange}
          disabled={props.busy}
          options={METHODS.map((method) => {
            const notAllowed = props.merge.repoSettings?.[method.allowed] === false;
            return {
              value: method.value,
              label: i18n.t(method.label),
              disabled: notAllowed,
              title: notAllowed ? i18n.t("sourceControl:createPullRequestDialog.methodNotAllowed") : undefined,
            };
          })}
        />
      </div>

      <div
        {...stylex.props(openPrStyles.divider)}
        aria-hidden="true"
      />

      <div className={sx(openPrStyles.settingRow)}>
        <div className={sx(openPrStyles.minWidthZero)}>
          <label
            className={sx(openPrStyles.settingLabel)}
            htmlFor="create-pr-auto-merge"
          >
            {i18n.t("sourceControl:createPullRequestDialog.autoMerge")}
          </label>
          <p className={sx(openPrStyles.settingHint)}>
            {props.merge.repoSettings?.autoMergeAllowed === false
              ? i18n.t("sourceControl:createPullRequestDialog.disabledByRepositorySettings")
              : props.merge.draft
                ? i18n.t("sourceControl:createPullRequestDialog.autoMergeOffForDraft")
                : i18n.t("sourceControl:createPullRequestDialog.mergeAutomaticallyAfterRequiredChecksPass")}
          </p>
        </div>
        <Switch
          id="create-pr-auto-merge"
          aria-label={i18n.t("sourceControl:createPullRequestDialog.autoMerge")}
          className={sx(openPrStyles.autoMergeSwitch)}
          checked={props.merge.autoMerge && !props.merge.draft}
          onCheckedChange={props.merge.onAutoMergeChange}
          disabled={
            props.busy ||
            props.merge.draft ||
            props.merge.repoSettings?.autoMergeAllowed === false
          }
        />
      </div>
    </div>
  );
}

const styles = stylex.create({
  methodControl: { justifySelf: "end" },
});
