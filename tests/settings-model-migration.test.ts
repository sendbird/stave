import { describe, expect, test } from "bun:test";
import {
  DEFAULT_MODEL_SHORTCUT_KEYS,
  normalizeModelShortcutKeys,
} from "@/lib/providers/model-shortcuts";
import {
  migrateSettingsModelDefaults,
  SETTINGS_MODEL_MIGRATION_VERSION,
} from "@/lib/providers/settings-model-migration";
import type { TaskPreset } from "@/lib/task-presets";

const PREVIOUS_SHORTCUT_KEYS = [
  "claude-code:claude-opus-5",
  "codex:gpt-5.6-terra",
  "codex:gpt-5.6-sol",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
];

const PREVIOUS_CODEX_PRESET: TaskPreset = {
  id: "default-gpt-5-6-task",
  label: "GPT-5.6",
  kind: "task",
  provider: "codex",
  model: "gpt-5.6-terra",
};

function preMigrationSnapshot(overrides?: {
  modelClaude?: string;
  modelCodex?: string;
  claudeEffort?: string;
  codexReasoningEffort?: string;
  modelShortcutKeys?: string[];
  taskPresets?: TaskPreset[];
}) {
  return {
    fromVersion: undefined,
    modelClaude: overrides?.modelClaude ?? "claude-sonnet-5",
    modelCodex: overrides?.modelCodex ?? "gpt-5.6-terra",
    // The old per-model defaults for the old default models.
    claudeEffort: overrides?.claudeEffort ?? "high",
    codexReasoningEffort: overrides?.codexReasoningEffort ?? "xhigh",
    modelShortcutKeys: overrides?.modelShortcutKeys ?? [
      ...PREVIOUS_SHORTCUT_KEYS,
    ],
    taskPresets: overrides?.taskPresets ?? [{ ...PREVIOUS_CODEX_PRESET }],
  };
}

describe("settings model default migration", () => {
  test("moves an existing user off the previous per-provider defaults", () => {
    const result = migrateSettingsModelDefaults(preMigrationSnapshot());

    expect(result.changed).toBe(true);
    expect(result.modelClaude).toBe("claude-opus-5-5");
    expect(result.modelCodex).toBe("gpt-6.2-sol");
    expect(result.version).toBe(SETTINGS_MODEL_MIGRATION_VERSION);
  });

  test("replaces an untouched Alt+1..0 seed with the new one", () => {
    const result = migrateSettingsModelDefaults(preMigrationSnapshot());

    expect(result.modelShortcutKeys).toEqual([...DEFAULT_MODEL_SHORTCUT_KEYS]);
    expect(result.modelShortcutKeys.slice(0, 4)).toEqual([
      "claude-code:claude-opus-5-5",
      "codex:gpt-6.2-sol",
      "claude-code:claude-fable-5-2",
      "codex:gpt-6.3-astra",
    ]);
  });

  test("retargets the untouched seeded Codex preset", () => {
    const result = migrateSettingsModelDefaults(preMigrationSnapshot());

    expect(result.taskPresets[0]).toMatchObject({
      id: "default-gpt-5-6-task",
      model: "gpt-6.2-sol",
    });
  });

  test("carries an untuned effort onto the new ladder", () => {
    // Sonnet@high and Terra@xhigh were both the old per-model defaults, so
    // they follow their model to Opus 5.5 at medium and GPT-6.1 Sol at high.
    const result = migrateSettingsModelDefaults(preMigrationSnapshot());

    expect(result.claudeEffort).toBe("medium");
    expect(result.codexReasoningEffort).toBe("high");
  });

  test("re-pitches an untuned effort even when the model does not move", () => {
    // A user parked on Luna at its old default (xhigh) lands on Stave's
    // current Luna default.
    const result = migrateSettingsModelDefaults(
      preMigrationSnapshot({
        modelCodex: "gpt-5.6-luna",
        codexReasoningEffort: "xhigh",
      }),
    );

    expect(result.modelCodex).toBe("gpt-5.6-luna");
    expect(result.codexReasoningEffort).toBe("xhigh");
  });

  test("keeps an effort the user actually tuned", () => {
    const result = migrateSettingsModelDefaults(
      preMigrationSnapshot({
        claudeEffort: "low",
        codexReasoningEffort: "ultra",
      }),
    );

    expect(result.claudeEffort).toBe("low");
    expect(result.codexReasoningEffort).toBe("ultra");
  });

  test("leaves a deliberately chosen model alone", () => {
    const result = migrateSettingsModelDefaults(
      preMigrationSnapshot({
        modelClaude: "claude-haiku-4-5",
        modelCodex: "gpt-5.6-luna",
      }),
    );

    expect(result.modelClaude).toBe("claude-haiku-4-5");
    expect(result.modelCodex).toBe("gpt-5.6-luna");
  });

  test("leaves customized shortcut slots and presets alone", () => {
    const customShortcuts = [...PREVIOUS_SHORTCUT_KEYS];
    customShortcuts[1] = "codex:gpt-5.6-luna";
    const customPreset: TaskPreset = {
      ...PREVIOUS_CODEX_PRESET,
      label: "My Codex",
    };

    const result = migrateSettingsModelDefaults(
      preMigrationSnapshot({
        modelShortcutKeys: customShortcuts,
        taskPresets: [customPreset],
      }),
    );

    // v1 leaves them alone; v7 later moves every GPT-5.6 Terra pin onto 6.1.
    expect(result.modelShortcutKeys).toEqual(
      customShortcuts.map((key) => key === "codex:gpt-5.6-terra" ? "codex:gpt-6.1-terra" : key),
    );
    expect(result.taskPresets[0]).toEqual({ ...customPreset, model: "gpt-6.1-terra" });
  });

  test("does not re-fire once the snapshot records the current version", () => {
    // The whole point of the version marker: a user who deliberately picks the
    // old default after migrating must keep it across restarts.
    const result = migrateSettingsModelDefaults({
      ...preMigrationSnapshot(),
      fromVersion: SETTINGS_MODEL_MIGRATION_VERSION,
    });

    expect(result.changed).toBe(false);
    expect(result.modelClaude).toBe("claude-sonnet-5");
    expect(result.modelCodex).toBe("gpt-5.6-terra");
    expect(result.claudeEffort).toBe("high");
    expect(result.codexReasoningEffort).toBe("xhigh");
    expect(result.modelShortcutKeys).toEqual(PREVIOUS_SHORTCUT_KEYS);
    expect(result.taskPresets[0]).toEqual(PREVIOUS_CODEX_PRESET);
  });

  test("treats a fresh install as already migrated", () => {
    const result = migrateSettingsModelDefaults({
      fromVersion: SETTINGS_MODEL_MIGRATION_VERSION,
      modelClaude: "claude-opus-5",
      modelCodex: "gpt-5.6-sol",
      claudeEffort: "high",
      codexReasoningEffort: "high",
      modelShortcutKeys: [...DEFAULT_MODEL_SHORTCUT_KEYS],
      taskPresets: [],
    });

    expect(result.changed).toBe(false);
  });

  // Regression: "Astra effort keeps resetting to low".
  //
  // `previousDefaultCodexEffort` used to guess "medium" for every model that
  // was not `gpt-5.*`, so a user already on `gpt-6-astra` at "medium" looked
  // like they were sitting on a stale default. The migration then replaced it
  // with `resolveDefaultCodexEffortForModel`, which reads the dynamic registry
  // primed from the App Server `model/list` — landing on "low" whenever the
  // installed Codex binary recommended it. Astra was never in the pre-Astra
  // picker, so it has no previous default to migrate away from.
  test("leaves a deliberately chosen Astra effort alone", () => {
    for (const effort of ["low", "medium", "high", "xhigh", "max", "ultra"]) {
      const result = migrateSettingsModelDefaults(
        preMigrationSnapshot({
          modelCodex: "gpt-6-astra",
          codexReasoningEffort: effort,
        }),
      );

      expect(result.modelCodex).toBe("gpt-6.3-astra");
      expect(result.codexReasoningEffort).toBe(effort);
    }
  });

  test("still retargets the effort of a model that was in the old picker", () => {
    // Terra at the old "xhigh" default follows its model to Sol 6.1 at high.
    const result = migrateSettingsModelDefaults(
      preMigrationSnapshot({
        modelCodex: "gpt-5.6-terra",
        codexReasoningEffort: "xhigh",
      }),
    );

    expect(result.modelCodex).toBe("gpt-6.2-sol");
    expect(result.codexReasoningEffort).toBe("high");
  });

  test("keeps a tuned effort on a model that was in the old picker", () => {
    const result = migrateSettingsModelDefaults(
      preMigrationSnapshot({
        modelCodex: "gpt-5.6-luna",
        codexReasoningEffort: "max",
      }),
    );

    expect(result.codexReasoningEffort).toBe("max");
  });
});


describe("September model migration", () => {
  test("updates v1 defaults once and preserves explicit effort and custom presets", () => {
    const input = {
      ...preMigrationSnapshot(), fromVersion: 1,
      modelClaude: "claude-opus-5", modelCodex: "gpt-5.6-sol",
      claudeEffort: "xhigh", codexReasoningEffort: "max",
      modelShortcutKeys: ["claude-code:claude-opus-5", "codex:gpt-5.6-sol",
        "claude-code:claude-fable-5-1", "codex:gpt-6-astra", "", "", "", "", "", ""],
      taskPresets: [
        { ...PREVIOUS_CODEX_PRESET, model: "gpt-5.6-sol" },
        { ...PREVIOUS_CODEX_PRESET, id: "custom", model: "gpt-5.6-sol" },
      ],
    };
    const result = migrateSettingsModelDefaults(input);
    expect(result.modelClaude).toBe("claude-opus-5-5");
    expect(result.modelCodex).toBe("gpt-6.2-sol");
    expect(result.claudeEffort).toBe("xhigh");
    expect(result.codexReasoningEffort).toBe("max");
    expect(result.modelShortcutKeys).toEqual([...DEFAULT_MODEL_SHORTCUT_KEYS]);
    expect(result.taskPresets[0]).toMatchObject({ model: "gpt-6.2-sol", label: "GPT-6.2 Sol" });
    expect(result.taskPresets[1]).toEqual(input.taskPresets[1]);
    const again = migrateSettingsModelDefaults({ ...result, fromVersion: result.version,
      modelCodex: "gpt-5.6-sol", modelClaude: "claude-opus-5" });
    expect(again.changed).toBe(false);
    expect(again.modelCodex).toBe("gpt-5.6-sol");
    expect(again.modelClaude).toBe("claude-opus-5");
  });
});

describe("Sonnet 5.5 migration", () => {
  test("moves a selected Sonnet 5 to Sonnet 5.5 and keeps high effort", () => {
    const result = migrateSettingsModelDefaults({
      ...preMigrationSnapshot({
        modelClaude: "claude-sonnet-5",
        claudeEffort: "high",
        modelShortcutKeys: [
          "claude-code:claude-sonnet-5",
          "claude-code:claude-sonnet-5[1m]",
          "codex:gpt-6-sol",
          "",
          "",
          "",
          "",
          "",
          "",
          "",
        ],
        taskPresets: [
          {
            id: "sonnet-task",
            label: "Sonnet",
            kind: "task",
            provider: "claude-code",
            model: "claude-sonnet-5",
          },
        ],
      }),
      fromVersion: 2,
    });

    expect(result.changed).toBe(true);
    expect(result.version).toBe(SETTINGS_MODEL_MIGRATION_VERSION);
    expect(result.modelClaude).toBe("claude-sonnet-5-5");
    expect(result.claudeEffort).toBe("high");
    expect(result.modelShortcutKeys.slice(0, 2)).toEqual([
      "claude-code:claude-sonnet-5-5",
      "claude-code:claude-sonnet-5-5[1m]",
    ]);
    expect(result.taskPresets[0]).toMatchObject({ model: "claude-sonnet-5-5" });
  });

  test("keeps a tuned Sonnet effort and leaves Opus at high alone", () => {
    const tuned = migrateSettingsModelDefaults({
      ...preMigrationSnapshot({
        modelClaude: "claude-sonnet-5[1m]",
        claudeEffort: "max",
      }),
      fromVersion: 2,
    });
    expect(tuned.modelClaude).toBe("claude-sonnet-5-5[1m]");
    expect(tuned.claudeEffort).toBe("max");

    const opus = migrateSettingsModelDefaults({
      ...preMigrationSnapshot({
        modelClaude: "claude-opus-5-5",
        claudeEffort: "high",
        modelCodex: "gpt-6.2-sol",
        codexReasoningEffort: "high",
        modelShortcutKeys: [...DEFAULT_MODEL_SHORTCUT_KEYS],
        taskPresets: [],
      }),
      fromVersion: 2,
    });
    expect(opus.modelClaude).toBe("claude-opus-5-5");
    expect(opus.claudeEffort).toBe("high");
    expect(opus.changed).toBe(false);
  });
});

describe("GPT-6 Sol effort migration", () => {
  function settled(overrides: {
    modelCodex: string;
    codexReasoningEffort: string;
  }) {
    return migrateSettingsModelDefaults({
      fromVersion: 3,
      modelClaude: "claude-opus-5-5",
      modelCodex: overrides.modelCodex,
      claudeEffort: "medium",
      codexReasoningEffort: overrides.codexReasoningEffort,
      modelShortcutKeys: [...DEFAULT_MODEL_SHORTCUT_KEYS],
      taskPresets: [],
    });
  }

  test("moves Sol off the old medium default and leaves a tuned effort", () => {
    const raised = settled({
      modelCodex: "gpt-6-sol",
      codexReasoningEffort: "medium",
    });
    expect(raised.changed).toBe(true);
    expect(raised.version).toBe(SETTINGS_MODEL_MIGRATION_VERSION);
    expect(raised.modelCodex).toBe("gpt-6.2-sol");
    expect(raised.codexReasoningEffort).toBe("high");

    const tuned = settled({
      modelCodex: "gpt-6-sol",
      codexReasoningEffort: "low",
    });
    expect(tuned.modelCodex).toBe("gpt-6.2-sol");
    expect(tuned.codexReasoningEffort).toBe("low");
    expect(tuned.changed).toBe(true);

    const astra = settled({
      modelCodex: "gpt-6-astra",
      codexReasoningEffort: "medium",
    });
    expect(astra.modelCodex).toBe("gpt-6.3-astra");
    expect(astra.codexReasoningEffort).toBe("medium");
    // Only the v8 and v9 model moves; the medium effort is left alone.
    expect(astra.changed).toBe(true);
  });
});

describe("Luna and Terra effort migration", () => {
  function settled(overrides: {
    modelCodex: string;
    codexReasoningEffort: string;
  }) {
    return migrateSettingsModelDefaults({
      fromVersion: 4,
      modelClaude: "claude-opus-5-5",
      modelCodex: overrides.modelCodex,
      claudeEffort: "medium",
      codexReasoningEffort: overrides.codexReasoningEffort,
      modelShortcutKeys: [...DEFAULT_MODEL_SHORTCUT_KEYS],
      taskPresets: [],
    });
  }

  test("moves Luna off medium and Terra off high, and leaves a tuned effort", () => {
    const luna = settled({
      modelCodex: "gpt-6-luna",
      codexReasoningEffort: "medium",
    });
    expect(luna.changed).toBe(true);
    expect(luna.codexReasoningEffort).toBe("xhigh");

    const previousLuna = settled({
      modelCodex: "gpt-5.6-luna",
      codexReasoningEffort: "medium",
    });
    expect(previousLuna.codexReasoningEffort).toBe("xhigh");

    const terra = settled({
      modelCodex: "gpt-5.6-terra",
      codexReasoningEffort: "high",
    });
    expect(terra.changed).toBe(true);
    expect(terra.codexReasoningEffort).toBe("xhigh");
    // v7 then moves the Terra selection onto GPT-6.1 Terra.
    expect(terra.modelCodex).toBe("gpt-6.1-terra");

    const tunedLuna = settled({
      modelCodex: "gpt-6-luna",
      codexReasoningEffort: "low",
    });
    expect(tunedLuna.codexReasoningEffort).toBe("low");
    expect(tunedLuna.changed).toBe(false);

    const tunedTerra = settled({
      modelCodex: "gpt-5.6-terra",
      codexReasoningEffort: "max",
    });
    expect(tunedTerra.codexReasoningEffort).toBe("max");
    expect(tunedTerra.modelCodex).toBe("gpt-6.1-terra");
  });
});

describe("GPT-6.1 Sol migration", () => {
  test("moves a selected GPT-6 Sol to GPT-6.1 Sol once", () => {
    const moved = migrateSettingsModelDefaults({
      fromVersion: 5,
      modelClaude: "claude-opus-5-5",
      modelCodex: "gpt-6-sol",
      claudeEffort: "medium",
      codexReasoningEffort: "high",
      modelShortcutKeys: [
        "claude-code:claude-opus-5-5",
        "codex:gpt-6-sol",
        "claude-code:claude-fable-5-1",
        "codex:gpt-6-astra",
        "",
        "",
        "",
        "",
        "",
        "",
      ],
      taskPresets: [
        {
          id: "default-gpt-5-6-task",
          label: "GPT-6 Sol",
          kind: "task",
          provider: "codex",
          model: "gpt-6-sol",
        },
      ],
    });
    expect(moved.changed).toBe(true);
    expect(moved.version).toBe(SETTINGS_MODEL_MIGRATION_VERSION);
    expect(moved.modelCodex).toBe("gpt-6.2-sol");
    expect(moved.codexReasoningEffort).toBe("high");
    expect(moved.modelShortcutKeys[1]).toBe("codex:gpt-6.2-sol");
    expect(moved.taskPresets[0]).toMatchObject({
      model: "gpt-6.2-sol",
      label: "GPT-6.2 Sol",
    });

    const tuned = migrateSettingsModelDefaults({
      fromVersion: 5,
      modelClaude: "claude-opus-5-5",
      modelCodex: "gpt-6-sol",
      claudeEffort: "medium",
      codexReasoningEffort: "ultra",
      modelShortcutKeys: ["codex:gpt-6-astra"],
      taskPresets: [],
    });
    expect(tuned.modelCodex).toBe("gpt-6.2-sol");
    expect(tuned.codexReasoningEffort).toBe("ultra");

    const again = migrateSettingsModelDefaults({
      ...moved,
      fromVersion: moved.version,
      modelCodex: "gpt-6-sol",
      codexReasoningEffort: "high",
    });
    expect(again.changed).toBe(false);
    expect(again.modelCodex).toBe("gpt-6-sol");
    expect(again.codexReasoningEffort).toBe("high");
  });
});

describe("GPT-6.1 Terra migration", () => {
  const customPreset = {
    id: "custom-terra",
    label: "GPT-5.6 Terra",
    kind: "task" as const,
    provider: "codex" as const,
    model: "gpt-5.6-terra",
    effort: "max" as const,
  };
  const renamedPreset = { ...customPreset, id: "renamed", label: "Fast fixes" };
  const solPreset = { ...customPreset, id: "sol", label: "Sol", model: "gpt-6.1-sol" };

  test("moves GPT-5.6 Terra selections onto GPT-6.1 Terra once and keeps effort", () => {
    const moved = migrateSettingsModelDefaults({
      fromVersion: 6,
      modelClaude: "claude-opus-5-5",
      modelCodex: "gpt-5.6-terra",
      claudeEffort: "medium",
      codexReasoningEffort: "high",
      modelShortcutKeys: [...DEFAULT_MODEL_SHORTCUT_KEYS.slice(0, 4), "codex:gpt-5.6-terra", "", "", "", "", ""],
      taskPresets: [customPreset, renamedPreset, solPreset],
    });
    expect(moved.changed).toBe(true);
    expect(moved.version).toBe(SETTINGS_MODEL_MIGRATION_VERSION);
    expect(moved.modelCodex).toBe("gpt-6.1-terra");
    expect(moved.codexReasoningEffort).toBe("high");
    expect(moved.modelShortcutKeys[4]).toBe("codex:gpt-6.1-terra");
    expect(moved.modelShortcutKeys.slice(0, 4)).toEqual([...DEFAULT_MODEL_SHORTCUT_KEYS.slice(0, 4)]);
    expect(moved.taskPresets[0]).toEqual({ ...customPreset, model: "gpt-6.1-terra", label: "GPT-6.1 Terra" });
    expect(moved.taskPresets[1]).toEqual({ ...renamedPreset, model: "gpt-6.1-terra" });
    // v8 then moves the GPT-6.1 Sol preset to GPT-6.2 Sol; its custom label stays.
    expect(moved.taskPresets[2]).toEqual({ ...solPreset, model: "gpt-6.2-sol" });

    const again = migrateSettingsModelDefaults({
      ...moved,
      fromVersion: moved.version,
      modelCodex: "gpt-5.6-terra",
      modelShortcutKeys: ["codex:gpt-5.6-terra"],
      taskPresets: [customPreset],
    });
    expect(again.changed).toBe(false);
    expect(again.modelCodex).toBe("gpt-5.6-terra");
    expect(again.modelShortcutKeys).toEqual(["codex:gpt-5.6-terra"]);
    expect(again.taskPresets[0]).toEqual(customPreset);
  });

  test("does not re-run the GPT-6.1 Sol step for a v6 snapshot", () => {
    const result = migrateSettingsModelDefaults({
      fromVersion: 6,
      modelClaude: "claude-opus-5-5",
      modelCodex: "gpt-6-sol",
      claudeEffort: "medium",
      codexReasoningEffort: "high",
      modelShortcutKeys: [...DEFAULT_MODEL_SHORTCUT_KEYS],
      taskPresets: [],
    });
    expect(result.changed).toBe(false);
    expect(result.modelCodex).toBe("gpt-6-sol");
  });
});

describe("GPT-6.2 Sol and Astra migration", () => {
  const solPreset: TaskPreset = {
    id: "default-gpt-5-6-task",
    label: "GPT-6.1 Sol",
    kind: "task",
    provider: "codex",
    model: "gpt-6.1-sol",
  };
  const astraPreset: TaskPreset = {
    id: "astra-review",
    label: "GPT-6 Astra",
    kind: "task",
    provider: "codex",
    model: "gpt-6-astra",
    effort: "xhigh",
  };
  const renamedAstraPreset: TaskPreset = { ...astraPreset, id: "deep", label: "Deep review" };
  const claudePreset: TaskPreset = {
    id: "claude",
    label: "GPT-6.1 Sol",
    kind: "task",
    provider: "claude-code",
    model: "gpt-6.1-sol",
  };
  const v7ShortcutKeys = [
    "claude-code:claude-opus-5-5",
    "codex:gpt-6.1-sol",
    "claude-code:claude-fable-5-2",
    "codex:gpt-6-astra",
    "codex:gpt-6.1-terra",
    "", "", "", "", "",
  ];

  test("moves GPT-6.1 Sol and GPT-6 Astra selections onto the current models once and keeps effort", () => {
    const moved = migrateSettingsModelDefaults({
      fromVersion: 7,
      modelClaude: "claude-opus-5-5",
      modelCodex: "gpt-6.1-sol",
      claudeEffort: "medium",
      codexReasoningEffort: "ultra",
      modelShortcutKeys: v7ShortcutKeys,
      taskPresets: [solPreset, astraPreset, renamedAstraPreset, claudePreset],
    });
    expect(moved.changed).toBe(true);
    expect(moved.version).toBe(SETTINGS_MODEL_MIGRATION_VERSION);
    expect(moved.modelCodex).toBe("gpt-6.2-sol");
    expect(moved.codexReasoningEffort).toBe("ultra");
    // v8 moves GPT-6 Astra to 6.2, and v9 carries it on to 6.3.
    expect(moved.modelShortcutKeys).toEqual([
      "claude-code:claude-opus-5-5",
      "codex:gpt-6.2-sol",
      "claude-code:claude-fable-5-2",
      "codex:gpt-6.3-astra",
      "codex:gpt-6.1-terra",
      "", "", "", "", "",
    ]);
    expect(moved.modelShortcutKeys.slice(0, 4)).toEqual([...DEFAULT_MODEL_SHORTCUT_KEYS.slice(0, 4)]);
    expect(moved.taskPresets).toEqual([
      { ...solPreset, model: "gpt-6.2-sol", label: "GPT-6.2 Sol" },
      { ...astraPreset, model: "gpt-6.3-astra", label: "GPT-6.3 Astra" },
      { ...renamedAstraPreset, model: "gpt-6.3-astra" },
      // Another provider's preset is never rewritten.
      claudePreset,
    ]);

    const astra = migrateSettingsModelDefaults({
      fromVersion: 7,
      modelClaude: "claude-opus-5-5",
      modelCodex: " gpt-6-astra ",
      claudeEffort: "medium",
      codexReasoningEffort: "low",
      modelShortcutKeys: [],
      taskPresets: [],
    });
    expect(astra.modelCodex).toBe("gpt-6.3-astra");
    expect(astra.codexReasoningEffort).toBe("low");
  });

  test("leaves a later deliberate GPT-6.1 Sol or GPT-6 Astra pin alone", () => {
    const again = migrateSettingsModelDefaults({
      fromVersion: 8,
      modelClaude: "claude-opus-5-5",
      modelCodex: "gpt-6-astra",
      claudeEffort: "medium",
      codexReasoningEffort: "medium",
      modelShortcutKeys: v7ShortcutKeys,
      taskPresets: [solPreset],
    });
    expect(again.changed).toBe(false);
    expect(again.modelCodex).toBe("gpt-6-astra");
    expect(again.modelShortcutKeys).toEqual(v7ShortcutKeys);
    expect(again.taskPresets).toEqual([solPreset]);
  });

  test("leaves Terra, Luna and the current models untouched", () => {
    for (const model of ["gpt-6.1-terra", "gpt-6-luna", "gpt-6.2-sol", "gpt-6.3-astra", "gpt-6-sol"]) {
      const result = migrateSettingsModelDefaults({
        fromVersion: 7,
        modelClaude: "claude-opus-5-5",
        modelCodex: model,
        claudeEffort: "medium",
        codexReasoningEffort: "high",
        modelShortcutKeys: [...DEFAULT_MODEL_SHORTCUT_KEYS],
        taskPresets: [],
      });
      expect(result.changed).toBe(false);
      expect(result.modelCodex).toBe(model);
    }
  });
});

describe("GPT-6.3 Astra migration", () => {
  const astraPreset: TaskPreset = {
    id: "astra-review",
    label: "GPT-6.2 Astra",
    kind: "task",
    provider: "codex",
    model: "gpt-6.2-astra",
    effort: "xhigh",
  };
  const renamedAstraPreset: TaskPreset = { ...astraPreset, id: "deep", label: "Deep review" };
  const claudePreset: TaskPreset = {
    id: "claude",
    label: "GPT-6.2 Astra",
    kind: "task",
    provider: "claude-code",
    model: "gpt-6.2-astra",
  };
  const v8ShortcutKeys = [
    "claude-code:claude-opus-5-5",
    "codex:gpt-6.2-sol",
    "claude-code:claude-fable-5-2",
    "codex:gpt-6.2-astra",
    "codex:gpt-6.1-terra",
    "", "", "", "", "",
  ];

  test("moves a GPT-6.2 Astra selection onto 6.3 once and keeps effort", () => {
    const moved = migrateSettingsModelDefaults({
      fromVersion: 8,
      modelClaude: "claude-opus-5-5",
      modelCodex: " gpt-6.2-astra ",
      claudeEffort: "medium",
      codexReasoningEffort: "xhigh",
      modelShortcutKeys: v8ShortcutKeys,
      taskPresets: [astraPreset, renamedAstraPreset, claudePreset],
    });
    expect(moved.changed).toBe(true);
    expect(moved.version).toBe(9);
    expect(moved.modelCodex).toBe("gpt-6.3-astra");
    expect(moved.codexReasoningEffort).toBe("xhigh");
    expect(moved.modelShortcutKeys).toEqual([
      "claude-code:claude-opus-5-5",
      "codex:gpt-6.2-sol",
      "claude-code:claude-fable-5-2",
      "codex:gpt-6.3-astra",
      "codex:gpt-6.1-terra",
      "", "", "", "", "",
    ]);
    expect(moved.modelShortcutKeys.slice(0, 4)).toEqual([...DEFAULT_MODEL_SHORTCUT_KEYS.slice(0, 4)]);
    expect(moved.taskPresets).toEqual([
      { ...astraPreset, model: "gpt-6.3-astra", label: "GPT-6.3 Astra" },
      { ...renamedAstraPreset, model: "gpt-6.3-astra" },
      // Another provider's preset is never rewritten.
      claudePreset,
    ]);
  });

  test("leaves a later deliberate GPT-6.2 Astra pin alone", () => {
    const again = migrateSettingsModelDefaults({
      fromVersion: 9,
      modelClaude: "claude-opus-5-5",
      modelCodex: "gpt-6.2-astra",
      claudeEffort: "medium",
      codexReasoningEffort: "medium",
      modelShortcutKeys: v8ShortcutKeys,
      taskPresets: [astraPreset],
    });
    expect(again.changed).toBe(false);
    expect(again.modelCodex).toBe("gpt-6.2-astra");
    expect(again.modelShortcutKeys).toEqual(v8ShortcutKeys);
    expect(again.taskPresets).toEqual([astraPreset]);
  });

  test("leaves GPT-6 Astra and the current models untouched from v8", () => {
    for (const model of ["gpt-6-astra", "gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-luna"]) {
      const result = migrateSettingsModelDefaults({
        fromVersion: 8,
        modelClaude: "claude-opus-5-5",
        modelCodex: model,
        claudeEffort: "medium",
        codexReasoningEffort: "medium",
        modelShortcutKeys: [...DEFAULT_MODEL_SHORTCUT_KEYS],
        taskPresets: [],
      });
      expect(result.changed).toBe(false);
      expect(result.modelCodex).toBe(model);
    }
  });
});

describe("Fable 5.2 adoption", () => {
  // Persistence normalizes shortcut slots before migrating, which moves a
  // Fable 5.1 slot onto Fable 5.2. Frozen seeds must still be recognized.
  test("a normalized pre-Sol-6.1 seed still moves to the current defaults", () => {
    const sol6Seed = [
      "claude-code:claude-opus-5-5",
      "codex:gpt-6-sol",
      "claude-code:claude-fable-5-1",
      "codex:gpt-6-astra",
      "", "", "", "", "", "",
    ];
    const normalized = normalizeModelShortcutKeys(sol6Seed);
    expect(normalized[2]).toBe("claude-code:claude-fable-5-2");

    const result = migrateSettingsModelDefaults({
      fromVersion: 5,
      modelClaude: "claude-opus-5-5",
      modelCodex: "gpt-6.1-sol",
      claudeEffort: "medium",
      codexReasoningEffort: "high",
      modelShortcutKeys: normalized,
      taskPresets: [],
    });
    expect(result.modelShortcutKeys).toEqual([...DEFAULT_MODEL_SHORTCUT_KEYS]);
    expect(result.modelShortcutKeys[2]).toBe("claude-code:claude-fable-5-2");
  });

  test("a normalized v1 seed still moves to the current defaults", () => {
    const v1Seed = [
      "claude-code:claude-opus-5",
      "codex:gpt-5.6-sol",
      "claude-code:claude-fable-5-1",
      "codex:gpt-6-astra",
      "", "", "", "", "", "",
    ];
    const result = migrateSettingsModelDefaults({
      fromVersion: 1,
      modelClaude: "claude-opus-5",
      modelCodex: "gpt-5.6-sol",
      claudeEffort: "high",
      codexReasoningEffort: "high",
      modelShortcutKeys: normalizeModelShortcutKeys(v1Seed),
      taskPresets: [],
    });
    expect(result.modelShortcutKeys).toEqual([...DEFAULT_MODEL_SHORTCUT_KEYS]);
  });

  test("an edited seed is left alone", () => {
    const edited = normalizeModelShortcutKeys([
      "claude-code:claude-opus-5-5",
      "codex:gpt-6-sol",
      "claude-code:claude-fable-5-1",
      "codex:gpt-6-luna",
    ]);
    const result = migrateSettingsModelDefaults({
      fromVersion: 5,
      modelClaude: "claude-opus-5-5",
      modelCodex: "gpt-6.1-sol",
      claudeEffort: "medium",
      codexReasoningEffort: "high",
      modelShortcutKeys: edited,
      taskPresets: [],
    });
    expect(result.modelShortcutKeys[1]).toBe("codex:gpt-6-sol");
    expect(result.modelShortcutKeys[3]).toBe("codex:gpt-6-luna");
  });
});
