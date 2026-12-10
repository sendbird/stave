import { describe, expect, test } from "bun:test";
import { resolveServiceLinkBadge } from "@/lib/service-link-badges";

describe("resolveServiceLinkBadge", () => {
  test("resolves Figma design links with a humanized title", () => {
    expect(
      resolveServiceLinkBadge(
        "https://www.figma.com/design/AbCdEf123/Chat-Input-Redesign?node-id=12-34",
      ),
    ).toEqual({ kind: "figma", label: "Chat Input Redesign" });
  });

  test("falls back to the service name for Figma links without a title", () => {
    expect(resolveServiceLinkBadge("https://figma.com/file/AbCdEf123")).toEqual(
      { kind: "figma", label: "Figma" },
    );
  });

  test("resolves Jira issue links to the issue key", () => {
    expect(
      resolveServiceLinkBadge("https://company.atlassian.net/browse/DFE-1234"),
    ).toEqual({ kind: "jira", label: "DFE-1234" });
  });

  test("resolves Jira links on jira-branded hosts", () => {
    expect(
      resolveServiceLinkBadge("https://jira.example.com/browse/ABC-42"),
    ).toEqual({ kind: "jira", label: "ABC-42" });
  });

  test("resolves Crane task links to the Crane badge", () => {
    expect(
      resolveServiceLinkBadge(
        "https://tracker.example.com/apps/crane/w/TFE/task/CRN-42",
      ),
    ).toEqual({ kind: "crane", label: "CRN-42" });
  });

  test("keeps a Crane link off the Jira badge even on a Jira-looking host", () => {
    expect(
      resolveServiceLinkBadge(
        "https://jira.example.com/apps/crane/w/TFE/task/CRN-42",
      ),
    ).toEqual({ kind: "crane", label: "CRN-42" });
  });

  test("keeps resolving a genuine Jira link alongside the Crane branch", () => {
    expect(
      resolveServiceLinkBadge("https://company.atlassian.net/browse/CRN-42"),
    ).toEqual({ kind: "jira", label: "CRN-42" });
  });

  test("falls back to the service name for a Crane link without a task key", () => {
    expect(
      resolveServiceLinkBadge("https://tracker.example.com/apps/crane/w/TFE"),
    ).toEqual({ kind: "crane", label: "Crane" });
  });

  test("does not treat issue-key-shaped tokens on arbitrary hosts as Jira", () => {
    expect(
      resolveServiceLinkBadge("https://github.com/org/repo/tree/feat/ABC-42"),
    ).toEqual({ kind: "github", label: "repo:feat/ABC-42" });
    expect(
      resolveServiceLinkBadge("https://example.com/tickets/ABC-42"),
    ).toBeNull();
  });

  test("resolves Confluence page links to the page title", () => {
    expect(
      resolveServiceLinkBadge(
        "https://company.atlassian.net/wiki/spaces/ENG/pages/12345/Release+Checklist",
      ),
    ).toEqual({ kind: "confluence", label: "Release Checklist" });
  });

  test("prefers Confluence over Jira when the page title contains an issue key", () => {
    expect(
      resolveServiceLinkBadge(
        "https://company.atlassian.net/wiki/spaces/ENG/pages/12345/DFE-99+Rollout",
      ),
    ).toEqual({ kind: "confluence", label: "DFE-99 Rollout" });
  });

  test("falls back to the space key for Confluence links without a title", () => {
    expect(
      resolveServiceLinkBadge(
        "https://company.atlassian.net/wiki/spaces/ENG/pages/12345",
      ),
    ).toEqual({ kind: "confluence", label: "ENG" });
  });

  test("returns null for plain external links", () => {
    expect(resolveServiceLinkBadge("https://example.com/docs")).toBeNull();
    // Storybook detection needs a real story id (`component--story`).
    expect(resolveServiceLinkBadge("https://example.com/?path=/docs/intro")).toBeNull();
    expect(resolveServiceLinkBadge("https://example.com/iframe.html?id=42")).toBeNull();
    expect(resolveServiceLinkBadge("https://notslack.com/archives/C1/p1")).toBeNull();
    expect(resolveServiceLinkBadge("https://docs.google.com/forms/d/abc")).toBeNull();
  });

  test.each([
    // Slack
    ["https://team.slack.com/archives/C0123ABCD/p1733800000123456", "slack", "Slack message"],
    [
      "https://team.slack.com/archives/C0123ABCD/p1733800000123456?thread_ts=1733790000.000100&cid=C0123ABCD",
      "slack",
      "Slack thread",
    ],
    ["https://team.slack.com/archives/C0123ABCD", "slack", "Slack channel"],
    ["https://app.slack.com/client/T0123/C0123ABCD", "slack", "Slack channel"],
    ["https://app.slack.com/client/T0123/C0123ABCD/thread/C0123ABCD-1733800000.123456", "slack", "Slack thread"],
    ["https://team.slack.com/docs/T0123/F0123", "slack", "Slack canvas"],
    ["https://slack.com/intl/en-gb", "slack", "slack.com/intl/en-gb"],
    ["https://api.slack.com/methods", "slack", "api.slack.com/methods"],
    ["https://slack.com/", "slack", "Slack"],
    // GitHub
    ["https://github.com/org/stave/pull/1138", "github", "stave#1138"],
    ["https://github.com/org/stave/pull/1138/files", "github", "stave#1138"],
    ["https://github.com/org/stave/issues/42", "github", "stave#42"],
    ["https://github.com/org/stave/discussions/7", "github", "stave#7"],
    ["https://github.com/org/stave/commit/c8ba7ff28abcdef", "github", "stave@c8ba7ff"],
    ["https://github.com/org/stave/actions/runs/123456", "github", "stave Actions #123456"],
    ["https://github.com/org/stave/releases/tag/v0.36.9", "github", "stave v0.36.9"],
    ["https://github.com/org/stave/compare/main...feat", "github", "stave main...feat"],
    ["https://github.com/org/stave/blob/main/src/lib/service-link-badges.ts#L10", "github", "service-link-badges.ts"],
    ["https://github.com/org/stave/tree/main", "github", "stave:main"],
    ["https://github.com/org/stave", "github", "org/stave"],
    ["https://github.com/org", "github", "org"],
    ["https://github.com/notifications", "github", "github.com/notifications"],
    ["https://github.com/", "github", "GitHub"],
    ["https://github.com/users/me/projects/1", "github", "me/projects/1"],
    ["https://github.com/orgs/acme/projects/7/views/2", "github", "acme/projects/7"],
    ["https://github.com/orgs/acme/teams", "github", "acme"],
    ["https://github.com/org/stave/pull/new/feat/link-chips", "github", "stave:feat/link-chips"],
    ["https://gist.github.com/someone/abc123", "github", "Gist"],
    // GitLab
    ["https://gitlab.com/group/sub/app/-/merge_requests/12", "gitlab", "app!12"],
    ["https://gitlab.example.com/group/app/-/issues/3", "gitlab", "app#3"],
    ["https://gitlab.com/group/app", "gitlab", "group/app"],
    // Linear
    ["https://linear.app/acme/issue/ENG-123/fix-the-thing", "linear", "ENG-123"],
    ["https://linear.app/acme/project/composer-chips-1a2b3c4d5e6f", "linear", "composer chips"],
    // Notion
    ["https://www.notion.so/acme/Weekly-Sync-Notes-0123456789abcdef0123456789abcdef", "notion", "Weekly Sync Notes"],
    ["https://acme.notion.site/0123456789abcdef0123456789abcdef", "notion", "Notion"],
    // Google Workspace
    ["https://docs.google.com/document/d/abc/edit", "google-docs", "Google Docs"],
    ["https://docs.google.com/spreadsheets/d/abc/edit#gid=0", "google-sheets", "Google Sheets"],
    ["https://docs.google.com/presentation/d/abc/edit", "google-slides", "Google Slides"],
    ["https://drive.google.com/drive/folders/abc", "google-drive", "Google Drive"],
    ["https://meet.google.com/abc-defg-hij", "google-meet", "Meet abc-defg-hij"],
    // Meetings, recordings, monitoring, deploys
    ["https://acme.zoom.us/j/1234567890?pwd=x", "zoom", "Zoom 1234567890"],
    ["https://www.loom.com/share/Composer-chip-demo-0123456789abcdef0123456789abcdef", "loom", "Composer chip demo"],
    ["https://acme.sentry.io/issues/4567/?project=1", "sentry", "Sentry #4567"],
    ["https://docs.sentry.io/platforms/javascript", "sentry", "docs.sentry.io/platforms/javascript"],
    ["https://app.datadoghq.com/dashboard/abc-def", "datadog", "app.datadoghq.com/dashboard/abc-def"],
    ["https://docs.datadoghq.com/", "datadog", "Datadog"],
    ["https://stave-git-feat-chips-acme.vercel.app/settings", "vercel", "stave-git-feat-chips-acme"],
    ["https://vercel.com/acme/stave", "vercel", "acme/stave"],
    ["https://vercel.com/acme", "vercel", "acme"],
    ["https://vercel.com/docs/functions", "vercel", "vercel.com/docs/functions"],
    ["https://acme.zoom.us/signin", "zoom", "acme.zoom.us/signin"],
    ["https://main.d123abc456.amplifyapp.com", "amplify", "Amplify main"],
    // Atlassian fallback
    ["https://acme.atlassian.net/jira/software/projects/DFE/boards/1", "jira", "Jira"],
    // Storybook (any host)
    ["https://storybook.example.com/?path=/story/components-button--primary", "storybook", "Components Button / Primary"],
    ["https://storybook.example.com/iframe.html?id=forms-date-picker--default", "storybook", "Forms Date Picker / Default"],
  ])("resolves %s", (url, kind, label) => {
    expect(resolveServiceLinkBadge(url)).toEqual({ kind, label } as never);
  });

  test("returns null for non-http protocols and invalid input", () => {
    expect(resolveServiceLinkBadge("mailto:someone@figma.com")).toBeNull();
    expect(resolveServiceLinkBadge("not a url")).toBeNull();
    expect(resolveServiceLinkBadge("")).toBeNull();
    expect(resolveServiceLinkBadge(null)).toBeNull();
    expect(resolveServiceLinkBadge(undefined)).toBeNull();
  });
});
