import { AsyncLocalStorage } from "node:async_hooks";
import {
  DEFAULT_LENS_SESSION_ID,
  type LensCdpApprovalRequestPayload,
  type LensCdpApprovalResponse,
  type LensSecurityConfig,
} from "../../../src/lib/lens/lens.types";
import { normalizeLensHostList } from "../../../src/lib/lens/lens-security";
import {
  isCdpLoopbackHost,
  isWorkspaceOrbitCdpHost,
  publishLensCdpPolicy,
  type LensTransientCdpApproval,
} from "./browser-cdp-policy";

const CDP_APPROVAL_TIMEOUT_MS = 60_000;
const TRANSIENT_CDP_APPROVAL_MS = 15 * 60_000;

const DEFAULT_SECURITY_CONFIG: LensSecurityConfig = {
  allowedHosts: [],
  blockedHosts: [],
  developerModeCdp: true,
  cdpLocalHostExemption: true,
  cdpApprovedHosts: [],
  siteToolsEnabled: false,
};

let currentSecurityConfig: LensSecurityConfig = {
  ...DEFAULT_SECURITY_CONFIG,
};
let cdpApprovalSequence = 0;

const pendingCdpApprovals = new Map<
  string,
  {
    key: string;
    host: string;
    workspaceId: string;
    unattendedAutomationAuthorizationToken: string | null;
    promise: Promise<CdpApprovalOutcome>;
    resolve: (outcome: CdpApprovalOutcome) => void;
    timeout: ReturnType<typeof setTimeout>;
  }
>();
const pendingCdpApprovalKeys = new Map<string, string>();
const transientCdpApprovals = new Map<string, LensTransientCdpApproval>();
const unattendedAutomationWorkspaceByToken = new Map<string, string>();
const unattendedAutomationCdpApprovals = new Map<
  string,
  {
    authorizationToken: string;
    approval: LensTransientCdpApproval;
  }
>();
const unattendedAutomationContext = new AsyncLocalStorage<{
  authorizationToken: string;
}>();

type CdpApprovalOutcome = "approved" | "denied" | "timed-out";

export function runWithUnattendedAutomationAuthorization<T>(
  authorizationToken: string | undefined,
  operation: () => T,
): T {
  const normalized = authorizationToken?.trim();
  return normalized
    ? unattendedAutomationContext.run(
        { authorizationToken: normalized },
        operation,
      )
    : operation();
}

export function setUnattendedAutomationAuthorizations(
  authorizations: Array<{
    workspaceId: string;
    authorizationToken: string;
  }>,
): void {
  unattendedAutomationWorkspaceByToken.clear();
  for (const authorization of authorizations) {
    const workspaceId = authorization.workspaceId.trim();
    const authorizationToken = authorization.authorizationToken.trim();
    if (workspaceId && authorizationToken) {
      unattendedAutomationWorkspaceByToken.set(authorizationToken, workspaceId);
    }
  }

  for (const [key, stored] of unattendedAutomationCdpApprovals) {
    if (
      unattendedAutomationWorkspaceByToken.get(stored.authorizationToken) !==
      stored.approval.workspaceId
    ) {
      unattendedAutomationCdpApprovals.delete(key);
    }
  }
  publishCurrentCdpPolicy();

  for (const [requestId, pending] of pendingCdpApprovals) {
    if (
      isAuthorizedUnattendedAutomation({
        workspaceId: pending.workspaceId,
        authorizationToken: pending.unattendedAutomationAuthorizationToken,
      })
    ) {
      rememberUnattendedAutomationCdpApproval({
        workspaceId: pending.workspaceId,
        host: pending.host,
        authorizationToken: pending.unattendedAutomationAuthorizationToken!,
      });
      settlePendingCdpApproval(requestId, "approved");
    }
  }
}

function isAuthorizedUnattendedAutomation(args: {
  workspaceId: string;
  authorizationToken: string | null | undefined;
}): boolean {
  const authorizationToken = args.authorizationToken?.trim();
  return Boolean(
    authorizationToken &&
    unattendedAutomationWorkspaceByToken.get(authorizationToken) ===
      args.workspaceId.trim(),
  );
}

function parseHttpUrl(targetUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new Error(`Invalid Lens URL: ${targetUrl}`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Lens navigation only supports HTTP(S) URLs: ${targetUrl}`);
  }

  return parsed;
}

function normalizeParsedHost(url: URL): string {
  return url.hostname
    .toLowerCase()
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .replace(/\.$/, "");
}

function isLoopbackHost(host: string): boolean {
  return (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  );
}

function hostMatchesEntry(host: string, entry: string): boolean {
  return host === entry || host.endsWith(`.${entry}`);
}

function hostMatchesList(host: string, entries: readonly string[]): boolean {
  return entries.some((entry) => hostMatchesEntry(host, entry));
}

function cdpApprovalKey(workspaceId: string, host: string): string {
  return `${workspaceId}\n${host}`;
}

function cdpRequestKey(
  workspaceId: string,
  host: string,
  unattendedAutomationAuthorizationToken: string | null,
): string {
  return `${cdpApprovalKey(workspaceId, host)}\n${
    unattendedAutomationAuthorizationToken ?? "interactive"
  }`;
}

function unattendedAutomationCdpApprovalKey(args: {
  workspaceId: string;
  host: string;
  authorizationToken: string;
}) {
  return `${args.authorizationToken}\n${cdpApprovalKey(
    args.workspaceId,
    args.host,
  )}`;
}

function refreshTransientCdpApproval(workspaceId: string, host: string): boolean {
  const key = cdpApprovalKey(workspaceId, host);
  const approval = transientCdpApprovals.get(key);
  if (!approval) {
    return false;
  }
  const now = Date.now();
  if (approval.expiresAt <= now) {
    transientCdpApprovals.delete(key);
    publishCurrentCdpPolicy();
    return false;
  }
  approval.expiresAt = now + TRANSIENT_CDP_APPROVAL_MS;
  publishCurrentCdpPolicy();
  return true;
}

function getActiveTransientCdpApprovals(): LensTransientCdpApproval[] {
  const now = Date.now();
  const active: LensTransientCdpApproval[] = [];
  for (const [key, approval] of transientCdpApprovals) {
    if (approval.expiresAt <= now) {
      transientCdpApprovals.delete(key);
      continue;
    }
    active.push({ ...approval });
  }
  return active;
}

function getActiveUnattendedAutomationCdpApprovals(): LensTransientCdpApproval[] {
  const approvals: LensTransientCdpApproval[] = [];
  for (const [key, stored] of unattendedAutomationCdpApprovals) {
    if (
      unattendedAutomationWorkspaceByToken.get(stored.authorizationToken) !==
      stored.approval.workspaceId
    ) {
      unattendedAutomationCdpApprovals.delete(key);
      continue;
    }
    approvals.push({ ...stored.approval });
  }
  return approvals;
}

function publishCurrentCdpPolicy(): void {
  publishLensCdpPolicy({
    ...currentSecurityConfig,
    transientCdpApprovals: [
      ...getActiveTransientCdpApprovals(),
      ...getActiveUnattendedAutomationCdpApprovals(),
    ],
  });
}

function rememberTransientCdpApproval(workspaceId: string, host: string): void {
  transientCdpApprovals.set(cdpApprovalKey(workspaceId, host), {
    workspaceId,
    host,
    expiresAt: Date.now() + TRANSIENT_CDP_APPROVAL_MS,
  });
  publishCurrentCdpPolicy();
}

function rememberUnattendedAutomationCdpApproval(args: {
  workspaceId: string;
  host: string;
  authorizationToken: string;
}): void {
  unattendedAutomationCdpApprovals.set(
    unattendedAutomationCdpApprovalKey(args),
    {
      authorizationToken: args.authorizationToken,
      approval: {
        workspaceId: args.workspaceId,
        host: args.host,
        expiresAt: Number.MAX_SAFE_INTEGER,
      },
    },
  );
  publishCurrentCdpPolicy();
}

function addApprovedCdpHost(host: string): void {
  setLensSecurityConfig({
    ...currentSecurityConfig,
    cdpApprovedHosts: [...currentSecurityConfig.cdpApprovedHosts, host],
  });
}

function settlePendingCdpApproval(
  requestId: string,
  outcome: CdpApprovalOutcome,
): boolean {
  const pending = pendingCdpApprovals.get(requestId);
  if (!pending) {
    return false;
  }

  pendingCdpApprovals.delete(requestId);
  pendingCdpApprovalKeys.delete(pending.key);
  clearTimeout(pending.timeout);
  pending.resolve(outcome);
  return true;
}

export function getLensSecurityConfig(): LensSecurityConfig {
  return {
    allowedHosts: [...currentSecurityConfig.allowedHosts],
    blockedHosts: [...currentSecurityConfig.blockedHosts],
    developerModeCdp: currentSecurityConfig.developerModeCdp,
    cdpLocalHostExemption: currentSecurityConfig.cdpLocalHostExemption,
    cdpApprovedHosts: [...currentSecurityConfig.cdpApprovedHosts],
    siteToolsEnabled: currentSecurityConfig.siteToolsEnabled,
  };
}

export function setLensSecurityConfig(
  config: LensSecurityConfig,
): LensSecurityConfig {
  currentSecurityConfig = {
    allowedHosts: normalizeLensHostList(config.allowedHosts),
    blockedHosts: normalizeLensHostList(config.blockedHosts),
    developerModeCdp: config.developerModeCdp === true,
    cdpLocalHostExemption: config.cdpLocalHostExemption !== false,
    cdpApprovedHosts: normalizeLensHostList(config.cdpApprovedHosts),
    siteToolsEnabled: config.siteToolsEnabled === true,
  };
  if (!currentSecurityConfig.developerModeCdp) {
    transientCdpApprovals.clear();
    unattendedAutomationCdpApprovals.clear();
  }
  publishCurrentCdpPolicy();

  // Resolve requests that raced the renderer-to-main settings sync.
  if (currentSecurityConfig.developerModeCdp) {
    for (const [requestId, pending] of pendingCdpApprovals) {
      if (
        hostMatchesList(pending.host, currentSecurityConfig.cdpApprovedHosts) ||
        (currentSecurityConfig.cdpLocalHostExemption &&
          isCdpLoopbackHost(pending.host))
      ) {
        settlePendingCdpApproval(requestId, "approved");
      }
    }
  } else {
    for (const requestId of [...pendingCdpApprovals.keys()]) {
      settlePendingCdpApproval(requestId, "denied");
    }
  }

  return getLensSecurityConfig();
}

export function assertNavigationAllowed(
  targetUrl: string,
  config: LensSecurityConfig = currentSecurityConfig,
): void {
  const parsed = parseHttpUrl(targetUrl);
  const host = normalizeParsedHost(parsed);
  const allowedHosts = normalizeLensHostList(config.allowedHosts);
  const blockedHosts = normalizeLensHostList(config.blockedHosts);

  if (isLoopbackHost(host)) {
    return;
  }

  if (hostMatchesList(host, blockedHosts)) {
    throw new Error(
      `Lens navigation blocked by Settings > Browser > Lens > Site Access: ${host}`,
    );
  }

  if (allowedHosts.length > 0 && !hostMatchesList(host, allowedHosts)) {
    throw new Error(
      `Lens navigation is limited by Settings > Browser > Lens > Site Access. Add ${host} to allowed hosts to continue.`,
    );
  }
}

function hasCdpApproval(
  workspaceId: string,
  host: string,
  unattendedAutomationAuthorizationToken: string | null,
): boolean {
  const config = currentSecurityConfig;
  if (!config.developerModeCdp) {
    throw new Error(
      "Lens Developer Mode CDP is disabled. Enable Settings > Browser > Lens > Developer Mode to allow CDP-backed Lens actions.",
    );
  }

  if (
    hostMatchesList(host, config.cdpApprovedHosts) ||
    refreshTransientCdpApproval(workspaceId, host)
  ) {
    return true;
  }
  if (
    unattendedAutomationAuthorizationToken &&
    isAuthorizedUnattendedAutomation({
      workspaceId,
      authorizationToken: unattendedAutomationAuthorizationToken,
    })
  ) {
    rememberUnattendedAutomationCdpApproval({
      workspaceId,
      host,
      authorizationToken: unattendedAutomationAuthorizationToken,
    });
    return true;
  }
  return config.cdpLocalHostExemption && isCdpLoopbackHost(host);
}

export async function assertCdpAllowed(args: {
  workspaceId: string;
  /** Lens session the CDP request originates from ("default" when omitted). */
  lensSessionId?: string;
  url: string;
  reason?: string;
}): Promise<void> {
  const { workspaceId } = args;
  const authorizationToken =
    unattendedAutomationContext.getStore()?.authorizationToken ?? null;
  const host = normalizeParsedHost(parseHttpUrl(args.url));
  if (!host) {
    throw new Error(`Invalid Lens URL hostname: ${args.url}`);
  }

  if (hasCdpApproval(workspaceId, host, authorizationToken)) return;

  const { getMainWindow } = await import("../window");
  // Settings may arrive while the main-window module or Orbit lookup is pending.
  if (hasCdpApproval(workspaceId, host, authorizationToken)) return;
  if (currentSecurityConfig.cdpLocalHostExemption) {
    const orbitHost = await isWorkspaceOrbitCdpHost(workspaceId, host);
    if (hasCdpApproval(workspaceId, host, authorizationToken)) return;
    if (orbitHost && currentSecurityConfig.cdpLocalHostExemption) return;
  }

  const renderer = getMainWindow()?.webContents;
  if (!renderer || renderer.isDestroyed()) {
    throw new Error(
      `Lens CDP access for ${host} is not approved. Keep Stave open and retry this action to show the approval dialog, or add ${host} in Settings > Browser > Lens > Developer Mode > Advanced options > Approved CDP Hosts.`,
    );
  }

  const key = cdpRequestKey(workspaceId, host, authorizationToken);
  const existingRequestId = pendingCdpApprovalKeys.get(key);
  const existingRequest = existingRequestId
    ? pendingCdpApprovals.get(existingRequestId)
    : undefined;

  let outcome: CdpApprovalOutcome;
  if (existingRequest) {
    outcome = await existingRequest.promise;
  } else {
    const requestId = `lens-cdp-${Date.now()}-${++cdpApprovalSequence}`;
    const expiresAt = Date.now() + CDP_APPROVAL_TIMEOUT_MS;
    let resolveApproval: (outcome: CdpApprovalOutcome) => void = () => {};
    const promise = new Promise<CdpApprovalOutcome>((resolve) => {
      resolveApproval = resolve;
    });
    const timeout = setTimeout(() => {
      settlePendingCdpApproval(requestId, "timed-out");
    }, CDP_APPROVAL_TIMEOUT_MS);

    pendingCdpApprovals.set(requestId, {
      key,
      host,
      workspaceId: args.workspaceId,
      unattendedAutomationAuthorizationToken: authorizationToken,
      promise,
      resolve: resolveApproval,
      timeout,
    });
    pendingCdpApprovalKeys.set(key, requestId);

    renderer.send("lens:cdp-approval-request", {
      workspaceId: args.workspaceId,
      lensSessionId: args.lensSessionId ?? DEFAULT_LENS_SESSION_ID,
      requestId,
      url: args.url,
      host,
      reason: args.reason ?? "Lens CDP action",
      expiresAt,
    } satisfies LensCdpApprovalRequestPayload);

    outcome = await promise;
  }

  if (outcome === "timed-out") {
    throw new Error(
      `Lens CDP approval for ${host} timed out after 60 seconds. Retry this action to show a new approval dialog. If the dialog is not visible, add ${host} in Settings > Browser > Lens > Developer Mode > Advanced options > Approved CDP Hosts.`,
    );
  }
  if (outcome === "denied") {
    throw new Error(
      `Lens CDP access for ${host} was denied. Retry this action to request access again, or add ${host} in Settings > Browser > Lens > Developer Mode > Advanced options > Approved CDP Hosts.`,
    );
  }
}

export function respondCdpApproval(response: LensCdpApprovalResponse): boolean {
  const pending = pendingCdpApprovals.get(response.requestId);
  if (!pending) {
    return false;
  }

  if (response.approved && !response.remember) {
    rememberTransientCdpApproval(pending.workspaceId, pending.host);
  }

  const settled = settlePendingCdpApproval(
    response.requestId,
    response.approved ? "approved" : "denied",
  );
  if (settled && response.approved && response.remember) {
    addApprovedCdpHost(pending.host);
  }
  return settled;
}
