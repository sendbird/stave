import { randomUUID } from "node:crypto";

/**
 * Private host-service <-> main transport for bound-secret env resolution.
 *
 * Provider runtimes run inside the host-service child (`ELECTRON_RUN_AS_NODE`),
 * where `require("electron")` has no `app` or `safeStorage`, so the vault can
 * only be opened in the main process. The host asks main for the env map of a
 * turn's bound secret ids over its stdio channel. These frames carry plaintext
 * values: they never enter the renderer, the event bus or any log.
 */
export interface HostSecretEnvRequest {
  type: "secret-env-request";
  id: string;
  secretIds: string[];
}

export interface HostSecretEnvSkip {
  id: string;
  reason: string;
  envVarName?: string;
}

export interface HostSecretEnvResponse {
  type: "secret-env-response";
  id: string;
  env?: Record<string, string>;
  skipped?: HostSecretEnvSkip[];
  /** Safe, value-free failure reason (for example an unavailable keychain). */
  error?: string;
}

export interface ResolvedSecretEnv {
  env: Record<string, string>;
  skipped: HostSecretEnvSkip[];
}

export type SecretEnvResolver = (
  secretIds: readonly string[],
) => Promise<ResolvedSecretEnv>;

const HOST_SECRET_ENV_TIMEOUT_MS = 10_000;

export function createHostSecretEnvBroker(
  send: (request: HostSecretEnvRequest) => Promise<void>,
  options: { timeoutMs?: number } = {},
) {
  const pending = new Map<
    string,
    (response: HostSecretEnvResponse | undefined) => void
  >();
  const timeoutMs = options.timeoutMs ?? HOST_SECRET_ENV_TIMEOUT_MS;
  return {
    receive(response: HostSecretEnvResponse) {
      pending.get(response.id)?.(response);
    },
    close() {
      for (const settle of [...pending.values()]) settle(undefined);
    },
    /**
     * Resolve bound secret ids through the main process. Rejects when main
     * does not answer or reports a failure, so the caller can log why a turn
     * runs without its secrets instead of silently dropping them.
     */
    resolve(secretIds: readonly string[]): Promise<ResolvedSecretEnv> {
      return new Promise((resolve, reject) => {
        const id = randomUUID();
        const finish = (response?: HostSecretEnvResponse) => {
          if (!pending.delete(id)) return;
          clearTimeout(timer);
          if (!response) {
            reject(new Error("The main process did not answer the secret request."));
            return;
          }
          if (response.error) {
            reject(new Error(response.error));
            return;
          }
          resolve({ env: response.env ?? {}, skipped: response.skipped ?? [] });
        };
        const timer = setTimeout(() => finish(), timeoutMs);
        pending.set(id, finish);
        void send({ type: "secret-env-request", id, secretIds: [...secretIds] }).catch(
          () => finish(),
        );
      });
    },
  };
}

let hostSecretEnvResolver: SecretEnvResolver | null = null;

/** Installed once by the host-service entry point. */
export function setHostSecretEnvResolver(resolver: SecretEnvResolver | null) {
  hostSecretEnvResolver = resolver;
}

export function getHostSecretEnvResolver(): SecretEnvResolver | null {
  return hostSecretEnvResolver;
}
