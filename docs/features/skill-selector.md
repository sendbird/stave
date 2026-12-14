# Skill Selector

## Goal

- Discover installed skills from global, user, and workspace-local roots.
- Let users type `$` in the prompt composer to search and insert skill tokens.
- Resolve `$skill-name` selections into provider-appropriate dispatch at send time.

![Skills panel showing detected workspace and shared skills](../screenshots/skills-panel.png)

This rendered example shows the right-rail Skills panel with installed skills grouped from shared and workspace roots.

## Use one skill folder across workspaces and accounts

Stave can attach the same checklist to a message in Claude, Codex, Cursor, or Kiro. Keep one copy on disk and point Stave at the folder that contains your skill directories.

1. Create `~/shared-skills/review-ui/SKILL.md` with the example below. If you already maintain a collection, use its directory instead.
2. In **Settings > Prompts & Skills > Skills**, turn on **Enabled** and **Auto suggest**. Set **Shared skills root** to `~/shared-skills`. Select the parent folder, not the individual file.
3. Choose **Refresh** under **Detected skills**. Check the folder and skill count under **Roots**.
4. In a task, type `$review-ui`, select the skill, and add a request such as “Review the settings dialog.” Switch accounts or providers and try the same search in another task.

```markdown
---
name: review-ui
description: Check the keyboard flow through a dialog.
---

Check whether you can reach each control by keyboard and whether closing the dialog returns focus to the opener. Report any steps you could not verify.
```

Update the files in one place and refresh the catalog after changes. If you use an installer, point Stave at the directory containing the actual files. The scanner skips symbolic links inside the root. Review third-party instructions before attaching them.

The shared root controls Stave’s `$` picker. It does not install skills into a provider account, register slash commands, or enable automatic invocation. For automatic use outside the picker, configure each provider’s native discovery in the profile that runs the task.

## Discovery Model

Stave reads three scope layers:

- `global`
  - shared agent root: resolved from Settings when configured, otherwise from `STAVE_SHARED_SKILLS_HOME` when set
  - provider system roots such as `<provider-home>/skills/.system`
- `user`
  - Claude user root: resolved from `CLAUDE_HOME` when set, otherwise the active Claude home directory
  - Codex user root: resolved from `CODEX_HOME` when set, otherwise the active Codex home directory
  - Cursor user root: the active Cursor home directory
  - Kiro user root: the active Kiro home directory
- `local`
  - `<workspace>/skills`
  - `<workspace>/.agents/skills`
  - `<workspace>/.claude/skills`
  - `<workspace>/.codex/skills`
  - `<workspace>/.cursor/skills`
  - `<workspace>/.kiro/skills`
  - `<workspace>/.agents/claude/skills`
  - `<workspace>/.agents/codex/skills`
  - `<workspace>/.agents/cursor/skills`
  - `<workspace>/.agents/kiro/skills`

Important behavior:

- User roots are not hardcoded beyond the provider defaults. If the provider home is redirected through env or a symlinked home, Stave resolves the real path and scans that location.
- Duplicate `SKILL.md` files are deduped by resolved real path.
- Effective lookup precedence is `local > user > global`, with provider-specific skills preferred over shared skills at the same scope.

## Composer UX

- Typing `$` near the current caret position opens the skill palette in `PromptInput`.
- The visible draft stays inline as `$skill-name`.
- Exact slug matches rank ahead of broader name or description matches, regardless of scope ordering.
- `Enter` or `Tab` inserts the highlighted skill token; without explicit navigation, the first ranked match is used.
- The Settings dialog shows the detected roots and a sampled catalog for the current workspace.
- The Settings dialog can override the shared global skill root without editing shell environment variables.

## Send Path

On send, Stave resolves compatible skills for the active provider and strips recognized `$skill-name` tokens from the provider-facing prompt.

- Claude, Codex, Cursor, and Kiro
  - selected skills are normalized into an `[Activated Skills]` prompt section with the resolved skill instructions
  - Stave-managed `$skill` activations are prompt-context based, not provider-native slash skill registrations
  - Claude and Codex keep provider-tagged skills for their own turns
  - Cursor and Kiro turns can also activate Claude- and Codex-installed skills, plus shared and their own tagged skills
  - provider-native `/` commands remain separate and are not generated from `$skill` tokens

## Verification

- `tests/skill-catalog.test.ts`
  - provider-home override discovery
  - Cursor and Kiro user and workspace roots
  - Cursor and Kiro activation of Claude and Codex installed skills
  - `$skill-name` token resolution and replacement
  - Claude and Codex prompt serialization
