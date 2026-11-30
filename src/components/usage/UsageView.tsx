import { GlobalPageHeader } from "@/components/system/GlobalPageHeader";
import { DailyLimits } from "./DailyLimits";
import { formatDateTime } from "@/i18n/format";
import { I18N_NAMESPACES, i18n, useTranslation } from "@/i18n";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import { Button } from "@/components/aui/components/Button";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { Select } from "@/components/aui/components/Select";
import { Tabs } from "@/components/aui/components/Tabs";
import { EmptyState } from "@/components/aui/components/EmptyState";
import { fieldAnatomy, FieldGroupLabelRow } from "@/components/aui/components/field-anatomy";
import { sx } from "@/components/aui/utils/stylex";
import { SegmentedControl } from "@/components/system/SegmentedControl";
import { SYSTEM_ACCOUNT_PROFILE_ID, type ProviderAccountProfile } from "@/lib/providers/provider-accounts";
import { useLoadProviderAccounts, useProviderAccounts } from "@/lib/providers/use-provider-accounts";
import { UNATTRIBUTED_ACCOUNT_ID, USAGE_PROVIDER_NAMES, type UsageStatisticsArgs, type UsageStatisticsReport } from "@/lib/providers/usage-statistics";
import type { QuotaReadFeedback } from "@/lib/providers/quota-read-feedback";
import type { ProviderId } from "@/lib/providers/provider.types";
import { useAppStore } from "@/store/app.store";
import { UsageBreakdowns, UsageFigures, UsageTimeline, UsageTurnHistory } from "./UsageParts";
import { UsageQuota } from "./UsageQuota";
import { UsageInfo } from "./UsageInfo";
import { UsageDateRangeField } from "./UsageDateRangeField";
import { UsageProjects, type UsageProjectsSources } from "./UsageProjects";
import type { WorkspaceUsageArgs } from "@/lib/providers/workspace-usage";
import { previousUsageRange } from "./usage-compare";
import { dateInputValue, loadUsageStatistics, USAGE_PERIOD_OPTIONS, USAGE_TURN_PAGE_SIZE, usageAccountLabel, usageRange, type UsagePeriod, type UsageStatisticsLoader } from "./usage-view.utils";
import { usageStyles as styles } from "./usage.styles";
import { readQuota, type QuotaReader } from "./quota-read-feedback";
export type { QuotaReader } from "./quota-read-feedback";

const ALL = "all";
export type UsageViewTab = "quota" | "tokens" | "projects" | "history";
const localTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
type ReadState = { status: "loading" | "unavailable" } | { status: "failed"; message: string } | { status: "ready"; report: UsageStatisticsReport };

/** Browsing usage never modifies execution-account settings. */
export function UsageView(props: { load?: UsageStatisticsLoader; readQuota?: QuotaReader; profiles?: ProviderAccountProfile[];
  initialProvider?: ProviderId; initialAccount?: string; initialView?: UsageViewTab; now?: number; onClose?: () => void; projects?: UsageProjectsSources } = {}) {
  const { t } = useTranslation(I18N_NAMESPACES);
  const groupById = useId();
  const zoneId = useId();
  const storeClose = useAppStore((state) => state.closeUsage);
  const close = props.onClose ?? storeClose;
  useLoadProviderAccounts();
  const registered = useProviderAccounts((state) => state.profiles);
  const accountError = useProviderAccounts((state) => state.error);
  const refreshAccounts = useProviderAccounts((state) => state.refresh);
  const profiles = props.profiles ?? registered;
  const [provider, setProvider] = useState<ProviderId | typeof ALL>(props.initialProvider ?? ALL);
  const [account, setAccount] = useState(props.initialAccount ?? ALL);
  const [modelId, setModelId] = useState<string | null | undefined>();
  // Quota answers "can I keep working?", so it opens first; tokens and history explain the past.
  const [view, setView] = useState<string>(props.initialView ?? "quota");
  const [period, setPeriod] = useState<UsagePeriod>("30");
  const [zone, setZone] = useState(localTimeZone);
  const [granularity, setGranularity] = useState<"day" | "hour">("day");
  const now = props.now ?? Date.now();
  const [start, setStart] = useState(() => dateInputValue(new Date(now)));
  const [end, setEnd] = useState(start);
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ReadState>({ status: "loading" });
  const [pending, setPending] = useState(true);
  const loadedArgs = useRef<UsageStatisticsArgs | null>(null);
  const [knownAccounts, setKnownAccounts] = useState<UsageStatisticsReport["knownAccounts"]>([]);
  const [quotaError, setQuotaError] = useState<string | null>(null);
  const [quotaFeedback, setQuotaFeedback] = useState<QuotaReadFeedback | null>(null);
  const [reading, setReading] = useState(false);
  const quotaGeneration = useRef(0);
  const load = props.load ?? loadUsageStatistics;
  const utc = zone === "UTC";
  const range = usageRange({ period, start, end, utc, now: new Date(now) });
  // The report also totals the period of equal length before it, so each figure can say how it moved.
  const args = useMemo<UsageStatisticsArgs | null>(() => range ? ({ ...range, timeZone: zone, granularity,
    ...(provider !== ALL ? { providerId: provider } : {}), ...(provider !== ALL && account !== ALL ? { accountProfileId: account } : {}),
    ...(modelId !== undefined ? { modelId } : {}),
    previous: previousUsageRange(range, utc),
    limit: USAGE_TURN_PAGE_SIZE, offset }) : null, [range?.from, range?.to, zone, granularity, provider, account, modelId, offset, utc]);
  // Projects reads the same period and filters, by workspace; paging and grouping do not apply to it.
  const projectArgs = useMemo<WorkspaceUsageArgs | null>(() => range ? ({ ...range, timeZone: zone,
    ...(provider !== ALL ? { providerId: provider } : {}), ...(provider !== ALL && account !== ALL ? { accountProfileId: account } : {}),
    ...(modelId !== undefined ? { modelId } : {}), previous: previousUsageRange(range, utc) }) : null,
  [range?.from, range?.to, zone, provider, account, modelId, utc]);

  useEffect(() => {
    if (!args) return;
    let cancelled = false;
    setPending(true);
    // Keep the same report mounted during refresh so focus events and periodic
    // reads preserve expanded details. Changed filters must not show old totals.
    setState((previous) => previous.status === "ready" && loadedArgs.current === args
      ? previous : { status: "loading" });
    load(args).then((report) => {
      if (cancelled) return;
      setPending(false);
      if (report) { loadedArgs.current = args; setState({ status: "ready", report }); setKnownAccounts(report.knownAccounts); }
      else setState({ status: "unavailable" });
    }, (error: unknown) => {
      if (!cancelled) { setPending(false); setState({ status: "failed", message: error instanceof Error ? error.message : i18n.t("usage:usageView.usageCouldNotBeRead") }); }
    });
    return () => { cancelled = true; };
  }, [args, attempt, load]);

  useEffect(() => {
    quotaGeneration.current++;
    setQuotaError(null); setQuotaFeedback(null); setReading(false);
    return () => { quotaGeneration.current++; };
  }, [provider, account]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.defaultPrevented && event.key === "Escape" && !event.altKey && !event.ctrlKey && !event.metaKey) close();
    };
    const refresh = () => { if (document.visibilityState !== "hidden") setAttempt((value) => value + 1); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("focus", refresh);
    const timer = props.load ? null : setInterval(refresh, 60_000);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("focus", refresh); if (timer) clearInterval(timer); };
  }, [close, props.load]);

  const options = useMemo(() => {
    const accounts = new Set(profiles.filter((profile) => profile.providerId === provider).map((profile) => profile.id));
    for (const item of knownAccounts) if (item.providerId === provider) accounts.add(item.accountProfileId);
    if (provider !== ALL) accounts.add(SYSTEM_ACCOUNT_PROFILE_ID);
    if (account !== ALL) accounts.add(account);
    return [{ value: ALL, label: i18n.t("usage:usageView.allAccounts") }, ...[...accounts].map((id) => ({ value: id,
      label: provider === ALL ? id : usageAccountLabel(provider, id, profiles) }))];
  }, [profiles, knownAccounts, provider, account]);
  const profile = profiles.find((entry) => entry.providerId === provider && entry.id === account);
  // OpenCode reports no quota windows, so there is nothing to read.
  const canRefresh = provider !== ALL && provider !== "opencode" && account !== ALL && account !== UNATTRIBUTED_ACCOUNT_ID && !profile?.gateway
    && (account === SYSTEM_ACCOUNT_PROFILE_ID || Boolean(profile));
  const refreshQuota = async () => {
    if (!canRefresh) return;
    const generation = ++quotaGeneration.current;
    setReading(true); setQuotaError(null); setQuotaFeedback(null);
    try {
      const result = await (props.readQuota ?? readQuota)(provider, account);
      if (generation !== quotaGeneration.current) return;
      setQuotaError(result.error); setQuotaFeedback(result.feedback); setAttempt((value) => value + 1);
    } catch {
      if (generation === quotaGeneration.current) setQuotaError(i18n.t("usage:usageView.quotaCouldNotBeReadTry"));
    } finally { if (generation === quotaGeneration.current) setReading(false); }
  };
  const selectAccount = (providerId: ProviderId, id: string) => { if (provider !== providerId) setModelId(undefined); setProvider(providerId); setAccount(id); setOffset(0); };
  const selectModel = (providerId: ProviderId, id: string | null) => { if (provider !== providerId) setAccount(ALL); setProvider(providerId); setModelId(id); setOffset(0); };
  const report = state.status === "ready" ? state.report : null;
  const content = () => {
    if (!args) return <p role="alert" className={sx(styles.note)}>{i18n.t("usage:usageView.chooseValidStartAndEndDates")}</p>;
    if (state.status === "loading") return <p role="status" className={sx(styles.note)}>{i18n.t("usage:usageView.readingUsageHistory")}</p>;
    if (state.status === "unavailable") return <EmptyState title={i18n.t("usage:usageView.usageHistoryIsAvailableInThe")} description={i18n.t("usage:usageView.openStaveDesktopToReadLocally")} />;
    if (state.status === "failed") return <EmptyState role="alert" tone="danger" title={i18n.t("usage:usageView.usageCouldNotBeReadVariant3af6e948")} description={state.message} action={{ children: i18n.t("compare:resultsView.tryAgain"), onClick: () => setAttempt((value) => value + 1) }} />;
    if (!report) return null;
    return <>
      <Tabs.Panel value="quota" xstyle={styles.section}>
        <UsageQuota report={report} profiles={profiles} timeZone={zone} canRefresh={canRefresh} reading={reading} error={quotaError} feedback={quotaFeedback} onRefresh={() => void refreshQuota()} now={now} apiBilling={Boolean(profile?.gateway)} onAccount={selectAccount}
          providerId={provider !== ALL ? provider : undefined} accountProfileId={account !== ALL ? account : undefined} />
      </Tabs.Panel>
      <Tabs.Panel value="tokens" xstyle={styles.section}>
      {report.totals.turns === 0 ? <EmptyState title={i18n.t("usage:usageView.noCompletedTurnsInThisSelection")} description={i18n.t("usage:usageView.chooseAnotherAccountModelOrPeriod")} /> : <>
        <UsageFigures totals={report.totals} previousTotals={report.previousTotals} previous={args.previous ?? null} timeZone={zone} />
        <UsageTimeline report={report} granularity={granularity} timeZone={zone} onDay={(day) => { setStart(day); setEnd(day); setPeriod("custom"); setGranularity("hour"); setOffset(0); }} />
        <UsageBreakdowns report={report} profiles={profiles} onAccount={selectAccount} onModel={selectModel} />
      </>}
      </Tabs.Panel>
      <Tabs.Panel value="projects" xstyle={styles.section}>
        {projectArgs ? <UsageProjects args={projectArgs} refreshKey={attempt} sources={props.projects} now={now} /> : null}
      </Tabs.Panel>
      <Tabs.Panel value="history" xstyle={styles.section}>
        <UsageTurnHistory report={report} profiles={profiles} timeZone={zone} offset={offset} onPage={setOffset} />
      </Tabs.Panel>
      <div className={sx(styles.titleRow)}><p className={sx(styles.note)}>{t("usage:usageView.readAt", { readAt: formatDateTime(report.generatedAt, { timeZone: zone, dateStyle: "medium", timeStyle: "short" }) })}</p>
        <UsageInfo title={t("usage:usageView.scopeTitle")}><p className={sx(styles.infoBody)}>{t("usage:usageView.scopeBody")}</p></UsageInfo></div>
    </>;
  };
  return <div className={sx(styles.scroll)}><main className={sx(styles.page)} aria-label={t("usage:usageView.aiUsageStatistics")}><Tabs.Root value={view} onValueChange={(value) => { if (typeof value === "string") setView(value); }} xstyle={styles.section}>
    <GlobalPageHeader placement="column" title={t("usage:usageView.aiUsage")} description={t("usage:usageView.accountLimitsTokenUsageAndWhen")} actions={      <div className={sx(styles.row)}><Tooltip content={t("usage:usageView.refreshUsageHistory")}><Button variant="quiet" size="sm" iconOnly aria-label={t("usage:usageView.refreshUsageHistory")} disabled={pending} onClick={() => setAttempt((value) => value + 1)}><RefreshCw /></Button></Tooltip>
        <Tooltip content={t("usage:usageView.closeUsage")}><Button variant="quiet" size="sm" iconOnly aria-label={t("usage:usageView.closeUsage")} onClick={close}><X /></Button></Tooltip></div>} />
    <Tabs.List aria-label={t("usage:usageView.usageViews")} xstyle={styles.viewTabs}>
      <Tabs.Tab value="quota">{t("usage:usageView.quota")}</Tabs.Tab><Tabs.Tab value="tokens">{t("usage:usageView.tokensCost")}</Tabs.Tab><Tabs.Tab value="projects">{t("usage:projects.tab")}</Tabs.Tab><Tabs.Tab value="history">{t("usage:usageView.history")}</Tabs.Tab><Tabs.Indicator />
    </Tabs.List>
    <div className={sx(styles.filters)} aria-label={t("usage:usageView.usageFilters")}>
      <Select label={t("settingsProviders:mcpConfigEditor.editor.provider")} size="sm" value={provider} options={[{ value: ALL, label: t("usage:usageView.allProviders") }, ...Object.entries(USAGE_PROVIDER_NAMES).map(([value, label]) => ({ value, label }))]}
        onValueChange={(value) => { if (value) { setProvider(value as ProviderId | typeof ALL); setAccount(ALL); setModelId(undefined); setOffset(0); } }} />
      <Select label={t("settingsProviders:codexOverviewTab.runtime.account")} size="sm" value={account} options={options} disabled={provider === ALL} onValueChange={(value) => { if (typeof value === "string") { setAccount(value); setOffset(0); } }} />
      <Select label={t("compare:resultsView.period")} size="sm" value={period} options={USAGE_PERIOD_OPTIONS} onValueChange={(value) => {
        if (!value) return;
        // Custom dates start from the period being left, so the range field continues what was on screen.
        if (value === "custom" && period !== "custom" && range) { setStart(dateInputValue(new Date(range.from), utc)); setEnd(dateInputValue(new Date(Date.parse(range.to) - 1), utc)); }
        setPeriod(value as UsagePeriod); setOffset(0);
      }} />
      {/* Two short choices each: segmented, under a field label like the selects beside them. */}
      {view === "tokens" ? <div className={sx(fieldAnatomy.field)}>
        <FieldGroupLabelRow id={groupById}>{t("usage:usageView.groupBy")}</FieldGroupLabelRow>
        <SegmentedControl<"day" | "hour"> aria-labelledby={groupById} fullWidth value={granularity} onValueChange={setGranularity}
          options={[{ value: "day", label: t("usage:usageView.day") }, { value: "hour", label: t("usage:usageView.hour") }]} />
      </div> : null}
      <div className={sx(fieldAnatomy.field)}>
        <FieldGroupLabelRow id={zoneId}>{t("usage:usageView.timezone")}</FieldGroupLabelRow>
        <SegmentedControl aria-labelledby={zoneId} fullWidth value={zone} onValueChange={(value) => { setZone(value); setOffset(0); }}
          options={(localTimeZone() === "UTC" ? ["UTC"] : [localTimeZone(), "UTC"]).map((value) => ({ value, label: value, title: value }))} />
      </div>
      {period === "custom" ? <UsageDateRangeField start={start} end={end} timeZone={zone} utc={utc} now={now}
        onApply={(next) => { setStart(next.start); setEnd(next.end); setOffset(0); }} /> : null}
    </div>
    {range ? <p className={sx(styles.note)}>{t(view === "quota" ? "usage:messages.quotaPeriod" : "usage:messages.reportPeriod", { from: dateInputValue(new Date(range.from), utc), to: dateInputValue(new Date(Date.parse(range.to) - 1), utc), zone: zone })}</p> : null}
    {modelId !== undefined ? <div className={sx(styles.row)}><span className={sx(styles.note)}>{t("usage:messages.selectedModel", { model: modelId ?? t("usage:usageParts.modelNotRecorded") })}</span>
      <Button variant="quiet" size="sm" onClick={() => { setModelId(undefined); setOffset(0); }}>{t("usage:usageView.clearModelFilter")}</Button></div> : null}
    {accountError && !props.profiles ? <p role="alert" className={sx(styles.note)}>{t("usage:usageView.accountLabelsCouldNotBeLoaded")}<Button variant="link" size="sm" onClick={() => void refreshAccounts()}>{t("usage:usageView.retryAccounts")}</Button></p> : null}
    {content()}
  </Tabs.Root>
    {view === "quota" ? <DailyLimits collapsed refreshKey={attempt} /> : null}
  </main></div>;
}
