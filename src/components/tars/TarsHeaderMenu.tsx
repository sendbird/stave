import { useRef, useState, type ComponentProps } from "react";
import { BookOpenText, ChartNoAxesColumn, CircleHelp, Ellipsis, Eraser } from "lucide-react";
import { DropdownMenu } from "@/components/aui/components/DropdownMenu";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { Button, Popover, PopoverAnchor } from "@/components/ui";
import { useTranslation } from "@/i18n";
import { TarsClearConversationDialog } from "./TarsClear";
import { TarsGuidePopup } from "./TarsGuide";
import { TarsInsights } from "./TarsInsights";

type HeaderView = "guide" | "knows" | "usage" | "clear";

export function TarsHeaderMenu({ onExample, insights, clear }: {
  onExample: (text: string) => void;
  insights: Omit<ComponentProps<typeof TarsInsights>, "view" | "onClose" | "returnFocus">;
  clear?: Omit<ComponentProps<typeof TarsClearConversationDialog>, "open" | "onClose" | "returnFocus">;
}) {
  const { t } = useTranslation(["shell"]);
  const trigger = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState<HeaderView | null>(null);
  const close = () => setView(null);
  const label = t("shell:tars.moreActions");
  return <>
    <Popover open={view === "guide"} onOpenChange={(open) => { if (!open) close(); }}>
      <PopoverAnchor>
        <DropdownMenu placement="bottom-end" trigger={<Ellipsis aria-hidden />}
          triggerProps={{ ref: trigger, render: (props) => <Tooltip content={label}><Button {...props} variant="ghost" size="icon-sm" aria-label={label} /></Tooltip> }}
          groups={[
            { items: [
              { label: t("shell:tars.guide.help"), icon: <CircleHelp aria-hidden />, onSelect: () => setView("guide") },
              { label: t("shell:tars.knows.open"), icon: <BookOpenText aria-hidden />, disabled: !insights.identity, onSelect: () => setView("knows") },
              { label: t("shell:tars.usage.open"), icon: <ChartNoAxesColumn aria-hidden />, disabled: !insights.identity, onSelect: () => setView("usage") },
            ] },
            ...(clear ? [{ items: [{
              label: t("shell:tars.clear.conversation.button"), icon: <Eraser aria-hidden />, tone: "danger" as const,
              disabled: clear.busy || !(clear.count || clear.work?.stop || clear.work?.ended), onSelect: () => setView("clear"),
            }] }] : []),
          ]} />
      </PopoverAnchor>
      <TarsGuidePopup onExample={onExample} returnFocus={trigger} />
    </Popover>
    <TarsInsights {...insights} view={view === "knows" || view === "usage" ? view : null} onClose={close} returnFocus={trigger} />
    {clear ? <TarsClearConversationDialog {...clear} open={view === "clear"} onClose={close} returnFocus={trigger} /> : null}
  </>;
}
