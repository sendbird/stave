import { i18n, useTranslation } from "@/i18n";
import { contentLayout } from "./content-layout.styles";
import { cx, sx } from "../aui/utils/stylex";
import { focusRing } from "../aui/recipes/focus-ring";
import { transition } from "../aui/recipes/transition";
import type { MouseEvent } from "react";
import {
  Activity,
  BookOpen,
  Bug,
  Cable,
  CirclePlay,
  CloudUpload,
  ExternalLink,
  FileText,
  GitMerge,
  HardDrive,
  NotebookText,
  Presentation,
  Sheet,
  SquareKanban,
  Triangle,
  Video,
  type LucideIcon,
} from "lucide-react";
import { ExternalAnchor } from "@/components/ui/external-anchor";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  getServiceLinkName,
  type ServiceLinkBadgeInfo,
  type ServiceLinkKind,
} from "@/lib/service-link-badges";

export interface ServiceLinkBadgeProps {
  href: string;
  badge: ServiceLinkBadgeInfo;
  /** Optional display label (e.g. markdown link text) overriding the derived one. */
  label?: string;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
}

function FigmaBadgeIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 38 57"
      aria-hidden="true"
      className={cx(sx(contentLayout.serviceLogo), className)}
    >
      <path
        fill="#1abcfe"
        d="M19 28.5a9.5 9.5 0 1 1 19 0 9.5 9.5 0 0 1-19 0z"
      />
      <path
        fill="#0acf83"
        d="M0 47.5A9.5 9.5 0 0 1 9.5 38H19v9.5a9.5 9.5 0 1 1-19 0z"
      />
      <path fill="#ff7262" d="M19 0v19h9.5a9.5 9.5 0 1 0 0-19H19z" />
      <path
        fill="#f24e1e"
        d="M0 9.5A9.5 9.5 0 0 0 9.5 19H19V0H9.5A9.5 9.5 0 0 0 0 9.5z"
      />
      <path
        fill="#a259ff"
        d="M0 28.5A9.5 9.5 0 0 0 9.5 38H19V19H9.5A9.5 9.5 0 0 0 0 28.5z"
      />
    </svg>
  );
}

function JiraBadgeIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={cx(sx(contentLayout.serviceIcon), className)}
    >
      <path
        fill="#2684ff"
        d="M11.571 11.513H0a5.218 5.218 0 0 0 5.232 5.215h2.13v2.057A5.215 5.215 0 0 0 12.575 24V12.518a1.005 1.005 0 0 0-1.005-1.005zm5.723-5.756H5.736a5.215 5.215 0 0 0 5.215 5.214h2.129v2.058a5.218 5.218 0 0 0 5.215 5.214V6.758a1.001 1.001 0 0 0-1.001-1.001zM23.013 0H11.455a5.215 5.215 0 0 0 5.215 5.215h2.129v2.057A5.215 5.215 0 0 0 24 12.483V1.005A1.001 1.001 0 0 0 23.013 0z"
      />
    </svg>
  );
}

function ConfluenceBadgeIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={cx(sx(contentLayout.serviceIcon), className)}
    >
      <path
        fill="#2684ff"
        d="M.87 18.257c-.248.382-.53.875-.763 1.245a.764.764 0 0 0 .255 1.04l4.965 3.054a.764.764 0 0 0 1.058-.26c.199-.332.454-.763.733-1.221 1.967-3.247 3.945-2.853 7.508-1.146l4.957 2.337a.764.764 0 0 0 1.028-.382l2.364-5.346a.764.764 0 0 0-.382-1.007c-1.043-.49-3.117-1.466-4.98-2.365-6.71-3.258-12.415-3.047-16.743 3.983zm22.26-12.507c.248-.382.53-.875.763-1.245a.764.764 0 0 0-.256-1.04L18.673.411a.764.764 0 0 0-1.058.26c-.199.332-.454.763-.733 1.221-1.967 3.247-3.945 2.853-7.508 1.146L4.417.7a.764.764 0 0 0-1.028.39L1.025 6.436a.764.764 0 0 0 .382 1.007c1.043.49 3.117 1.466 4.98 2.365 6.71 3.257 12.415 3.047 16.743-3.984z"
      />
    </svg>
  );
}

function CraneBadgeIcon({ className }: { className?: string }) {
  // Crane has no brand mark to draw, so it reuses the connector glyph every
  // other Crane surface in the app already shows.
  return (
    <Cable
      aria-hidden="true"
      className={cx(sx(contentLayout.serviceIcon), className)}
    />
  );
}

function SlackBadgeIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={cx(sx(contentLayout.serviceIcon), className)}
    >
      <path
        fill="#e01e5a"
        d="M5.042 15.165a2.528 2.528 0 0 1-2.52 2.523A2.528 2.528 0 0 1 0 15.165a2.527 2.527 0 0 1 2.522-2.52h2.52v2.52zm1.271 0a2.527 2.527 0 0 1 2.521-2.52 2.527 2.527 0 0 1 2.521 2.52v6.313A2.528 2.528 0 0 1 8.834 24a2.528 2.528 0 0 1-2.521-2.522v-6.313z"
      />
      <path
        fill="#36c5f0"
        d="M8.834 5.042a2.528 2.528 0 0 1-2.521-2.52A2.528 2.528 0 0 1 8.834 0a2.528 2.528 0 0 1 2.521 2.522v2.52H8.834zm0 1.271a2.527 2.527 0 0 1 2.521 2.521 2.527 2.527 0 0 1-2.521 2.521H2.522A2.528 2.528 0 0 1 0 8.834a2.528 2.528 0 0 1 2.522-2.521h6.312z"
      />
      <path
        fill="#2eb67d"
        d="M18.956 8.834a2.528 2.528 0 0 1 2.522-2.521A2.528 2.528 0 0 1 24 8.834a2.528 2.528 0 0 1-2.522 2.521h-2.522V8.834zm-1.27 0a2.528 2.528 0 0 1-2.523 2.521 2.527 2.527 0 0 1-2.52-2.521V2.522A2.527 2.527 0 0 1 15.163 0a2.528 2.528 0 0 1 2.523 2.522v6.312z"
      />
      <path
        fill="#ecb22e"
        d="M15.163 18.956a2.528 2.528 0 0 1 2.523 2.522A2.528 2.528 0 0 1 15.163 24a2.527 2.527 0 0 1-2.52-2.522v-2.522h2.52zm0-1.27a2.527 2.527 0 0 1-2.52-2.523 2.527 2.527 0 0 1 2.52-2.52h6.315A2.528 2.528 0 0 1 24 15.163a2.528 2.528 0 0 1-2.522 2.523h-6.315z"
      />
    </svg>
  );
}

function GitHubBadgeIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
      className={cx(sx(contentLayout.serviceIcon), className)}
    >
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

/**
 * Services without a brand mark in the app draw a neutral glyph that follows
 * the surrounding text color, like the Crane badge.
 */
function glyphBadgeIcon(Glyph: LucideIcon) {
  return function GlyphBadgeIcon({ className }: { className?: string }) {
    return (
      <Glyph
        aria-hidden="true"
        className={cx(sx(contentLayout.serviceIcon), className)}
      />
    );
  };
}

const SERVICE_BADGE_ICONS: Record<
  ServiceLinkKind,
  (props: { className?: string }) => React.JSX.Element
> = {
  figma: FigmaBadgeIcon,
  jira: JiraBadgeIcon,
  crane: CraneBadgeIcon,
  confluence: ConfluenceBadgeIcon,
  slack: SlackBadgeIcon,
  github: GitHubBadgeIcon,
  gitlab: glyphBadgeIcon(GitMerge),
  linear: glyphBadgeIcon(SquareKanban),
  notion: glyphBadgeIcon(NotebookText),
  "google-docs": glyphBadgeIcon(FileText),
  "google-sheets": glyphBadgeIcon(Sheet),
  "google-slides": glyphBadgeIcon(Presentation),
  "google-drive": glyphBadgeIcon(HardDrive),
  "google-meet": glyphBadgeIcon(Video),
  zoom: glyphBadgeIcon(Video),
  loom: glyphBadgeIcon(CirclePlay),
  sentry: glyphBadgeIcon(Bug),
  datadog: glyphBadgeIcon(Activity),
  vercel: glyphBadgeIcon(Triangle),
  amplify: glyphBadgeIcon(CloudUpload),
  storybook: glyphBadgeIcon(BookOpen),
};

export function ServiceLinkIcon({
  kind,
  className,
}: {
  kind: ServiceLinkKind;
  className?: string;
}) {
  const Icon = SERVICE_BADGE_ICONS[kind];
  return <Icon className={className} />;
}

export function ServiceLinkBadge({
  href,
  badge,
  label,
  onClick,
}: ServiceLinkBadgeProps) {
  useTranslation();
  const Icon = SERVICE_BADGE_ICONS[badge.kind];
  const displayLabel = label?.trim() || badge.label;
  const tooltipLabel = i18n.t("ui:serviceLinkBadge.openIn", { service: getServiceLinkName(badge.kind), href });

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          render={
            <ExternalAnchor
              href={href}
              data-service-link-badge={badge.kind}
              aria-label={tooltipLabel}
              xstyle={contentLayout.serviceBadge}
              className={sx(focusRing.ring, transition.colors)}
              onClick={onClick}
            />
          }
        >
          <Icon />
          <span className={sx(contentLayout.serviceLabel)}>{displayLabel}</span>
          <ExternalLink
            aria-hidden="true"
            className={sx(contentLayout.externalIcon)}
          />
        </TooltipTrigger>
        <TooltipContent side="top" className={sx(contentLayout.serviceTooltip)}>
          {tooltipLabel}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
