import { resolveDefaultCodexFallbackModel } from "../../src/lib/providers/model-catalog";
import { peekApiConnection, resolveApiConnectionModel } from "../provider-accounts/gateway-runtime";

type ModelListRequest = <T>(method: string, params: unknown) => Promise<T>;

const ADVERTISED_MODELS_TTL_MS = 60_000;
const MODEL_LIST_DEADLINE_MS = 3_000;
const MAX_MODEL_LIST_PAGES = 5;

const advertisedModelsByOwner = new WeakMap<
  object,
  { readAt: number; models: ReadonlySet<string> }
>();
/** A refusal is remembered this long, so later turns skip the refused request. */
const REFUSED_MODEL_TTL_MS = 10 * 60_000;
const refusedModelsByOwner = new WeakMap<object, Map<string, number>>();

/**
 * Records that the runtime refused `model` as unavailable to this account, so
 * later turns on the same App Server client start on its predecessor without
 * sending the refused request first.
 */
export function noteCodexModelRefused(args: { owner: object; model: string | undefined; now?: number }) {
  const model = args.model?.trim().toLowerCase();
  if (!model) return;
  const refused = refusedModelsByOwner.get(args.owner) ?? new Map<string, number>();
  refused.set(model, args.now ?? Date.now());
  refusedModelsByOwner.set(args.owner, refused);
}

function wasRefused(owner: object, model: string, now: number) {
  const refusedAt = refusedModelsByOwner.get(owner)?.get(model.toLowerCase());
  return refusedAt !== undefined && now - refusedAt < REFUSED_MODEL_TTL_MS;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function withDeadline<T>(task: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    task,
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Every model id the runtime's `model/list` advertises, hidden entries
 * included, or null when the list is unknown (an error, a timeout, an empty
 * list, or more pages than this reads).
 */
async function readAdvertisedCodexModels(args: {
  request: ModelListRequest;
  owner: object;
  now: number;
}): Promise<ReadonlySet<string> | null> {
  const cached = advertisedModelsByOwner.get(args.owner);
  if (cached && args.now - cached.readAt < ADVERTISED_MODELS_TTL_MS) {
    return cached.models;
  }
  const models = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < MAX_MODEL_LIST_PAGES; page += 1) {
    const response: unknown = await withDeadline(
      args.request<unknown>("model/list", {
        includeHidden: true,
        limit: 100,
        ...(cursor ? { cursor } : {}),
      }),
      MODEL_LIST_DEADLINE_MS,
    );
    if (!isRecord(response) || !Array.isArray(response.data)) {
      return null;
    }
    for (const entry of response.data) {
      if (!isRecord(entry)) continue;
      for (const key of ["id", "model"] as const) {
        const value = entry[key];
        if (typeof value === "string" && value.trim()) {
          models.add(value.trim().toLowerCase());
        }
      }
    }
    cursor =
      typeof response.nextCursor === "string" && response.nextCursor
        ? response.nextCursor
        : null;
    if (!cursor) break;
  }
  if (cursor || models.size === 0) {
    return null;
  }
  advertisedModelsByOwner.set(args.owner, { readAt: args.now, models });
  return models;
}

/** The models the selected Codex API connection pins, or undefined for a sign-in account. */
export function currentCodexConnectionModels(): readonly string[] | undefined {
  return peekApiConnection("codex")?.models;
}

function pinnedOnConnection(model: string, connectionModels: readonly string[]) {
  return resolveApiConnectionModel({ runtime: "codex", models: connectionModels, model }) !== undefined;
}

/**
 * The same-rung predecessor to retry a turn on after the runtime refused
 * `model` as unavailable. On an API connection only a predecessor the
 * connection pins can run, so none is offered otherwise.
 */
export function resolveCodexModelRetryFallback(args: {
  model: string | undefined;
  connectionModels?: readonly string[];
}): string | undefined {
  const model = args.model?.trim();
  if (!model) return undefined;
  const fallback = resolveDefaultCodexFallbackModel({ model });
  if (!fallback) return undefined;
  if (args.connectionModels && !pinnedOnConnection(fallback, args.connectionModels)) return undefined;
  return fallback;
}

/**
 * The same-rung predecessor to start on instead of `model`, when the models
 * this turn can reach do not include `model` but do include its predecessor (a
 * newly released model the installed runtime or account has not received yet).
 * On an API connection those are the models the connection pins: App Server's
 * catalog describes the sign-in account, not the connection. Otherwise they
 * are the runtime's `model/list`. A model the runtime refused to this client
 * recently (`noteCodexModelRefused`) is skipped either way. Undefined when the
 * model has no predecessor, is reachable, or the catalog cannot be read: the
 * turn then starts on the requested model as before.
 */
export async function resolveUnadvertisedCodexModelFallback(args: {
  model: string | undefined;
  request: ModelListRequest;
  /** Pinned models of the selected API connection; undefined for a sign-in account. */
  connectionModels?: readonly string[];
  /** Caches the catalog per App Server client; defaults to `request`. */
  owner?: object;
  now?: number;
}): Promise<string | undefined> {
  const model = args.model?.trim();
  if (!model) return undefined;
  const fallback = resolveDefaultCodexFallbackModel({ model });
  if (!fallback) return undefined;
  const owner = args.owner ?? args.request;
  const now = args.now ?? Date.now();
  if (wasRefused(owner, model, now)) {
    return !args.connectionModels || pinnedOnConnection(fallback, args.connectionModels)
      ? fallback
      : undefined;
  }
  if (args.connectionModels) {
    return !pinnedOnConnection(model, args.connectionModels) &&
      pinnedOnConnection(fallback, args.connectionModels)
      ? fallback
      : undefined;
  }
  let advertised: ReadonlySet<string> | null;
  try {
    advertised = await readAdvertisedCodexModels({ request: args.request, owner, now });
  } catch {
    return undefined;
  }
  if (!advertised || advertised.has(model.toLowerCase())) return undefined;
  return advertised.has(fallback.toLowerCase()) ? fallback : undefined;
}
