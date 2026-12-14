import { useEffect, useState } from "react";
import { Button, Input } from "@/components/ui";
import { Checkbox } from "@/components/aui/components/Checkbox";
import { sx } from "@/components/aui/utils/stylex";
import { useTranslation } from "@/i18n";
import { DEFAULT_WORKSPACE_CLEANUP_POLICY, type WorkspaceCleanupPolicy } from "@/lib/workspace-cleanup-contract";
import { SectionStack, SettingsCard } from "./settings-dialog.shared";
import { cleanupStyles as styles } from "./workspace-cleanup-center.styles";
import { notifyWorkspaceCleanupChanged, openWorkspaceCleanup } from "./workspace-cleanup-events";
import { refreshWorkspaceCleanupRegistry } from "@/store/workspace-cleanup-sync";
import { setAutomaticTidy, useAutomaticTidyRepositories } from "./workspace-tidy";

/** `repositories`: the registered projects, each with its own "Tidy automatically" checkbox. */
export function WorkspaceCleanupSettings({ repositories }: { repositories: ReadonlyArray<{ repositoryPath: string; repositoryName: string }> }) {
  const { t } = useTranslation("workspace");
  const [policy, setPolicy] = useState<WorkspaceCleanupPolicy>(DEFAULT_WORKSPACE_CLEANUP_POLICY);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const automaticTidy = useAutomaticTidyRepositories();
  useEffect(() => {
    let live = true;
    const api = window.api?.workspaceCleanup;
    if (!api) { setMessage(t("cleanupCenter.unavailable")); return; }
    void api.list({ registryOnly: true }).then((data) => { if (live) { setPolicy(data.policy); setReady(true); } }).catch(() => { if (live) setMessage(t("cleanupCenter.unavailable")); });
    return () => { live = false; };
  }, [t]);
  return <SectionStack><SettingsCard title={t("cleanupCenter.policyTitle")} description={t("cleanupCenter.policyDescription")}>
    {(["merged", "inactive", "archived", "maximum"] as const).map((rule) => <div key={rule} className={sx(styles.rule)}>
      <Checkbox label={t(`cleanupCenter.rules.${rule}`)} checked={policy[rule].enabled} disabled={!ready || busy} onCheckedChange={(enabled) => setPolicy((previous) => ({ ...previous, [rule]: { ...previous[rule], enabled: Boolean(enabled) } }))} />
      <Input type="number" xstyle={styles.number} min={1} max={3650} aria-label={t(`cleanupCenter.rules.${rule}`)} value={policy[rule].value} disabled={!ready || busy} onChange={(event) => { const value = Number(event.target.value); if (Number.isInteger(value) && value >= 1 && value <= 3650) setPolicy((previous) => ({ ...previous, [rule]: { ...previous[rule], value } })); }} />
    </div>)}
    <div className={sx(styles.actions)}>
      <Button disabled={!ready || busy} onClick={async () => { setBusy(true); try { const api = window.api?.workspaceCleanup; if (!api) throw new Error(); setPolicy(await api.configure(policy)); setMessage(t("cleanupCenter.policySaved")); } catch { setMessage(t("cleanupCenter.unavailable")); } finally { setBusy(false); } }}>{t("cleanupCenter.savePolicy")}</Button>
      <Button variant="secondary" disabled={!ready || busy} onClick={async () => { setBusy(true); try { const api = window.api?.workspaceCleanup; if (!api) throw new Error(); const { results } = await api.runNow(); setMessage(t("cleanupCenter.summary", { done: results.filter((r) => r.ok).length, skipped: results.filter((r) => !r.ok).length })); await refreshWorkspaceCleanupRegistry(); notifyWorkspaceCleanupChanged(); } catch { setMessage(t("cleanupCenter.unavailable")); } finally { setBusy(false); } }}>{t("cleanupCenter.runNow")}</Button>
      <Button variant="ghost" onClick={openWorkspaceCleanup}>{t("cleanupCenter.openCenter")}</Button>
    </div>{message && <p role="status">{message}</p>}
  </SettingsCard>
  <SettingsCard title={t("cleanupCenter.tidy.automatic")} description={t("cleanupCenter.tidy.automaticDescription")}>
    {repositories.length === 0 ? <p>{t("cleanupCenter.tidy.noProjects")}</p> : repositories.map((repository) => <div key={repository.repositoryPath} className={sx(styles.rule)}>
      <Checkbox label={repository.repositoryName} checked={automaticTidy.includes(repository.repositoryPath)} onCheckedChange={(enabled) => void setAutomaticTidy(repository.repositoryPath, Boolean(enabled))} />
    </div>)}
  </SettingsCard></SectionStack>;
}
