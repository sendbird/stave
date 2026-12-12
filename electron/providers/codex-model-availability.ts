import { resolveDefaultCodexFallbackModel } from "../../src/lib/providers/model-catalog";

type ModelListRequest = <T>(method: string, params: unknown) => Promise<T>;

const ADVERTISED_MODELS_TTL_MS = 60_000;
const MODEL_LIST_DEADLINE_MS = 3_000;
const MAX_MODEL_LIST_PAGES = 5;

const advertisedModelsByOwner = new WeakMap<
  object,
  { readAt: number; models: ReadonlySet<string> }
>();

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

/**
 * The same-rung predecessor to start on instead of `model`, when the runtime's
 * catalog does not advertise `model` but does advertise its predecessor (a
 * newly released model the installed runtime or account has not received yet).
 * Undefined when the model has no predecessor, is advertised, or the catalog
 * cannot be read: the turn then starts on the requested model as before.
 */
export async function resolveUnadvertisedCodexModelFallback(args: {
  model: string | undefined;
  request: ModelListRequest;
  /** Caches the catalog per App Server client; defaults to `request`. */
  owner?: object;
  now?: number;
}): Promise<string | undefined> {
  const model = args.model?.trim();
  if (!model) return undefined;
  const fallback = resolveDefaultCodexFallbackModel({ model });
  if (!fallback) return undefined;
  let advertised: ReadonlySet<string> | null;
  try {
    advertised = await readAdvertisedCodexModels({
      request: args.request,
      owner: args.owner ?? args.request,
      now: args.now ?? Date.now(),
    });
  } catch {
    return undefined;
  }
  if (!advertised || advertised.has(model.toLowerCase())) return undefined;
  return advertised.has(fallback.toLowerCase()) ? fallback : undefined;
}
