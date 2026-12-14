import { sx } from "@/components/aui/utils/stylex";
import { conversationTurnActionsStyles as iconStyles } from "./conversation-turn-actions.styles";
import { useEffect, useMemo, useState } from "react";
import { History } from "lucide-react";
import { useTranslation } from "@/i18n";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui";
import { PROMPT_TOOLBAR_ICON_BUTTON } from "@/components/ai-elements/prompt-input-toolbar-parts";
import type { ModelSelectorOption } from "@/components/ai-elements/model-selector.utils";
import type { PromptDraft } from "@/types/chat";
import { draftHasContent, rememberChoice, resolveChoice, workingCopy, type RecentChoice } from "./composer-tools";

const parked = new Map<string, ReturnType<typeof workingCopy>>();
const recent = new Map<string, RecentChoice[]>();

export function ComposerDraftMenu(props: {
  scope: string;
  account: string;
  draft: PromptDraft;
  text: string;
  disabled: boolean;
  locked: boolean;
  selected: ModelSelectorOption;
  effort?: string;
  options: readonly ModelSelectorOption[];
  onChange: (copy: ReturnType<typeof workingCopy>) => void;
  onSelect: (choice: NonNullable<ReturnType<typeof resolveChoice>>) => void;
}) {
  const { t } = useTranslation(["composer"]);
  const { account, scope, selected, effort } = props;
  const [open, setOpen] = useState(false);
  const current = workingCopy(props.draft, props.text);
  const occupied = draftHasContent(current);
  const saved = parked.get(scope);
  const choices = useMemo(() => props.options.filter((option) => option.providerId === selected.providerId), [props.options, selected.providerId]);
  useEffect(() => {
    if (!selected.available || selected.isAuto) return;
    const next = { model: selected.model, effort: effort as RecentChoice["effort"] };
    if (resolveChoice(next, choices)) recent.set(account, rememberChoice(recent.get(account) ?? [], next));
  }, [account, selected.model, selected.available, selected.isAuto, effort, choices]);
  const alternatives = (recent.get(account) ?? []).filter((entry) => entry.model !== selected.model || entry.effort !== effort);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger render={
        <Button type="button" size="icon-sm" variant="ghost" className={PROMPT_TOOLBAR_ICON_BUTTON}
          disabled={props.disabled} aria-label={t("composer:editing.tools")} title={t("composer:editing.tools")}>
          <History className={sx(iconStyles.iconMd)} />
        </Button>
      } />
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={Boolean(props.draft.questionReply) || (!saved && !occupied)} onSelect={() => {
          if (occupied) parked.set(scope, current);
          else parked.delete(scope);
          props.onChange(saved ?? { text: "", attachedFilePaths: [], attachments: [], promptBatch: undefined });
        }}>
          {saved ? (occupied ? t("composer:editing.swap") : t("composer:editing.restore")) : t("composer:editing.park")}
        </DropdownMenuItem>
        {alternatives.length ? <DropdownMenuLabel>{t("composer:editing.recent")}</DropdownMenuLabel> : null}
        {alternatives.map((choice) => {
          const result = resolveChoice(choice, choices);
          return <DropdownMenuItem key={JSON.stringify(choice)} disabled={props.locked || !result}
            onSelect={() => { if (result && !props.locked) props.onSelect(result); }}>
            {[choice.model, choice.effort, !result ? t("composer:editing.unavailable") : props.locked ? t("composer:editing.busy") : null].filter(Boolean).join(" · ")}
          </DropdownMenuItem>;
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
