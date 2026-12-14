import { afterEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MessageResponse } from "../src/components/ai-elements/message";
import { useAppStore } from "../src/store/app.store";

const previous = useAppStore.getState();
afterEach(() => useAppStore.setState({ repositoryPath: previous.repositoryPath, repositoryFiles: previous.repositoryFiles, activeWorkspaceId: previous.activeWorkspaceId, workspacePathById: previous.workspacePathById }));
const content = "[Source](src/example.ts) and `src/example.ts` and [/tmp/repo/src/example.ts](/tmp/repo/src/example.ts). [Documentation](https://example.com/docs).";
function setWorkspace() {
  useAppStore.setState({ repositoryPath: "/tmp/repo", activeWorkspaceId: "file-context", workspacePathById: { "file-context": "/tmp/repo" }, repositoryFiles: ["src/example.ts"] });
}

describe("MessageResponse file context", () => {
  test("ordinary task responses keep resolving relative paths and inline code by default", () => {
    setWorkspace();
    const html = renderToStaticMarkup(createElement(MessageResponse, null, content));
    expect(html.match(/href="src\/example.ts" data-message-file-link="true"/g)?.length).toBe(2);
    expect(html).toContain('href="https://example.com/docs"');
  });
  test("global responses render local paths as text while keeping external links", () => {
    setWorkspace();
    const html = renderToStaticMarkup(createElement(MessageResponse, { fileLinkContext: "none" }, content));
    expect(html).not.toContain("data-message-file-link");
    expect(html).not.toContain('href="src/example.ts"');
    expect(html).not.toContain('href="/tmp/repo/src/example.ts"');
    expect(html).toContain("src/example.ts");
    expect(html).toContain('href="https://example.com/docs"');
  });
  test("user messages with only link tokens keep markdown and render service badges", () => {
    const html = renderToStaticMarkup(createElement(MessageResponse, { tokenizePromptTokens: true }, "Review https://github.com/acme/stave/pull/12\n\n- **first**\n- second\n\n```ts\nconst x = 1;\n```"));
    expect(html).toContain('data-service-link-badge="github"');
    expect(html).toContain(">stave#12</span>");
    expect(html).toMatch(/<strong[^>]*>first<\/strong>/);
    expect(html).toMatch(/<li[^>]*>second<\/li>/);
    expect(html).toContain("<code>const x = 1;</code>");
    expect(html).not.toContain("```");
  });
  test("user messages with a command token still render tokens", () => {
    const html = renderToStaticMarkup(createElement(MessageResponse, { tokenizePromptTokens: true }, "/review https://github.com/acme/stave/pull/12"));
    expect(html).toContain("/review");
    expect(html).toContain('data-service-link-badge="github"');
  });
});
