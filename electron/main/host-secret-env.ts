import { z } from "zod";
import { MAX_BOUND_SECRETS } from "../../src/lib/secrets/secrets";
import type {
  HostSecretEnvResponse,
  SecretEnvResolver,
} from "../shared/host-secret-env";
import { resolveSecretEnvForIds } from "./browser/secret-service";

const RequestSchema = z
  .object({
    type: z.literal("secret-env-request"),
    id: z.uuid(),
    secretIds: z.array(z.uuid()).max(MAX_BOUND_SECRETS),
  })
  .strict();

/**
 * Answer the host-service's request for a turn's bound-secret env. Runs in the
 * main process, the only process that can open the vault. A malformed request
 * gets no answer, and the host's bounded wait gives up on it.
 */
export async function resolveHostSecretEnvRequest(
  input: unknown,
  resolve: SecretEnvResolver = resolveSecretEnvForIds,
): Promise<HostSecretEnvResponse | undefined> {
  const parsed = RequestSchema.safeParse(input);
  if (!parsed.success) return undefined;
  const { id, secretIds } = parsed.data;
  try {
    const { env, skipped } = await resolve(secretIds);
    return { type: "secret-env-response", id, env, skipped };
  } catch (error) {
    // Vault errors describe the keychain state, never a secret value.
    return {
      type: "secret-env-response",
      id,
      error: error instanceof Error ? error.message : "The secret vault is unavailable.",
    };
  }
}
