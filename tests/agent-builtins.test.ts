import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { i18n } from "@/i18n/runtime";
import { agentInitials } from "@/lib/agents/agent-appearance";
import { getAgentIcon } from "@/lib/agents/agent-icons";
import { getAgentDisplayName } from "@/lib/agents/display";
import { importAgentFile } from "@/lib/agents/import";
import { blankCustomAgent, duplicateAgent, listAgents, upsertCustomAgent } from "@/lib/agents/library";
import { selectableMainAgents } from "@/lib/agents/selector-choice";
import { getSdkModelOptions } from "@/lib/providers/model-catalog";
import { isUsableAs } from "@/lib/agents/schema";
import { BUILTIN_AGENTS, DEEPER_BRIEF_RULE, currentAgentId, getBuiltinAgent } from "@/lib/agents/starters";

const ORDER = ["implementer", "lead", "supervisor", "debugger", "ui-polisher", "reviewer", "researcher", "shipper"];

describe("built-in agents", () => {
  test("the selector lists them by expected use", () => {
    expect(selectableMainAgents([]).map((agent) => agent.id)).toEqual(ORDER);
  });

  test("every general agent carries the shared style and routes through Auto", () => {
    for (const id of ORDER) {
      const agent = getBuiltinAgent(id)!;
      expect(agent.model.mode).toBe("auto");
      expect(agent.model.mode === "auto" && agent.model.taskClass).toBeTruthy();
      expect(agent.instructions).toContain("Separate facts from inference");
      expect(agent.instructions).toContain("finish the whole scope");
    }
  });

  test("reviewers and researchers cannot edit; the others can", () => {
    for (const id of ["reviewer", "researcher"]) expect(getBuiltinAgent(id)!.permission).toBe("read-only");
    for (const id of ["implementer", "lead", "supervisor", "debugger", "ui-polisher", "shipper"]) {
      expect(getBuiltinAgent(id)!.permission).not.toBe("read-only");
    }
  });

  test("a built-in agent is Read only or Auto: a main agent's turn applies no other level", () => {
    // Every turn of a main agent runs without routine prompts unless it is
    // read only (`turn-policy.ts`), so a Guided or Manual label would describe
    // nothing it does. Lead was shown as Guided for that reason.
    for (const agent of BUILTIN_AGENTS) expect(["read-only", "auto"]).toContain(agent.permission);
    expect(getBuiltinAgent("lead")!.permission).toBe("auto");
  });

  test("Lead and Supervisor may call every general agent that works as a delegated task, and every call target exists", () => {
    const delegates = ORDER.filter((id) => isUsableAs(getBuiltinAgent(id)!, "delegate")).sort();
    expect(delegates).not.toContain("lead");
    expect(delegates).not.toContain("supervisor");
    for (const id of ["lead", "supervisor"]) expect([...(getBuiltinAgent(id)!.canCall ?? [])].sort()).toEqual(delegates);
    for (const agent of BUILTIN_AGENTS) {
      for (const id of agent.canCall ?? []) expect(getBuiltinAgent(id)).toBeDefined();
    }
  });

  test("planner still resolves, to Lead, and stays reserved", () => {
    expect(currentAgentId("planner")).toBe("lead");
    expect(getBuiltinAgent("planner")?.id).toBe("lead");
    expect(listAgents({ custom: [] }).some((agent) => agent.id === "planner")).toBe(false);
    const clash = { ...blankCustomAgent({ name: "Other", takenIds: [] }), id: "planner" };
    expect(() => upsertCustomAgent([], clash)).toThrow();
    expect(blankCustomAgent({ name: "Planner", takenIds: [] }).id).not.toBe("planner");
  });

  test("only Shipper defines a workflow, for publication actions", () => {
    expect(ORDER.filter((id) => getBuiltinAgent(id)!.workflow)).toEqual(["shipper"]);
    expect(getBuiltinAgent("shipper")!.workflow!.map((stage) => stage.title)).toEqual([
      "Validate",
      "Open draft PR",
      "Watch checks",
    ]);
  });

  test("Shipper stops at a draft and works on the change in its own workspace", () => {
    const shipper = getBuiltinAgent("shipper")!;
    // Assigning Shipper authorizes every stage it lists, so none of them may
    // mark the pull request ready or merge it without a separate request.
    const actions = shipper.workflow!.flatMap((stage) => stage.kind === "action" ? [stage.action.type] : []);
    expect(actions).toEqual(["open-draft-pr", "watch-checks"]);
    expect(shipper.workspace).toBe("same-workspace");
    expect(shipper.description).not.toMatch(/auto-merge/i);
    expect(shipper.instructions).toContain("Leave the pull request a draft.");
  });
});

describe("Supervisor", () => {
  const supervisor = () => getBuiltinAgent("supervisor")!;

  test("Lead and Supervisor brief helpers deeper, not bigger, with an outside check", () => {
    for (const id of ["lead", "supervisor"]) {
      expect(getBuiltinAgent(id)!.instructions).toContain(DEEPER_BRIEF_RULE);
    }
    expect(DEEPER_BRIEF_RULE).toContain("first-hand material");
    expect(DEEPER_BRIEF_RULE).toContain("settle by experiment");
    expect(DEEPER_BRIEF_RULE).toContain("product or preference choices");
    // Only the leads brief helpers; workers keep their own instructions.
    expect(getBuiltinAgent("implementer")!.instructions).not.toContain(DEEPER_BRIEF_RULE);
    expect(supervisor().instructions).toContain("Make each criterion checkable with a test, command output, rendered result or real run.");
    expect(supervisor().instructions).toContain("State the precise goal, what is out of scope and the acceptance criteria.");
  });

  test("is a main agent that routes through Auto with no fixed or preferred provider", () => {
    // A fixed model would lock every helper to the run's provider and model
    // (`helperKeepsParentProvider`), which is the opposite of its job.
    expect(supervisor().model).toEqual({ mode: "auto", taskClass: "plan" });
    expect(supervisor().usableAs).toEqual(["primary"]);
    expect(supervisor().permission).toBe("auto");
    expect(supervisor().workflow).toBeUndefined();
  });

  test("keeps its saved maxTurns and ends with Stave's review only on behavior changes", () => {
    expect(supervisor().tools.maxTurns).toBe(60);
    expect(getBuiltinAgent("lead")!.tools.maxTurns).toBeUndefined();
    // The skip flags apply: no review of unchanged work, no fix stage after a passed review.
    expect(supervisor().reviewBeforeDone).toBe("behavior-changes");
  });

  test("works like Lead: does small work itself and verifies in proportion to risk", () => {
    const instructions = supervisor().instructions;
    expect(instructions).toContain("not until your turn ends");
    expect(instructions).toContain("Do small or tightly coupled work yourself");
    expect(instructions).toContain("Respect helper limits.");
    expect(instructions).not.toContain("spent turn budget");
    expect(instructions).toContain("check it against the real diff and the real check output");
    expect(instructions).toContain("narrowest checks that cover what changed");
    expect(instructions).toContain("Run the full suite once, on the final revision");
    expect(instructions).toContain("Rerun checks a helper ran");
    expect(instructions).toContain("skip only checks you already ran on this revision in this reporting turn in a way Stave recorded");
    expect(instructions).toContain("brief correctness check");
    expect(instructions).toContain("provider that did not write the diff");
    // The full suite is named once, not at every step.
    expect(instructions.match(/full suite/g)).toHaveLength(1);
  });

  test("commits on its own branch, drafts a pull request only through Shipper, and never lands work itself", () => {
    const instructions = supervisor().instructions;
    expect(instructions).toContain("Commit verified work on your own working branch");
    expect(instructions).toContain("draft pull request through Shipper");
    expect(instructions).toContain("Never push to the default branch, force-push, merge, release");
    expect(instructions).toContain("decisions that change scope, correctness or authority");
    expect(instructions).toContain("Report the outcome first");
    expect(supervisor().canCall).toContain("shipper");
  });

  test("reads provider usage and names only models the catalog has", () => {
    const instructions = supervisor().instructions;
    expect(instructions).toContain("providerUsage");
    const named = [...instructions.matchAll(/`((?:gpt|claude)-[a-z0-9.-]+)`/g)].map((match) => match[1]!);
    expect(named.length).toBeGreaterThan(0);
    const catalog = new Set([...getSdkModelOptions({ providerId: "claude-code" }), ...getSdkModelOptions({ providerId: "codex" })]);
    for (const model of named) expect({ model, known: catalog.has(model) }).toEqual({ model, known: true });
  });

  test("fits the instruction limit with room for edits", () => {
    expect(supervisor().instructions.length).toBeLessThan(7_000);
  });
});

describe("built-in avatars", () => {
  test("every built-in, general agent and subagent preset alike, has a catalog icon and a colour", () => {
    expect(BUILTIN_AGENTS).toHaveLength(14);
    for (const agent of BUILTIN_AGENTS) {
      expect(getAgentIcon(agent.appearance?.icon)).not.toBeNull();
      expect(agent.appearance?.color).toBeDefined();
    }
    const icons = BUILTIN_AGENTS.map((agent) => agent.appearance?.icon);
    expect(new Set(icons).size).toBe(icons.length);
  });

  test("the eight general agents never share a colour", () => {
    const colors = ORDER.map((id) => getBuiltinAgent(id)!.appearance?.color);
    expect(new Set(colors).size).toBe(ORDER.length);
  });

  test("agents whose initials start alike, in English or Korean, differ in both icon and colour", async () => {
    const pairs = new Set<string>();
    const original = i18n.language;
    try {
      for (const language of ["en", "ko"]) {
        await i18n.changeLanguage(language);
        const byLead = new Map<string, string[]>();
        for (const agent of BUILTIN_AGENTS) {
          const lead = agentInitials(getAgentDisplayName(agent))[0]!;
          byLead.set(lead, [...(byLead.get(lead) ?? []), agent.id]);
        }
        for (const ids of byLead.values()) {
          for (const [index, left] of ids.entries()) {
            for (const right of ids.slice(index + 1)) pairs.add([left, right].sort().join("|"));
          }
        }
      }
    } finally {
      await i18n.changeLanguage(original);
    }
    // The clashes the defaults were chosen against, so a renamed agent that
    // stops clashing (or starts) shows up here.
    for (const pair of ["researcher|reviewer", "researcher|scout", "debugger|deep-packet", "lead|reviewer", "scout|shipper", "second-pair|sweep", "supervisor|sweep", "shipper|supervisor", "scout|supervisor", "second-pair|supervisor"]) {
      expect(pairs).toContain(pair);
    }
    for (const pair of pairs) {
      const [left, right] = pair.split("|").map((id) => getBuiltinAgent(id)!.appearance!);
      expect({ pair, icon: left!.icon === right!.icon, color: left!.color === right!.color }).toEqual({ pair, icon: false, color: false });
    }
  });

  test("a copy of a built-in keeps its icon and colour", () => {
    const reviewer = getBuiltinAgent("reviewer")!;
    expect(duplicateAgent(reviewer, []).appearance).toEqual(reviewer.appearance);
  });
});

describe("this repository's own agent file", () => {
  test("the releaser agent file imports cleanly and binds the release skill", () => {
    const result = importAgentFile({
      path: ".claude/agents/releaser.md",
      content: readFileSync(".claude/agents/releaser.md", "utf8"),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.agent.id).toBe("releaser");
    expect(result.agent.skills).toEqual(["stave-release"]);
    expect(result.notes).toEqual([]);
  });
});
