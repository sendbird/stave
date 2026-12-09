import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  externalizeClaudeMcpSecrets,
  resolveClaudeMcpServers,
  type ClaudeMcpConfigDiagnostic,
} from "../electron/providers/claude-mcp-config";

const tempDirectories: string[] = [];
const staveServers = {
  "stave-local-mcp": {
    type: "http" as const,
    url: "http://127.0.0.1:43123/mcp",
    headers: {
      Authorization: "Bearer <stave-token>",
    },
  },
};

async function makeTempDirectory() {
  const directory = await mkdtemp(path.join(tmpdir(), "stave-claude-mcp-"));
  tempDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    tempDirectories.splice(0).map((directory) =>
      rm(directory, {
        recursive: true,
        force: true,
      }),
    ),
  );
});

describe("Claude MCP config merging", () => {
  test("merges user, project, local, and Stave servers with native precedence", async () => {
    const root = await makeTempDirectory();
    const claudeConfigDir = path.join(root, "claude-config");
    const cwd = path.join(root, "workspace");
    await mkdir(claudeConfigDir, { recursive: true });
    await mkdir(cwd, { recursive: true });

    await writeFile(
      path.join(claudeConfigDir, ".claude.json"),
      JSON.stringify({
        mcpServers: {
          "user-only": {
            type: "http",
            url: "https://user.example.test/mcp",
            headers: {
              Authorization: "Bearer <user-token>",
            },
          },
          precedence: {
            command: "user-command",
          },
          "stave-local-mcp": {
            type: "http",
            url: "https://stale.example.test/mcp",
          },
        },
        projects: {
          [cwd]: {
            mcpServers: {
              "local-only": {
                command: "local-command",
                args: ["--local"],
              },
              precedence: {
                command: "local-command",
              },
            },
          },
        },
      }),
    );
    await writeFile(
      path.join(cwd, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          "project-only": {
            type: "sse",
            url: "https://project.example.test/events",
          },
          precedence: {
            command: "project-command",
          },
        },
      }),
    );

    const overrides: Array<{
      serverName: string;
      replacedSource: "user" | "project" | "local";
    }> = [];
    const resolved = await resolveClaudeMcpServers({
      cwd,
      claudeConfigDir,
      staveServers,
      onStaveOverride: (override) => overrides.push(override),
    });

    expect(resolved).toEqual({
      "user-only": {
        type: "http",
        url: "https://user.example.test/mcp",
        headers: {
          Authorization: "Bearer <user-token>",
        },
      },
      precedence: {
        type: "stdio",
        command: "local-command",
      },
      "stave-local-mcp": staveServers["stave-local-mcp"],
      "project-only": {
        type: "sse",
        url: "https://project.example.test/events",
      },
      "local-only": {
        type: "stdio",
        command: "local-command",
        args: ["--local"],
      },
    });
    expect(overrides).toEqual([
      {
        serverName: "stave-local-mcp",
        replacedSource: "user",
      },
    ]);
  });

  test("keeps strict mode isolated to Stave-owned servers", async () => {
    const root = await makeTempDirectory();
    const claudeConfigDir = path.join(root, "claude-config");
    const cwd = path.join(root, "workspace");
    await mkdir(claudeConfigDir, { recursive: true });
    await mkdir(cwd, { recursive: true });
    await writeFile(
      path.join(claudeConfigDir, ".claude.json"),
      "{ invalid config with <private-value>",
    );

    const diagnostics: ClaudeMcpConfigDiagnostic[] = [];
    expect(
      await resolveClaudeMcpServers({
        cwd,
        claudeConfigDir,
        staveServers,
        strict: true,
        onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
      }),
    ).toEqual(staveServers);
    expect(diagnostics).toEqual([]);
  });

  test("omits programmatic MCP config when Stave local MCP is unavailable", async () => {
    const root = await makeTempDirectory();
    const claudeConfigDir = path.join(root, "claude-config");
    const cwd = path.join(root, "workspace");
    await mkdir(claudeConfigDir, { recursive: true });
    await mkdir(cwd, { recursive: true });
    await writeFile(
      path.join(claudeConfigDir, ".claude.json"),
      JSON.stringify({
        mcpServers: {
          native: {
            command: "native-command",
          },
        },
      }),
    );

    expect(
      await resolveClaudeMcpServers({
        cwd,
        claudeConfigDir,
      }),
    ).toBeUndefined();
  });

  test("reports invalid files without including their contents", async () => {
    const root = await makeTempDirectory();
    const claudeConfigDir = path.join(root, "claude-config");
    const cwd = path.join(root, "workspace");
    await mkdir(claudeConfigDir, { recursive: true });
    await mkdir(cwd, { recursive: true });
    await writeFile(
      path.join(claudeConfigDir, ".claude.json"),
      '{ "mcpServers": { "private": { "headers": "<private-value>" }',
    );

    const diagnostics: ClaudeMcpConfigDiagnostic[] = [];
    const resolved = await resolveClaudeMcpServers({
      cwd,
      claudeConfigDir,
      staveServers,
      onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
    });

    expect(resolved).toEqual(staveServers);
    expect(diagnostics).toEqual([
      {
        kind: "invalid-json",
        source: "user",
      },
    ]);
    expect(JSON.stringify(diagnostics)).not.toContain("<private-value>");
  });
});

describe("Claude MCP secret externalization", () => {
  const inProcess = {
    type: "sdk" as const,
    name: "in-process",
    instance: {} as never,
  };

  test("moves env, header, argument and URL values into referenced env vars", () => {
    const servers = {
      remote: {
        type: "http" as const,
        url: "https://mcp.example.invalid/mcp?token=<url-token>",
        headers: {
          Authorization: "Bearer <header-token>",
          "X-Own": "Bearer ${OWN_TOKEN}",
        },
        timeout: 5_000,
      },
      events: { type: "sse" as const, url: "https://sse.example.invalid/events" },
      local: {
        type: "stdio" as const,
        command: "node",
        args: ["server.js", "--api-key=<arg-token>", "", "--from=${HOME}"],
        env: { API_TOKEN: "<env-token>", EMPTY: "", OWN: "${OWN_TOKEN}" },
      },
      bare: { command: "bare-server" },
      inProcess,
    };

    const { mcpServers, env } = externalizeClaudeMcpSecrets(servers);

    expect(mcpServers).toEqual({
      remote: {
        type: "http",
        url: "${STAVE_MCP_SECRET_0}",
        headers: {
          Authorization: "${STAVE_MCP_SECRET_1}",
          "X-Own": "Bearer ${OWN_TOKEN}",
        },
        timeout: 5_000,
      },
      events: { type: "sse", url: "${STAVE_MCP_SECRET_2}" },
      local: {
        type: "stdio",
        command: "node",
        args: ["${STAVE_MCP_SECRET_3}", "${STAVE_MCP_SECRET_4}", "", "--from=${HOME}"],
        env: { API_TOKEN: "${STAVE_MCP_SECRET_5}", EMPTY: "", OWN: "${OWN_TOKEN}" },
      },
      bare: { command: "bare-server" },
      inProcess,
    });
    expect(mcpServers?.inProcess).toBe(inProcess);
    expect(env).toEqual({
      STAVE_MCP_SECRET_0: "https://mcp.example.invalid/mcp?token=<url-token>",
      STAVE_MCP_SECRET_1: "Bearer <header-token>",
      STAVE_MCP_SECRET_2: "https://sse.example.invalid/events",
      STAVE_MCP_SECRET_3: "server.js",
      STAVE_MCP_SECRET_4: "--api-key=<arg-token>",
      STAVE_MCP_SECRET_5: "<env-token>",
    });
    // The caller's resolved map is not mutated.
    expect(servers.remote.headers.Authorization).toBe("Bearer <header-token>");
  });

  test("leaves an absent server map absent", () => {
    expect(externalizeClaudeMcpSecrets(undefined)).toEqual({ env: {} });
  });

  test("keeps the Stave server token out of the --mcp-config JSON", async () => {
    const cwd = await makeTempDirectory();
    const claudeConfigDir = await makeTempDirectory();
    const resolved = await resolveClaudeMcpServers({
      cwd,
      claudeConfigDir,
      staveServers,
      strict: true,
    });
    expect(JSON.stringify(resolved)).toContain("<stave-token>");

    const { mcpServers, env } = externalizeClaudeMcpSecrets(resolved);

    expect(JSON.stringify({ mcpServers })).not.toContain("<stave-token>");
    expect(Object.values(env)).toContain("Bearer <stave-token>");
  });
});
