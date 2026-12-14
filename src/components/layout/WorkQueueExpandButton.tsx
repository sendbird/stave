import { useTranslation } from "@/i18n";
import { Maximize2 } from "lucide-react";
import { sx } from "@/components/aui/utils/stylex";
import { repositorySidebarStyles } from "@/components/layout/repository-workspace-sidebar.styles";
import { Button, Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui";
import { useAppStore } from "@/store/app.store";

/**
 * The Work queue's expand control. Bridge View is the Work queue's full view:
 * every workspace as a card, in the same order (`work-attention-order.ts`),
 * with the attention rail and board filters the sidebar has no room for.
 */
export function WorkQueueExpandButton() {
  const { t } = useTranslation(["bridge"]);
  const openBridgeView = useAppStore((state) => state.openBridgeView);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            xstyle={repositorySidebarStyles.chromeButtonSidebar}
            onClick={() => openBridgeView()}
            data-testid="work-queue-open-full-view"
            aria-label={t("bridge:sidebarWorkQueue.openFullView")}
          />
        }
      >
        <Maximize2 className={sx(repositorySidebarStyles.iconMd)} />
      </TooltipTrigger>
      <TooltipContent side="top">{t("bridge:sidebarWorkQueue.openFullView")}</TooltipContent>
    </Tooltip>
  );
}
