import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WorkspaceCleanupSettings } from "../src/components/layout/WorkspaceCleanupSettings";

describe("Tidy automatically in Settings > Workspaces", () => {
  test("offers one checkbox per registered project, off until the host says otherwise", () => {
    const html = renderToStaticMarkup(createElement(WorkspaceCleanupSettings, { repositories: [
      { repositoryPath: "/tmp/alpha", repositoryName: "alpha" },
      { repositoryPath: "/tmp/beta", repositoryName: "beta" },
    ] }));
    expect(html).toContain("Tidy automatically");
    expect(html).toContain("about once an hour");
    expect(html).toContain("alpha");
    expect(html).toContain("beta");
    // Four policy rules and two projects, none checked before the setting is read.
    expect(html.match(/role="checkbox"/g)?.length).toBe(6);
    expect(html).not.toContain('aria-checked="true"');
  });

  test("says so when no project is registered", () => {
    expect(renderToStaticMarkup(createElement(WorkspaceCleanupSettings, { repositories: [] }))).toContain("No projects yet.");
  });
});
