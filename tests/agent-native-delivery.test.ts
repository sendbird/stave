import { expect, test } from "bun:test";
import { buildNativeSubagentBriefing, compileNativeSubagents } from "@/lib/agents/native-subagents";
import { getBuiltinAgent } from "@/lib/agents/starters";

test("explicit calls keep their priority and complete instructions including shared standards", () => {
  const worker = getBuiltinAgent("researcher")!;
  const library = Array.from({ length: 10 }, (_, i) => ({ ...worker, id: "worker-" + i }));
  const canCall = library.map((agent) => agent.id).reverse();
  const lead = { ...getBuiltinAgent("supervisor")!, canCall };
  const definitions = compileNativeSubagents({ lead, library, providerId: "codex", standards: "required ".repeat(300) + "END" });
  expect(definitions.map((agent) => agent.name)).toEqual(canCall.slice(0, 8));
  const briefing = buildNativeSubagentBriefing(definitions);
  for (const definition of definitions) {
    expect(definition.instructions).toContain("END");
    expect(briefing).toContain(definition.instructions);
  }
});
