import { afterEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildAgentRunFixtures } from "../src/dev/agent-run-preview/agent-run-fixtures";
import { BridgeAgentRunStripView } from "../src/components/agent-runs/BridgeAgentRunStrip";
import type { AgentRunDetail } from "../src/lib/agent-runs/api";
import { agentRunWaitChecksLink } from "../src/lib/agent-runs/agent-run-status";
import {
  eventWaitChecksLink,
  isCurrentEventWaitChecksLink,
  type AgentRunEventWait,
} from "../src/lib/agent-runs/event-wait";
import { applyAppLocale } from "@/i18n";

const START = new Date("2026-10-01T09:00:00.000Z");
const runs = buildAgentRunFixtures(START);
const baseWait = runs.eventWait.agentRun.eventWait!;
const HOST = "https://github.com";

afterEach(() => applyAppLocale("en"));

const watchOn = (number: number, url: string): NonNullable<AgentRunEventWait["watch"]> => ({
  pullRequest: { number, url, title: "Fix the export crash" },
  lastCheckedAt: START.toISOString(),
  lastSeen: { state: "OPEN", failingChecks: 0, conflicting: false, reviewComments: 0, checksPending: true },
  consecutiveReadFailures: 0,
  lastReadError: null,
  pendingSince: null,
});

function withWait(patch: Partial<AgentRunEventWait>, run: Partial<AgentRunDetail["agentRun"]> = {}): AgentRunDetail {
  return { ...runs.eventWait, agentRun: { ...runs.eventWait.agentRun, ...run, eventWait: { ...baseWait, ...patch } } };
}

describe("the Checks page of a run's active checks wait", () => {
  test("the same number in two repositories opens each repository's own page", () => {
    const app = agentRunWaitChecksLink(withWait({ target: "612", watch: watchOn(612, `${HOST}/acme/app/pull/612`) }));
    const web = agentRunWaitChecksLink(withWait({
      id: "wait-web",
      target: `${HOST}/Acme/Web/pull/612`,
      watch: watchOn(612, `${HOST}/acme/web/pull/612`),
    }));
    expect(app).toEqual({ waitId: baseWait.id, number: 612, repository: "github.com/acme/app", url: `${HOST}/acme/app/pull/612/checks` });
    expect(web).toEqual({ waitId: "wait-web", number: 612, repository: "github.com/acme/web", url: `${HOST}/acme/web/pull/612/checks` });
  });

  test("a pull request read by the host opens whatever the app's Reviews list; the branch's pull request too", () => {
    // Nothing here reads the Reviews list: the host's read is the only source.
    expect(agentRunWaitChecksLink(withWait({ target: null, watch: watchOn(77, `${HOST}/acme/app/pull/77`) }))?.url)
      .toBe(`${HOST}/acme/app/pull/77/checks`);
  });

  test("a number the host has not read yet names no repository, so nothing opens", () => {
    expect(agentRunWaitChecksLink(withWait({ target: "612" }))).toBeNull();
    expect(agentRunWaitChecksLink(withWait({ target: "612", watch: { ...watchOn(612, `${HOST}/acme/app/pull/612`), pullRequest: null } }))).toBeNull();
  });

  test("a watch on another pull request or repository than the wait names opens nothing", () => {
    expect(agentRunWaitChecksLink(withWait({ target: "613", watch: watchOn(612, `${HOST}/acme/app/pull/612`) }))).toBeNull();
    expect(agentRunWaitChecksLink(withWait({ target: `${HOST}/acme/web/pull/612`, watch: watchOn(612, `${HOST}/acme/app/pull/612`) }))).toBeNull();
    // The watch's own number and page disagree.
    expect(agentRunWaitChecksLink(withWait({ target: null, watch: watchOn(612, `${HOST}/acme/app/pull/611`) }))).toBeNull();
  });

  test("a page that is not an https pull request page opens nothing", () => {
    expect(agentRunWaitChecksLink(withWait({ target: null, watch: watchOn(612, "http://github.com/acme/app/pull/612") }))).toBeNull();
    expect(agentRunWaitChecksLink(withWait({ target: null, watch: watchOn(612, "javascript:alert(1)//x/y/pull/612") }))).toBeNull();
  });

  test("an ended wait, a review wait, a run between states or a turn in progress opens nothing", () => {
    const watch = watchOn(612, `${HOST}/acme/app/pull/612`);
    expect(agentRunWaitChecksLink(withWait({ watch, status: "expired", endedAt: START.toISOString(), endReason: "expired" }))).toBeNull();
    expect(agentRunWaitChecksLink(withWait({ watch, kind: "pull_request_review" }))).toBeNull();
    expect(agentRunWaitChecksLink(withWait({ watch }, { state: "paused" }))).toBeNull();
    expect(agentRunWaitChecksLink(withWait({ watch, waitingSince: undefined }))).toBeNull();
    expect(eventWaitChecksLink(null)).toBeNull();
  });

  test("a link shown earlier opens only while the run still waits on that wait and page", () => {
    const shown = eventWaitChecksLink({ ...baseWait, target: "612", watch: watchOn(612, `${HOST}/acme/app/pull/612`) })!;
    expect(isCurrentEventWaitChecksLink(shown, shown)).toBe(true);
    expect(isCurrentEventWaitChecksLink(shown, { ...shown })).toBe(true);
    // Replaced by a new wait on the same pull request: a new id.
    expect(isCurrentEventWaitChecksLink(shown, { ...shown, waitId: "wait-2" })).toBe(false);
    // The same wait now on another repository's page.
    expect(isCurrentEventWaitChecksLink(shown, { ...shown, url: `${HOST}/acme/web/pull/612/checks` })).toBe(false);
    // Ended or no longer readable.
    expect(isCurrentEventWaitChecksLink(shown, null)).toBe(false);
  });
});

describe("the Bridge run line", () => {
  const render = (detail: AgentRunDetail) =>
    renderToStaticMarkup(createElement(BridgeAgentRunStripView, { detail, onOpen: () => {} }));

  test("offers the Checks page of the pull request the host confirmed, beside the line that opens the task", () => {
    const html = render(withWait({ target: "612", watch: watchOn(612, `${HOST}/acme/app/pull/612`) }));
    expect(html).toContain(`href="${HOST}/acme/app/pull/612/checks"`);
    expect(html).toContain("Open PR #612 checks in browser");
    expect(html).toContain('data-bridge-wait-checks="github.com/acme/app"');
    // The line itself still opens the task; the link is its sibling, not nested in it.
    expect(html).toContain("Open the task.");
    expect(html).not.toMatch(/<button[^>]*>(?:(?!<\/button>).)*<a /s);
  });

  test("says it in Korean", () => {
    applyAppLocale("ko");
    expect(render(withWait({ target: "612", watch: watchOn(612, `${HOST}/acme/app/pull/612`) }))).toContain("브라우저에서 PR #612 검사 열기");
  });

  test("offers nothing for a wait the host has not confirmed", () => {
    const html = render(withWait({ target: "612" }));
    expect(html).not.toContain("data-bridge-wait-checks");
    expect(html).not.toContain("/checks");
  });
});
