import { describe, expect, test } from "bun:test";
import { parsePromptTokenSegments } from "@/lib/prompt-token-chips";
import type { CommandPaletteItem } from "@/lib/commands";
import type { SkillCatalogEntry } from "@/lib/skills/types";
import type { WorkspaceInformationReferenceOption } from "@/lib/workspace-information-references";

const command: CommandPaletteItem = {
  id: "provider:/review",
  command: "/review",
  insertText: "/review ",
  description: "Run a review",
  source: "provider_native",
  searchText: "/review review",
};

const skill: SkillCatalogEntry = {
  id: "skill:local:review",
  slug: "review-helper",
  name: "Review helper",
  description: "Review current changes",
  scope: "local",
  provider: "shared",
  path: "/tmp/skills/review-helper/SKILL.md",
  realPath: "/tmp/skills/review-helper/SKILL.md",
  sourceRootPath: "/tmp/skills",
  sourceRootRealPath: "/tmp/skills",
  invocationToken: "$review-helper",
  instructions: "Review current changes.",
};

const informationOption: WorkspaceInformationReferenceOption = {
  reference: {
    section: "todo",
    scope: "section",
    label: "Todos",
    token: "@info:todo",
  },
  title: "Todos",
  description: "Reference all todos.",
  group: "Sections",
  kind: "section",
  searchText: "@info:todo todos reference all todos",
};

describe("parsePromptTokenSegments", () => {
  test("parses slash command, skill, and Information tokens into chip descriptors", () => {
    const segments = parsePromptTokenSegments(
      "Run /review with $review-helper and @info:todo",
      {
        commandPaletteItems: [command],
        skillPaletteItems: [skill],
        workspaceInformationReferenceOptions: [informationOption],
      },
    );

    expect(
      segments
        .filter((segment) => segment.type === "token")
        .map((segment) =>
          segment.type === "token"
            ? {
                kind: segment.descriptor.kind,
                token: segment.descriptor.token,
                label: segment.descriptor.label,
              }
            : null,
        ),
    ).toEqual([
      { kind: "command", token: "/review", label: "/review" },
      { kind: "skill", token: "$review-helper", label: "Review helper" },
      { kind: "information", token: "@info:todo", label: "Todos" },
    ]);
  });

  test("parses @lens into a Lens browser chip descriptor", () => {
    const segments = parsePromptTokenSegments("Inspect @lens and report", {});

    expect(segments).toMatchObject([
      { type: "text", text: "Inspect " },
      {
        type: "token",
        descriptor: {
          kind: "information",
          token: "@lens",
          label: "Lens browser",
        },
      },
      { type: "text", text: " and report" },
    ]);
  });

  test("parses @web into a provider browser chip descriptor", () => {
    const segments = parsePromptTokenSegments("Open this with @web", {});

    expect(segments).toMatchObject([
      { type: "text", text: "Open this with " },
      {
        type: "token",
        descriptor: {
          kind: "information",
          token: "@web",
          label: "Web browser",
          detail: "Provider browser",
        },
      },
    ]);
  });

  test("does not treat @lens-prefixed words as Lens chips", () => {
    const segments = parsePromptTokenSegments(
      "Check @lenses and @website today",
      {},
    );

    expect(segments).toEqual([
      { type: "text", text: "Check @lenses and @website today" },
    ]);
  });

  test("does not treat incomplete triggers as chips", () => {
    const segments = parsePromptTokenSegments("Try / $ @ @info", {
      commandPaletteItems: [command],
      skillPaletteItems: [skill],
      workspaceInformationReferenceOptions: [informationOption],
    });

    expect(segments).toEqual([{ type: "text", text: "Try / $ @ @info" }]);
  });

  test("supports provider passthrough commands when generic commands are enabled", () => {
    const segments = parsePromptTokenSegments("/unknown-command now", {
      allowGenericCommandTokens: true,
    });

    expect(segments).toMatchObject([
      {
        type: "token",
        descriptor: {
          kind: "command",
          token: "/unknown-command",
          label: "/unknown-command",
        },
      },
      { type: "text", text: " now" },
    ]);
  });

  test("parses recognized service links into badge chip descriptors", () => {
    const segments = parsePromptTokenSegments(
      "See https://company.atlassian.net/browse/DFE-1234 for details",
    );

    expect(segments).toEqual([
      { type: "text", text: "See " },
      {
        type: "token",
        descriptor: {
          kind: "link",
          token: "https://company.atlassian.net/browse/DFE-1234",
          label: "DFE-1234",
          detail: "https://company.atlassian.net/browse/DFE-1234",
          serviceLink: "jira",
        },
      },
      { type: "text", text: " for details" },
    ]);
  });

  test("parses Figma and Confluence links with derived labels", () => {
    const segments = parsePromptTokenSegments(
      "https://www.figma.com/design/AbC123/Chat-Redesign?node-id=1-2 and https://company.atlassian.net/wiki/spaces/ENG/pages/9/Release+Notes",
    );

    expect(
      segments
        .filter((segment) => segment.type === "token")
        .map((segment) =>
          segment.type === "token"
            ? {
                kind: segment.descriptor.kind,
                label: segment.descriptor.label,
                serviceLink: segment.descriptor.serviceLink,
              }
            : null,
        ),
    ).toEqual([
      { kind: "link", label: "Chat Redesign", serviceLink: "figma" },
      { kind: "link", label: "Release Notes", serviceLink: "confluence" },
    ]);
  });

  test("keeps trailing punctuation out of service link chips", () => {
    const segments = parsePromptTokenSegments(
      "(see https://company.atlassian.net/browse/DFE-7).",
    );

    expect(segments).toMatchObject([
      { type: "text", text: "(see " },
      {
        type: "token",
        descriptor: {
          kind: "link",
          token: "https://company.atlassian.net/browse/DFE-7",
          label: "DFE-7",
        },
      },
      { type: "text", text: ")." },
    ]);
  });

  test("leaves unrecognized URLs as plain text unless generic links are enabled", () => {
    const segments = parsePromptTokenSegments(
      "Check http://example.com/docs and https://example.org",
    );

    expect(segments).toEqual([
      {
        type: "text",
        text: "Check http://example.com/docs and https://example.org",
      },
    ]);
  });

  test("parses Slack and GitHub links into service chips", () => {
    const segments = parsePromptTokenSegments(
      "From https://sendbird.slack.com/archives/C0123ABCD/p1733800000123456 fix https://github.com/org/stave/pull/1138 now",
    );

    expect(segments).toEqual([
      { type: "text", text: "From " },
      {
        type: "token",
        descriptor: {
          kind: "link",
          token: "https://sendbird.slack.com/archives/C0123ABCD/p1733800000123456",
          label: "Slack message",
          detail: "https://sendbird.slack.com/archives/C0123ABCD/p1733800000123456",
          serviceLink: "slack",
        },
      },
      { type: "text", text: " fix " },
      {
        type: "token",
        descriptor: {
          kind: "link",
          token: "https://github.com/org/stave/pull/1138",
          label: "stave#1138",
          detail: "https://github.com/org/stave/pull/1138",
          serviceLink: "github",
        },
      },
      { type: "text", text: " now" },
    ]);
  });

  test("chips other URLs by host and path when generic links are enabled", () => {
    const segments = parsePromptTokenSegments(
      "Read https://docs.example.com/guide/setup?tab=1, then http://localhost:5173/settings now",
      { allowGenericLinkTokens: true },
    );

    expect(segments).toEqual([
      { type: "text", text: "Read " },
      {
        type: "token",
        descriptor: {
          kind: "link",
          token: "https://docs.example.com/guide/setup?tab=1",
          label: "docs.example.com/guide/setup",
          detail: "https://docs.example.com/guide/setup?tab=1",
        },
      },
      { type: "text", text: ", then " },
      {
        type: "token",
        descriptor: {
          kind: "link",
          token: "http://localhost:5173/settings",
          label: "localhost:5173/settings",
          detail: "http://localhost:5173/settings",
        },
      },
      { type: "text", text: " now" },
    ]);
  });

  test("defers every link chip until non-URL text follows it", () => {
    const composer = { allowGenericLinkTokens: true, deferTrailingLinkTokens: true };
    for (const typing of [
      "Open https://example.com/pa",
      "Open http://localhost:",
      "Open https://docs.example.",
      "Open https://example.com/search?",
      "Open https://github.com",
      "Open https://github.com/acme/rpo",
      "See (https://company.atlassian.net/browse/DFE-7).",
    ]) {
      expect(parsePromptTokenSegments(typing, composer)).toEqual([
        { type: "text", text: typing },
      ]);
    }
    expect(
      parsePromptTokenSegments("Open https://github.com/acme/repo now", composer),
    ).toMatchObject([
      { type: "text", text: "Open " },
      { type: "token", descriptor: { label: "acme/repo", serviceLink: "github" } },
      { type: "text", text: " now" },
    ]);
    expect(
      parsePromptTokenSegments("Open http://localhost:3000/x\nnext", composer),
    ).toMatchObject([
      { type: "text", text: "Open " },
      { type: "token", descriptor: { label: "localhost:3000/x" } },
      { type: "text", text: "\nnext" },
    ]);
  });

  test("keeps the link under the caret as text until the caret leaves it", () => {
    const composer = { allowGenericLinkTokens: true, deferTrailingLinkTokens: true };
    const text = "Look at https://github.com/acme/rpo please";
    const urlStart = text.indexOf("https");
    const urlEnd = urlStart + "https://github.com/acme/rpo".length;
    for (const caret of [urlEnd, urlEnd - 2, urlStart + 1]) {
      expect(
        parsePromptTokenSegments(text, { ...composer, editingRange: { start: caret, end: caret } }),
      ).toEqual([{ type: "text", text }]);
    }
    for (const caret of [urlStart, urlEnd + 1, text.length]) {
      expect(
        parsePromptTokenSegments(text, { ...composer, editingRange: { start: caret, end: caret } }),
      ).toMatchObject([
        { type: "text", text: "Look at " },
        { type: "token", descriptor: { label: "acme/rpo" } },
        { type: "text", text: " please" },
      ]);
    }
    // A selection that only covers the URL from outside still shows the chip.
    expect(
      parsePromptTokenSegments(text, { ...composer, editingRange: { start: 0, end: text.length } }),
    ).toHaveLength(3);
  });

  test("keeps links already shown as chips when only the selection moved", () => {
    const composer = { allowGenericLinkTokens: true, deferTrailingLinkTokens: true };
    const text = "see https://github.com/acme/repo, now";
    const urlStart = text.indexOf("https");
    const afterComma = text.indexOf(",") + 1;
    const caret = { start: afterComma, end: afterComma };
    // A caret after the comma still counts as editing a URL that is text.
    expect(parsePromptTokenSegments(text, { ...composer, editingRange: caret })).toEqual([
      { type: "text", text },
    ]);
    expect(
      parsePromptTokenSegments(text, { ...composer, editingRange: caret, keepLinkChipsAt: [urlStart] }),
    ).toMatchObject([
      { type: "text", text: "see " },
      { type: "token", descriptor: { label: "acme/repo" } },
      { type: "text", text: ", now" },
    ]);
    // Only a link that starts at a listed offset is kept.
    expect(
      parsePromptTokenSegments(text, { ...composer, editingRange: caret, keepLinkChipsAt: [urlStart + 1] }),
    ).toEqual([{ type: "text", text }]);
  });

  test("measures the caret against the whole prompt when pasted blocks split it", () => {
    const block = { id: 1, text: "\nline".repeat(30), lineCount: 31 };
    const text = `${block.text} see https://example.com/a now`;
    const urlEnd = text.indexOf(" now");
    const options = {
      allowGenericLinkTokens: true,
      deferTrailingLinkTokens: true,
      pastedTextBlocks: [block],
    };
    expect(
      parsePromptTokenSegments(text, { ...options, editingRange: { start: urlEnd, end: urlEnd } })
        .filter((segment) => segment.type === "token")
        .map((segment) => segment.type === "token" && segment.descriptor.kind),
    ).toEqual(["pasted"]);
    expect(
      parsePromptTokenSegments(text, { ...options, editingRange: { start: text.length, end: text.length } })
        .filter((segment) => segment.type === "token")
        .map((segment) => segment.type === "token" && segment.descriptor.kind),
    ).toEqual(["pasted", "link"]);
  });

  test("chips a URL that ends right before a pasted text block", () => {
    const block = { id: 1, text: "\nline".repeat(30), lineCount: 31 };
    const segments = parsePromptTokenSegments(
      `Read https://example.com/log${block.text}`,
      {
        allowGenericLinkTokens: true,
        deferTrailingLinkTokens: true,
        pastedTextBlocks: [block],
      },
    );

    expect(segments).toMatchObject([
      { type: "text", text: "Read " },
      { type: "token", descriptor: { kind: "link", label: "example.com/log" } },
      { type: "token", descriptor: { kind: "pasted" } },
    ]);
  });

  test("shortens long generic link labels to host and last path segment", () => {
    const segments = parsePromptTokenSegments(
      "https://developer.mozilla.org/en-US/docs/Web/API/Intl/DateTimeFormat \n",
      { allowGenericLinkTokens: true },
    );

    expect(segments[0]).toMatchObject({
      type: "token",
      descriptor: { label: "developer.mozilla.org/…/DateTimeFormat" },
    });
  });

  test("does not tokenize URL-shaped text without a preceding boundary", () => {
    const segments = parsePromptTokenSegments(
      "prefix:https://company.atlassian.net/browse/DFE-1",
    );

    expect(segments).toEqual([
      { type: "text", text: "prefix:https://company.atlassian.net/browse/DFE-1" },
    ]);
  });

  test("does not parse generic slash commands in path-like mid-sentence positions", () => {
    const segments = parsePromptTokenSegments("Open /tmp/example", {
      allowGenericCommandTokens: true,
    });

    expect(segments).toEqual([{ type: "text", text: "Open /tmp/example" }]);
  });
});
