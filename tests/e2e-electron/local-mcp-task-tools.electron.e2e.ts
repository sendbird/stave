import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { launchStave } from "./harness/stave-app";
import { callStaveMcpTool, waitForStaveMcpEndpoint, type StaveMcpEndpoint } from "./harness/stave-mcp";

/**
 * A Local MCP client finds and stops the task it started, over the real HTTP
 * server: `stave_run_task` starts a turn the stand-in CLI holds,
 * `stave_list_tasks` reports it as externally driven and running, and
 * `stave_stop_task` stops that turn and then refuses a second stop because
 * nothing is running.
 */
const FAKE_CLI = path.join(import.meta.dirname, "harness", "fake-claude-cli.cjs");

type TaskRow = { taskId: string; control: string; activeTurnId: string | null; pendingApprovalCount: number | null };

async function call(endpoint: StaveMcpEndpoint, name: string, args: Record<string, unknown>) {
  const result = await callStaveMcpTool(endpoint, name, args);
  return { ...result, data: (result.structuredContent ?? {}) as Record<string, unknown> };
}

test("a Local MCP client lists the task it started and stops its running turn", async () => {
  test.setTimeout(180_000);
  const directory = await mkdtemp(path.join(tmpdir(), "stave-mcp-task-tools-"));
  const repositoryPath = path.join(directory, "repository");
  const fakeDir = path.join(directory, "fake-claude");
  const profileDir = path.join(directory, "profile");
  await mkdir(repositoryPath);
  await mkdir(fakeDir);
  await mkdir(profileDir);
  execFileSync("git", ["init", "-b", "main"], { cwd: repositoryPath });
  await writeFile(path.join(repositoryPath, "README.md"), "Task tools validation.\n");
  execFileSync("git", ["add", "."], { cwd: repositoryPath });
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-m", "test: initialize"], { cwd: repositoryPath });
  const wrapper = path.join(fakeDir, "claude");
  await writeFile(wrapper, `#!/bin/sh\nFAKE_CLAUDE_DIR='${fakeDir}' exec '${process.execPath}' '${FAKE_CLI}' "$@"\n`);
  await chmod(wrapper, 0o755);

  const stave = await launchStave({ userDataDir: profileDir, env: { STAVE_CLAUDE_CLI_PATH: wrapper } });
  try {
    const endpoint = await waitForStaveMcpEndpoint(stave.userDataDir);
    const registered = await call(endpoint, "stave_register_repository", { repositoryPath });
    expect(registered.isError, registered.text).toBe(false);
    const repository = registered.data.repository as { defaultWorkspaceId: string };
    const workspaceId = repository.defaultWorkspaceId;

    const empty = await call(endpoint, "stave_list_tasks", { workspaceId });
    expect(empty.isError, empty.text).toBe(false);
    expect(empty.data).toMatchObject({ workspaceId, total: 0, shown: 0, tasks: [] });

    const started = await call(endpoint, "stave_run_task", { workspaceId, prompt: "[hold] Export the report", title: "Export" });
    expect(started.isError, started.text).toBe(false);
    const taskId = (started.data.run as { taskId: string }).taskId;

    let running: TaskRow | undefined;
    await expect.poll(async () => {
      const listed = await call(endpoint, "stave_list_tasks", { workspaceId });
      running = (listed.data.tasks as TaskRow[] | undefined)?.find((row) => row.taskId === taskId);
      return running?.activeTurnId ?? null;
    }, { timeout: 60_000 }).not.toBeNull();
    expect(running).toMatchObject({ control: "external", pendingApprovalCount: 0 });

    const stopped = await call(endpoint, "stave_stop_task", { workspaceId, taskId });
    expect(stopped.isError, stopped.text).toBe(false);
    expect(stopped.data).toMatchObject({ workspaceId, taskId, stopped: true, turnId: running!.activeTurnId });

    const after = await call(endpoint, "stave_list_tasks", { workspaceId });
    expect((after.data.tasks as TaskRow[]).find((row) => row.taskId === taskId)).toMatchObject({ activeTurnId: null });

    const again = await call(endpoint, "stave_stop_task", { workspaceId, taskId });
    expect(again.data).toMatchObject({ stopped: false, reason: "notRunning" });

    const missing = await call(endpoint, "stave_stop_task", { workspaceId, taskId: "no-such-task" });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("Task not found");
  } finally {
    await stave.close();
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
});
