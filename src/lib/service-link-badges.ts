import { i18n } from "@/i18n/runtime";
import {
  extractAmplifyLinkReference,
  extractConfluencePageReference,
  extractCraneIssueReference,
  extractFigmaResourceReference,
  extractJiraIssueReference,
  extractSlackThreadReference,
} from "@/lib/workspace-information";

export type ServiceLinkKind =
  | "figma"
  | "jira"
  | "crane"
  | "confluence"
  | "slack"
  | "github"
  | "gitlab"
  | "linear"
  | "notion"
  | "google-docs"
  | "google-sheets"
  | "google-slides"
  | "google-drive"
  | "google-meet"
  | "zoom"
  | "loom"
  | "sentry"
  | "datadog"
  | "vercel"
  | "amplify"
  | "storybook";

export interface ServiceLinkBadgeInfo {
  kind: ServiceLinkKind;
  label: string;
}

const SERVICE_LINK_NAMES: Record<ServiceLinkKind, string> = {
  figma: "Figma",
  jira: "Jira",
  crane: "Crane",
  confluence: "Confluence",
  slack: "Slack",
  github: "GitHub",
  gitlab: "GitLab",
  linear: "Linear",
  notion: "Notion",
  "google-docs": "Google Docs",
  "google-sheets": "Google Sheets",
  "google-slides": "Google Slides",
  "google-drive": "Google Drive",
  "google-meet": "Google Meet",
  zoom: "Zoom",
  loom: "Loom",
  sentry: "Sentry",
  datadog: "Datadog",
  vercel: "Vercel",
  amplify: "Amplify",
  storybook: "Storybook",
};

export function getServiceLinkName(kind: ServiceLinkKind) {
  return SERVICE_LINK_NAMES[kind];
}

function parseHttpUrl(value: string) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function decodeSegment(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function pathSegments(url: URL) {
  return url.pathname.split("/").filter(Boolean).map(decodeSegment);
}

function isHostOrSubdomain(host: string, domain: string) {
  return host === domain || host.endsWith(`.${domain}`);
}

function badge(kind: ServiceLinkKind, label?: string | null) {
  return { kind, label: label?.trim() || SERVICE_LINK_NAMES[kind] };
}

/**
 * Turn a `Page-Title-0123abcd…` slug (Notion, Loom, Linear) into "Page Title",
 * dropping the trailing opaque id. Returns "" when only the id is left.
 */
function humanizeSlugWithTrailingId(slug: string) {
  return slug
    .replace(/(?:^|-)[0-9a-f]{12,}$/i, "")
    .replace(/[-_+]+/g, " ")
    .trim();
}

const GITHUB_RESERVED_OWNERS = new Set([
  "about",
  "apps",
  "codespaces",
  "collections",
  "dashboard",
  "enterprise",
  "explore",
  "features",
  "issues",
  "login",
  "marketplace",
  "new",
  "notifications",
  "orgs",
  "pricing",
  "pulls",
  "search",
  "settings",
  "sponsors",
  "topics",
  "trending",
]);

function resolveGitHubBadge(url: URL): ServiceLinkBadgeInfo {
  if (url.hostname === "gist.github.com") {
    return badge("github", "Gist");
  }
  const [owner, repo, section, ...rest] = pathSegments(url);
  if (!owner || GITHUB_RESERVED_OWNERS.has(owner.toLowerCase())) {
    return badge("github");
  }
  if (!repo) {
    return badge("github", owner);
  }
  const first = rest[0] ?? "";
  switch (section) {
    case "pull":
    case "pulls":
    case "issues":
    case "discussions":
      return badge(
        "github",
        /^\d+$/.test(first) ? `${repo}#${first}` : `${owner}/${repo}`,
      );
    case "commit":
    case "commits":
      return badge(
        "github",
        /^[0-9a-f]{7,40}$/i.test(first)
          ? `${repo}@${first.slice(0, 7)}`
          : `${owner}/${repo}`,
      );
    case "actions":
      return badge(
        "github",
        first === "runs" && /^\d+$/.test(rest[1] ?? "")
          ? `${repo} Actions #${rest[1]}`
          : `${repo} Actions`,
      );
    case "releases":
      return badge(
        "github",
        first === "tag" && rest[1] ? `${repo} ${rest[1]}` : `${repo} releases`,
      );
    case "compare":
      return badge("github", first ? `${repo} ${first}` : `${owner}/${repo}`);
    case "blob": {
      const fileName = rest.length > 1 ? rest[rest.length - 1] : "";
      return badge("github", fileName || `${owner}/${repo}`);
    }
    case "tree":
      // Branch names may contain slashes, so keep the whole ref + path.
      return badge("github", rest.length ? `${repo}:${rest.join("/")}` : repo);
    default:
      return badge("github", `${owner}/${repo}`);
  }
}

function resolveGitLabBadge(url: URL): ServiceLinkBadgeInfo {
  const segments = pathSegments(url);
  const separator = segments.indexOf("-");
  const projectPath = separator >= 0 ? segments.slice(0, separator) : segments;
  const project = projectPath[projectPath.length - 1] ?? "";
  if (separator < 0) {
    return badge("gitlab", projectPath.join("/"));
  }
  const [section, id] = segments.slice(separator + 1);
  if (section === "merge_requests" && id && /^\d+$/.test(id)) {
    return badge("gitlab", `${project}!${id}`);
  }
  if ((section === "issues" || section === "work_items") && id && /^\d+$/.test(id)) {
    return badge("gitlab", `${project}#${id}`);
  }
  if (section === "commit" && id && /^[0-9a-f]{7,40}$/i.test(id)) {
    return badge("gitlab", `${project}@${id.slice(0, 7)}`);
  }
  return badge("gitlab", projectPath.join("/"));
}

function resolveLinearBadge(url: URL): ServiceLinkBadgeInfo {
  const [, section, id, slug] = pathSegments(url);
  if (section === "issue" && id && /^[A-Za-z][A-Za-z0-9]*-\d+$/.test(id)) {
    return badge("linear", id.toUpperCase());
  }
  if (section === "project" && id) {
    return badge("linear", humanizeSlugWithTrailingId(id));
  }
  return badge("linear", slug ? humanizeSlugWithTrailingId(slug) : "");
}

function resolveSlackBadge(url: URL, value: string): ServiceLinkBadgeInfo {
  const segments = pathSegments(url);
  const thread = extractSlackThreadReference(value);
  if (thread) {
    const messageSegment = segments[2] ?? "";
    if (!/^p\d+$/.test(messageSegment)) {
      return badge("slack", i18n.t("ui:serviceLinkBadge.slackChannel"));
    }
    return badge(
      "slack",
      url.searchParams.has("thread_ts")
        ? i18n.t("ui:serviceLinkBadge.slackThread")
        : i18n.t("ui:serviceLinkBadge.slackMessage"),
    );
  }
  // https://app.slack.com/client/<team>/<channel>[/thread/<channel>-<ts>]
  if (segments[0] === "client" && segments[2]) {
    return badge(
      "slack",
      segments[3] === "thread"
        ? i18n.t("ui:serviceLinkBadge.slackThread")
        : i18n.t("ui:serviceLinkBadge.slackChannel"),
    );
  }
  if (segments[0] === "docs" || segments[0] === "canvas") {
    return badge("slack", i18n.t("ui:serviceLinkBadge.slackCanvas"));
  }
  return badge("slack");
}

function resolveGoogleBadge(url: URL, host: string): ServiceLinkBadgeInfo | null {
  if (host === "docs.google.com") {
    const [app] = pathSegments(url);
    if (app === "document") return badge("google-docs");
    if (app === "spreadsheets") return badge("google-sheets");
    if (app === "presentation") return badge("google-slides");
    return null;
  }
  if (host === "drive.google.com") {
    return badge("google-drive");
  }
  if (host === "meet.google.com") {
    const [code] = pathSegments(url);
    return badge(
      "google-meet",
      code && /^[a-z]{3,4}-[a-z]{4}-[a-z]{3,4}$/i.test(code)
        ? `Meet ${code}`
        : "",
    );
  }
  return null;
}

function resolveStorybookBadge(url: URL): ServiceLinkBadgeInfo | null {
  // Storybook runs on arbitrary hosts, so detect its manager (`?path=/story/…`)
  // and iframe (`iframe.html?id=…`) URL shapes instead of a hostname.
  const storyPath = url.searchParams.get("path")?.trim() ?? "";
  const storyId =
    /^\/(?:story|docs)\/(.+)$/.exec(storyPath)?.[1] ??
    (url.pathname.endsWith("/iframe.html")
      ? url.searchParams.get("id")?.trim()
      : undefined);
  if (!storyId) {
    return null;
  }
  // `components-button--primary` → "Components Button / Primary". Story ids
  // flatten the title hierarchy into dashes, so keep every word.
  const [componentId = "", storyName = ""] = storyId.split("--");
  const humanize = (part: string) =>
    part
      .split(/[-_]+/)
      .filter(Boolean)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ");
  const label = [humanize(componentId), humanize(storyName)]
    .filter(Boolean)
    .join(" / ");
  return badge("storybook", label);
}

/**
 * Resolve a URL to a recognized service badge (Figma, Jira, Crane, Confluence,
 * Slack, GitHub, GitLab, Linear, Notion, Google Workspace, meeting, monitoring,
 * deploy-preview and Storybook links).
 * Returns null for every other URL so callers can fall back to a plain link.
 */
export function resolveServiceLinkBadge(
  raw?: string | null,
): ServiceLinkBadgeInfo | null {
  const value = raw?.trim();
  if (!value) {
    return null;
  }
  const url = parseHttpUrl(value);
  if (!url) {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "").toLowerCase();

  const figmaReference = extractFigmaResourceReference(value);
  if (figmaReference) {
    return {
      kind: "figma",
      label: figmaReference.title || SERVICE_LINK_NAMES.figma,
    };
  }

  // Confluence must win over Jira: both live on *.atlassian.net and a
  // Confluence page title may contain an issue-key-shaped token.
  const confluenceReference = extractConfluencePageReference(value);
  if (confluenceReference) {
    return {
      kind: "confluence",
      label:
        confluenceReference.title ||
        confluenceReference.spaceKey ||
        SERVICE_LINK_NAMES.confluence,
    };
  }

  // Ahead of the Jira branch: a Crane task URL carries a Jira-shaped issue key,
  // so on a Jira-looking host it would otherwise pick up the Jira identity.
  const craneReference = extractCraneIssueReference(value);
  if (craneReference) {
    return {
      kind: "crane",
      label: craneReference.issueKey || SERVICE_LINK_NAMES.crane,
    };
  }

  // Restrict Jira detection to Jira-looking hosts — the issue-key pattern
  // alone would false-positive on ticket-shaped tokens in arbitrary URLs.
  if (host.endsWith("atlassian.net") || host.includes("jira")) {
    const jiraReference = extractJiraIssueReference(value);
    if (jiraReference) {
      return { kind: "jira", label: jiraReference.issueKey };
    }
    if (url.pathname.startsWith("/jira/")) {
      return badge("jira");
    }
  }

  if (isHostOrSubdomain(host, "slack.com")) {
    return resolveSlackBadge(url, value);
  }

  if (host === "github.com" || host === "gist.github.com") {
    return resolveGitHubBadge(url);
  }

  if (host === "gitlab.com" || host.startsWith("gitlab.")) {
    return resolveGitLabBadge(url);
  }

  if (host === "linear.app") {
    return resolveLinearBadge(url);
  }

  if (isHostOrSubdomain(host, "notion.so") || host.endsWith(".notion.site")) {
    const last = pathSegments(url).pop() ?? "";
    return badge("notion", humanizeSlugWithTrailingId(last));
  }

  const googleBadge = resolveGoogleBadge(url, host);
  if (googleBadge) {
    return googleBadge;
  }

  if (isHostOrSubdomain(host, "zoom.us")) {
    const [section, meetingId] = pathSegments(url);
    return badge(
      "zoom",
      (section === "j" || section === "my") && meetingId
        ? `Zoom ${meetingId}`
        : "",
    );
  }

  if (host === "loom.com") {
    const [section, slug] = pathSegments(url);
    return badge(
      "loom",
      (section === "share" || section === "embed") && slug
        ? humanizeSlugWithTrailingId(slug)
        : "",
    );
  }

  if (isHostOrSubdomain(host, "sentry.io")) {
    const segments = pathSegments(url);
    const issueId = segments[segments.indexOf("issues") + 1];
    return badge(
      "sentry",
      segments.includes("issues") && issueId && /^\d+$/.test(issueId)
        ? `Sentry #${issueId}`
        : "",
    );
  }

  if (
    isHostOrSubdomain(host, "datadoghq.com") ||
    isHostOrSubdomain(host, "datadoghq.eu") ||
    isHostOrSubdomain(host, "ddog-gov.com")
  ) {
    return badge("datadog");
  }

  if (host.endsWith(".vercel.app")) {
    return badge("vercel", host.slice(0, -".vercel.app".length));
  }
  if (host === "vercel.com") {
    const [team, project] = pathSegments(url);
    return badge("vercel", project ? `${team}/${project}` : "");
  }

  const amplifyReference = extractAmplifyLinkReference(value);
  if (amplifyReference) {
    return badge("amplify", `Amplify ${amplifyReference.branch}`);
  }

  return resolveStorybookBadge(url);
}
