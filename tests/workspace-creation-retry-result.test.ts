import { describe, expect, test } from "bun:test";
import { resolveCreationRetryResult } from "../src/components/layout/workspace-creation-background";

describe("the result a creation retry reports", () => {
  test("a finished preparation whose first run was blocked reports the warning, not success", () => {
    expect(resolveCreationRetryResult({
      outcome: { workspaceId: "ws-1", taskId: "task-1", noticeLevel: "warning", message: "Account limit reached" },
      stillPreparing: false,
    })).toEqual({ ok: true, workspaceId: "ws-1", taskId: "task-1", noticeLevel: "warning", message: "Account limit reached" });
  });

  test("a finished preparation whose first run started reports success", () => {
    expect(resolveCreationRetryResult({
      outcome: { workspaceId: "ws-1", taskId: "task-1" },
      stillPreparing: false,
    })).toEqual({ ok: true, workspaceId: "ws-1", taskId: "task-1" });
  });

  test("a preparation that failed again is not a success", () => {
    expect(resolveCreationRetryResult({ outcome: undefined, stillPreparing: true })).toEqual({ ok: false });
  });
});
