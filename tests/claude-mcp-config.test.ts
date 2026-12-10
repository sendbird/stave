import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import {
  CLAUDE_MCP_CONFIG_DIR_PREFIX,
  CLAUDE_MCP_CONFIG_STALE_MS,
  moveClaudeMcpServersToConfigFile,
  sweepStaleClaudeMcpConfigDirs,
  resolveClaudeMcpServers,
  withClaudeMcpConfigFile,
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

describe("Claude MCP config file", () => {
  const inProcess = {
    type: "sdk" as const,
    name: "in-process",
    instance: {} as never,
  };
  const servers = {
    remote: {
      type: "http" as const,
      url: "https://mcp.example.invalid/mcp?token=<url-token>",
      // A literal credential next to a variable reference stays whole.
      headers: { Authorization: "Bearer <header-token> ${OWN_SUFFIX}" },
    },
    local: {
      type: "stdio" as const,
      command: "node",
      args: ["server.js", "--api-key=<arg-token>"],
      env: { API_TOKEN: "<env-token>" },
    },
    inProcess,
  };
  const readConfig = (options: Options) => {
    const file = String(options.extraArgs?.["mcp-config"]);
    return { file, config: JSON.parse(readFileSync(file, "utf8")) as unknown };
  };

  test("moves process servers into a private file and passes only its path", async () => {
    const tempRoot = await makeTempDirectory();
    const input: Options = { mcpServers: servers, extraArgs: { "no-chrome": null }, env: { KEEP: "1" } };

    const { options, dispose } = moveClaudeMcpServersToConfigFile(input, tempRoot);
    const { file, config } = readConfig(options);

    expect(config).toEqual({ mcpServers: { remote: servers.remote, local: servers.local } });
    expect(options.mcpServers).toEqual({ inProcess });
    expect(options.mcpServers?.inProcess).toBe(inProcess);
    expect(options.extraArgs?.["no-chrome"]).toBeNull();
    expect(options.env).toEqual({ KEEP: "1" });
    for (const token of ["<url-token>", "<header-token>", "<arg-token>", "<env-token>"]) {
      expect(JSON.stringify(options)).not.toContain(token);
    }
    expect(path.dirname(file).startsWith(path.join(tempRoot, CLAUDE_MCP_CONFIG_DIR_PREFIX))).toBe(true);
    if (process.platform !== "win32") {
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
    }
    expect(input.mcpServers).toBe(servers);

    dispose();
    expect(existsSync(path.dirname(file))).toBe(false);
  });

  test("leaves options without process servers unchanged", async () => {
    const tempRoot = await makeTempDirectory();
    const input: Options = { mcpServers: { inProcess } };
    expect(moveClaudeMcpServersToConfigFile(input, tempRoot).options).toBe(input);
    expect(moveClaudeMcpServersToConfigFile({}, tempRoot).options).toEqual({});
    expect(readdirSync(tempRoot)).toEqual([]);
  });

  test("the wrapped query removes the file once the CLI reports its first message", async () => {
    const tempRoot = await makeTempDirectory();
    let seenFile = "";
    const query = withClaudeMcpConfigFile(({ options }) => {
      seenFile = String(options?.extraArgs?.["mcp-config"]);
      expect(existsSync(seenFile)).toBe(true);
      return (async function* () {
        yield { type: "system", subtype: "init" };
        yield { type: "result" };
      })();
    }, tempRoot);

    const stream = query({ prompt: "hi", options: { mcpServers: servers } });
    expect(existsSync(seenFile)).toBe(true);
    const messages: unknown[] = [];
    for await (const message of stream) {
      messages.push(message);
      expect(existsSync(seenFile)).toBe(false);
    }
    expect(messages).toHaveLength(2);
    expect(readdirSync(tempRoot)).toEqual([]);
  });

  test("the wrapped query also releases the file through a separate for-await iterator", async () => {
    const tempRoot = await makeTempDirectory();
    // Like the SDK `Query`, `for await` receives an inner iterator.
    const inner = (async function* () {
      yield { type: "system", subtype: "init" };
    })();
    const query = withClaudeMcpConfigFile(() => ({
      next: () => inner.next(),
      return: () => inner.return(undefined),
      throw: (error: unknown) => inner.throw(error),
      [Symbol.asyncIterator]: () => inner,
    }) as unknown as AsyncGenerator<unknown, void>, tempRoot);

    const stream = query({ prompt: "hi", options: { mcpServers: servers } });
    expect(readdirSync(tempRoot)).toHaveLength(1);
    for await (const message of stream) {
      expect(message).toEqual({ type: "system", subtype: "init" });
      expect(readdirSync(tempRoot)).toEqual([]);
    }
  });

  test("the wrapped query works with a stream that only offers an async iterator", async () => {
    const tempRoot = await makeTempDirectory();
    const iteratorOnly = () => ({
      async *[Symbol.asyncIterator]() {
        yield { type: "system", subtype: "init" };
      },
    }) as unknown as AsyncGenerator<unknown, void>;
    // With no process servers the stream passes through untouched.
    const untouched = iteratorOnly();
    expect(withClaudeMcpConfigFile(() => untouched, tempRoot)({ prompt: "hi", options: { mcpServers: { inProcess } } })).toBe(untouched);

    const stream = withClaudeMcpConfigFile(iteratorOnly, tempRoot)({ prompt: "hi", options: { mcpServers: servers } });
    expect(readdirSync(tempRoot)).toHaveLength(1);
    const messages: unknown[] = [];
    for await (const message of stream) messages.push(message);
    expect(messages).toEqual([{ type: "system", subtype: "init" }]);
    expect(readdirSync(tempRoot)).toEqual([]);
  });

  test("the wrapped query removes the file when the query fails to start or is closed early", async () => {
    const tempRoot = await makeTempDirectory();
    const failing = withClaudeMcpConfigFile(() => {
      throw new Error("spawn failed");
    }, tempRoot);
    expect(() => failing({ prompt: "hi", options: { mcpServers: servers } })).toThrow("spawn failed");
    expect(readdirSync(tempRoot)).toEqual([]);

    const query = withClaudeMcpConfigFile(() => (async function* () {
      yield { type: "system" };
    })(), tempRoot);
    const stream = query({ prompt: "hi", options: { mcpServers: servers } });
    expect(readdirSync(tempRoot)).toHaveLength(1);
    await stream.return(undefined);
    expect(readdirSync(tempRoot)).toEqual([]);
  });

  test("sweeps config directories a crashed process left, and only those", async () => {
    const tempRoot = await makeTempDirectory();
    const now = Date.now();
    const old = new Date(now - CLAUDE_MCP_CONFIG_STALE_MS - 1_000);
    const leftover = path.join(tempRoot, `${CLAUDE_MCP_CONFIG_DIR_PREFIX}crashed`);
    const starting = path.join(tempRoot, `${CLAUDE_MCP_CONFIG_DIR_PREFIX}starting`);
    const unrelated = path.join(tempRoot, "other-app-dir");
    for (const dir of [leftover, starting, unrelated]) {
      mkdirSync(dir);
      writeFileSync(path.join(dir, "mcp-config.json"), "{}");
    }
    utimesSync(leftover, old, old);
    utimesSync(unrelated, old, old);

    expect(sweepStaleClaudeMcpConfigDirs(tempRoot, now)).toBe(1);
    expect(readdirSync(tempRoot).sort()).toEqual(["other-app-dir", `${CLAUDE_MCP_CONFIG_DIR_PREFIX}starting`]);

    // A live directory of this process is never swept, however old.
    const { options, dispose } = moveClaudeMcpServersToConfigFile({ mcpServers: servers }, tempRoot);
    const live = path.dirname(String(options.extraArgs?.["mcp-config"]));
    utimesSync(live, old, old);
    expect(sweepStaleClaudeMcpConfigDirs(tempRoot, now)).toBe(0);
    expect(existsSync(live)).toBe(true);
    dispose();
  });

  test("keeps the Stave server token off the command line and out of the environment", async () => {
    const cwd = await makeTempDirectory();
    const claudeConfigDir = await makeTempDirectory();
    const tempRoot = await makeTempDirectory();
    const resolved = await resolveClaudeMcpServers({
      cwd,
      claudeConfigDir,
      staveServers,
      strict: true,
    });
    expect(JSON.stringify(resolved)).toContain("<stave-token>");

    const { options, dispose } = moveClaudeMcpServersToConfigFile({ mcpServers: resolved }, tempRoot);

    expect(JSON.stringify(options)).not.toContain("<stave-token>");
    expect(JSON.stringify(readConfig(options).config)).toContain("<stave-token>");
    dispose();
  });
});
