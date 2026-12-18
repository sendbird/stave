import { afterEach, expect, test } from "bun:test";
import {
  createHostSecretEnvBroker,
  setHostSecretEnvResolver,
  type HostSecretEnvRequest,
} from "../electron/shared/host-secret-env";
import { resolveHostSecretEnvRequest } from "../electron/main/host-secret-env";
import { resolveBoundSecretEnv } from "../electron/main/browser/secret-service";
import {
  JsonMessageFrameDecoder,
  serializeJsonFramedMessage,
} from "../electron/shared/json-message-framing";

const secretId = "22222222-2222-4222-8222-222222222222";

afterEach(() => {
  setHostSecretEnvResolver(null);
});

function relayThroughFraming(message: unknown) {
  const framed = serializeJsonFramedMessage(message as HostSecretEnvRequest);
  const decoder = new JsonMessageFrameDecoder({
    label: "test",
    maxBufferBytes: 100_000,
    maxMessageBytes: 100_000,
  });
  return JSON.parse(decoder.append(Buffer.from(framed.serialized))[0]!);
}

test("host-service turns resolve bound secrets through the main process", async () => {
  const requests: unknown[] = [];
  const broker = createHostSecretEnvBroker(async (request) => {
    requests.push(request);
    const received = relayThroughFraming(request);
    const response = await resolveHostSecretEnvRequest(received, async (ids) => ({
      env: ids.includes(secretId) ? { FIXTURE_DB_URL: "fixture-value" } : {},
      skipped: [],
    }));
    broker.receive(relayThroughFraming(response));
  });
  setHostSecretEnvResolver((ids) => broker.resolve(ids));

  const env = await resolveBoundSecretEnv({ ids: [secretId] });

  expect(env).toEqual({ FIXTURE_DB_URL: "fixture-value" });
  // The request carries ids only; values travel back on the response.
  expect(JSON.stringify(requests)).not.toContain("fixture-value");
});

test("a vault failure in main is reported to the host, and the turn runs without secrets", async () => {
  const broker = createHostSecretEnvBroker(async (request) => {
    const response = await resolveHostSecretEnvRequest(request, async () => {
      throw new Error("Secure storage is locked.");
    });
    expect(response?.error).toBe("Secure storage is locked.");
    broker.receive(response!);
  });
  await expect(broker.resolve([secretId])).rejects.toThrow("Secure storage is locked.");

  setHostSecretEnvResolver((ids) => broker.resolve(ids));
  expect(await resolveBoundSecretEnv({ ids: [secretId] })).toEqual({});
});

test("main ignores malformed secret requests", async () => {
  const resolve = async () => ({ env: { LEAK: "value" }, skipped: [] });
  const base = { type: "secret-env-request", id: crypto.randomUUID(), secretIds: [secretId] };
  expect(await resolveHostSecretEnvRequest({ ...base, secretIds: ["not-a-uuid"] }, resolve)).toBeUndefined();
  expect(await resolveHostSecretEnvRequest({ ...base, extra: true }, resolve)).toBeUndefined();
  expect(
    await resolveHostSecretEnvRequest(
      { ...base, secretIds: Array.from({ length: 33 }, () => crypto.randomUUID()) },
      resolve,
    ),
  ).toBeUndefined();
  expect((await resolveHostSecretEnvRequest(base, resolve))?.env).toEqual({ LEAK: "value" });
});

test("the host stops waiting when main never answers", async () => {
  const broker = createHostSecretEnvBroker(async () => {}, { timeoutMs: 10 });
  await expect(broker.resolve([secretId])).rejects.toThrow("did not answer");
});

test("closing the broker settles pending requests", async () => {
  const broker = createHostSecretEnvBroker(async () => {});
  const pending = broker.resolve([secretId]);
  broker.close();
  await expect(pending).rejects.toThrow("did not answer");
});
