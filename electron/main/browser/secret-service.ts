import path from "node:path";
import type { SecretUpsertInput } from "../../../src/lib/secrets/secrets";
import { SecretVault } from "./secret-vault";
import {
  getHostSecretEnvResolver,
  type ResolvedSecretEnv,
} from "../../shared/host-secret-env";

const VAULT_FILENAME = "secrets.v1.json";

let vault: SecretVault | null = null;

// `electron` is loaded lazily inside the getter (not at module top-level) so
// that importing the main-process-only secret resolver into provider runtimes
// does not eagerly pull `electron` into their import graph. That keeps the
// runtimes importable under the bun test runner, which cannot resolve the
// `electron` module's `app`/`safeStorage` exports.
function getVault(): SecretVault {
  if (vault) {
    return vault;
  }
  const { app, safeStorage } =
    require("electron") as typeof import("electron");
  vault = new SecretVault({
    filePath: path.join(app.getPath("userData"), VAULT_FILENAME),
    crypto: {
      isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
      isInsecureBackend: () =>
        process.platform === "linux" &&
        safeStorage.getSelectedStorageBackend() === "basic_text",
      encryptString: (value) => safeStorage.encryptString(value),
      decryptString: (value) => safeStorage.decryptString(value),
    },
  });
  return vault;
}

export async function listSecrets() {
  return getVault().list();
}

export async function upsertSecret(input: SecretUpsertInput) {
  return getVault().upsert(input);
}

export async function deleteSecret(id: string) {
  return getVault().delete(id);
}

export async function revealSecret(id: string) {
  return getVault().reveal(id);
}

/**
 * Open the vault and resolve bound secret ids. MAIN-PROCESS ONLY: the vault
 * needs Electron's `app` and `safeStorage`, which the host-service child
 * (`ELECTRON_RUN_AS_NODE`) does not have. The host reaches this through the
 * `secret-env-request` transport instead.
 */
export async function resolveSecretEnvForIds(
  ids: readonly string[],
): Promise<ResolvedSecretEnv> {
  return getVault().resolveEnvForIds(ids);
}

/**
 * Resolve a task's bound secret ids to an environment map for provider shell
 * commands and supported MCP authentication. Returns plaintext values, so the
 * result must never reach preload or the renderer.
 *
 * Provider runtimes call this from the host-service child, where the vault
 * cannot be opened; there it asks the main process through the resolver the
 * host installs. In the main process it reads the vault directly.
 *
 * Returns an empty map on any resolution failure rather than throwing, so a
 * misconfigured or unavailable vault degrades to "no injected secrets" instead
 * of blocking the turn. Only counts, env-var names, and skip reasons are
 * logged — never values.
 */
export async function resolveBoundSecretEnv(args: {
  ids: readonly string[];
}): Promise<Record<string, string>> {
  const ids = args.ids.filter(
    (id): id is string => typeof id === "string" && id.length > 0,
  );
  if (ids.length === 0) {
    return {};
  }
  try {
    const resolve = getHostSecretEnvResolver() ?? resolveSecretEnvForIds;
    const { env, skipped } = await resolve(ids);
    const injectedNames = Object.keys(env);
    if (skipped.length > 0 || injectedNames.length > 0) {
      console.info(
        `[secrets] resolved ${injectedNames.length}/${ids.length} bound secret(s) for injection` +
          (injectedNames.length > 0
            ? ` (${injectedNames.join(", ")})`
            : "") +
          (skipped.length > 0
            ? `; skipped ${skipped
                .map((entry) =>
                  entry.envVarName
                    ? `${entry.envVarName}:${entry.reason}`
                    : entry.reason,
                )
                .join(", ")}`
            : ""),
      );
    }
    return env;
  } catch (error) {
    console.warn(
      `[secrets] failed to resolve bound secrets for injection: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return {};
  }
}
