import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from "@/components/ui";
import { Checkbox } from "@/components/aui/components/Checkbox";
import { sx } from "@/components/aui/utils/stylex";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { useTranslation } from "@/i18n";
import {
  SharedMcpDraftSchema, SHARED_MCP_IMPORT_SOURCES, SHARED_MCP_PROVIDERS,
  type SharedMcpAction, type SharedMcpReply, type SharedMcpRow,
} from "@/lib/providers/shared-mcp";
import { useAppStore } from "@/store/app.store";
import { mcpConfigEditorStyles as styles } from "./settings-dialog-mcp-config-editor.styles";
import { SettingsCard } from "./settings-dialog.shared";

type Preview = Extract<SharedMcpReply, { previewId: string }>;
type ErrorCode = Extract<SharedMcpReply, { ok: false }>["error"];
type Send = (request: SharedMcpAction) => Promise<SharedMcpReply>;
const providerNames = {
  "claude-code": "Claude", codex: "Codex", cursor: "Cursor", kiro: "Kiro", opencode: "OpenCode",
};
const sourceNames = { claude: "Claude", codex: "Codex", cursor: "Cursor", vscode: "VS Code" };

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className={sx(styles.fieldStack)}>
      <label className={sx(styles.fieldLabel)} htmlFor={id}>{label}</label>
      {children}
    </div>
  );
}

function AddSharedMcpForm({ send, close, busy }: { send: Send; close: () => void; busy: boolean }) {
  const { t } = useTranslation("settingsProviders", { keyPrefix: "sharedMcp" });
  const id = useId();
  const [transport, setTransport] = useState("stdio");
  const [invalid, setInvalid] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    function json(key: string, fallback: string): unknown {
      return JSON.parse(String(fields.get(key) || fallback));
    }
    try {
      const draft = SharedMcpDraftSchema.safeParse({
        name: fields.get("name"),
        config: transport === "http"
          ? { type: "http", url: fields.get("address"), headers: json("values", "{}") }
          : { type: "stdio", command: fields.get("address"), args: json("args", "[]"), env: json("values", "{}") },
      });
      setInvalid(!draft.success);
      if (!draft.success) return;
      const result = await send({ action: "add", draft: draft.data });
      if (result.ok) close();
    } catch {
      setInvalid(true);
    }
  }

  return (
    <form className={sx(styles.fieldStack)} onSubmit={(event) => void save(event)}>
      <Field id={id + "-name"} label={t("name")}>
        <Input id={id + "-name"} name="name" required autoComplete="off" />
      </Field>
      <Field id={id + "-transport"} label={t("transport")}>
        <Select value={transport} onValueChange={setTransport}>
          <SelectTrigger id={id + "-transport"}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="stdio">{t("stdio")}</SelectItem>
            <SelectItem value="http">{t("http")}</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field id={id + "-address"} label={t(transport === "http" ? "url" : "command")}>
        <Input key={transport} id={id + "-address"} name="address" type={transport === "http" ? "url" : "text"} required autoComplete="off" />
      </Field>
      {transport === "stdio" && (
        <Field id={id + "-args"} label={t("args")}>
          <Input id={id + "-args"} name="args" autoComplete="off" />
        </Field>
      )}
      <Field id={id + "-values"} label={t(transport === "http" ? "headers" : "env")}>
        <Input key={transport} id={id + "-values"} name="values" type="password" autoComplete="new-password" />
      </Field>
      <p className={sx(styles.fieldDescription)}>{t("valuesHint")}</p>
      {invalid && <p role="alert">{t("errors.invalid")}</p>}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>{t("cancel")}</DialogClose>
        <Button type="submit" disabled={busy}>{t("add")}</Button>
      </DialogFooter>
    </form>
  );
}

function SharedMcpImportForm({ send, close, busy }: { send: Send; close: () => void; busy: boolean }) {
  const { t } = useTranslation("settingsProviders", { keyPrefix: "sharedMcp" });
  const id = useId();
  const cwd = useAppStore((state) => state.workspacePathById[state.activeWorkspaceId] ?? state.repositoryPath);
  const claudeBinaryPath = useAppStore((state) => state.settings.claudeBinaryPath || undefined);
  const codexBinaryPath = useAppStore((state) => state.settings.codexBinaryPath || undefined);
  const [source, setSource] = useState<(typeof SHARED_MCP_IMPORT_SOURCES)[number]>();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const visible = preview?.candidates.filter(({ name }) => name.toLowerCase().includes(query.trim().toLowerCase())) ?? [];

  async function read() {
    if (!source) return;
    setPreview(null);
    setSelected([]);
    setQuery("");
    const result = await send({ action: "preview", source, cwd: cwd ?? undefined, claudeBinaryPath, codexBinaryPath });
    if (result.ok && "previewId" in result) setPreview(result);
  }

  return (
    <div className={sx(styles.fieldStack)}>
      <Field id={id + "-source"} label={t("source")}>
        <Select value={source} disabled={busy} onValueChange={(value) => {
          setSource(SHARED_MCP_IMPORT_SOURCES.find((entry) => entry === value));
          setPreview(null);
          setSelected([]);
        }}>
          <SelectTrigger id={id + "-source"}><SelectValue placeholder={t("selectSource")} /></SelectTrigger>
          <SelectContent>
            {SHARED_MCP_IMPORT_SOURCES.map((entry) => <SelectItem value={entry} key={entry}>{sourceNames[entry]}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
      <Button variant="outline" onClick={() => void read()} disabled={!source || busy}>{t("read")}</Button>
      {preview && (
        <div className={sx(styles.fieldStack)}>
          {preview.candidates.length > 0 && (
            <Input aria-label={t("search")} placeholder={t("search")} value={query} onChange={(event) => setQuery(event.target.value)} />
          )}
          {!visible.length && <p className={sx(styles.fieldDescription)}>{t("noCandidates")}</p>}
          {visible.map((candidate) => (
            <label key={candidate.id} className={sx(styles.providerRow)}>
              <span>
                {candidate.name}
                {" · "}
                {candidate.issue ? t(`issues.${candidate.issue}`) : t(candidate.type ?? "stdio")}
              </span>
              <Checkbox
                controlOnly
                aria-label={candidate.name}
                checked={selected.includes(candidate.id)}
                disabled={Boolean(candidate.issue) || busy || selected.length === 64 && !selected.includes(candidate.id)}
                onCheckedChange={(checked) => setSelected((current) => checked
                  ? [...current, candidate.id] : current.filter((entry) => entry !== candidate.id))}
              />
            </label>
          ))}
        </div>
      )}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>{t("cancel")}</DialogClose>
        <Button disabled={busy || !selected.length || !preview} onClick={() => {
          if (preview) void send({ action: "import", previewId: preview.previewId, ids: selected }).then((result) => {
            if (result.ok) close();
          });
        }}>{t("importSelected", { count: selected.length })}</Button>
      </DialogFooter>
    </div>
  );
}

export function SharedMcpCard() {
  const { t } = useTranslation("settingsProviders", { keyPrefix: "sharedMcp" });
  const [rows, setRows] = useState<SharedMcpRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorCode | null>(null);
  const [dialog, setDialog] = useState<"add" | "import" | SharedMcpRow | null>(null);
  const api = window.api?.sharedMcp;

  useEffect(() => {
    if (!api) return;
    let current = true;
    void api({ action: "list" }).then((result) => {
      if (!current) return;
      if (result.ok && "rows" in result) setRows(result.rows);
      else setError("unavailable");
    }).catch(() => { if (current) setError("unavailable"); });
    return () => { current = false; };
  }, [api]);

  const send: Send = async (request) => {
    setBusy(true);
    setError(null);
    try {
      const result = await api?.(request) ?? { ok: false, error: "unavailable" };
      if (!result.ok) setError(result.error);
      else if ("rows" in result) setRows(result.rows);
      return result;
    } catch {
      setError("unavailable");
      return { ok: false, error: "unavailable" };
    } finally {
      setBusy(false);
    }
  };

  const close = () => { setDialog(null); setError(null); };
  const dialogTitle = dialog === "add" ? t("add") : dialog === "import" ? t("import") : t("remove");
  const loading = rows === null && !error;
  const notice = error ? <p role="alert">{t(`errors.${error}`)}</p> : null;
  return (
    <SettingsCard title={t("title")} description={t("description")}>
      <div className={sx(styles.fieldStack)}>
        <div className={sx(styles.actionRow)}>
          <Button size="sm" variant="outline" disabled={!api || busy || loading} onClick={() => setDialog("add")}>{t("add")}</Button>
          <Button size="sm" variant="outline" disabled={!api || busy || loading} onClick={() => setDialog("import")}>{t("import")}</Button>
          <Button size="sm" variant="ghost" disabled={!api || busy || loading} onClick={() => void send({ action: "list" })}>{t("refresh")}</Button>
        </div>
        {!dialog && notice}
        {!api && <p className={sx(styles.fieldDescription)}>{t("desktopOnly")}</p>}
        {api && loading && <p role="status">{t("loading")}</p>}
        {rows?.length === 0 && <p className={sx(styles.fieldDescription)}>{t("empty")}</p>}
        {rows?.map((row) => (
          <div key={row.name} className={sx(styles.sharedRow)} role="group" aria-label={row.name}>
            <div className={sx(styles.fieldStack, styles.sharedRowText)}>
              <strong className={sx(styles.toggleTitle)}>{row.name}</strong>
              <span className={sx(styles.fieldDescription)}>{t(row.type)}</span>
              {row.enabled ? (
                <ul className={sx(styles.sharedStatus)}>
                  {SHARED_MCP_PROVIDERS.map((provider) => (
                    <li key={provider}>{t(`status.${row.status[provider] ?? "next"}`, { provider: providerNames[provider] })}</li>
                  ))}
                </ul>
              ) : <span className={sx(styles.fieldDescription)}>{t("disabled")}</span>}
            </div>
            <div className={sx(styles.actionRow)}>
              <Switch
                aria-label={t("toggle", { name: row.name })}
                checked={row.enabled}
                disabled={busy}
                onCheckedChange={(enabled) => void send({ action: "enable", id: row.id, enabled })}
              />
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDialog(row)}>{t("remove")}</Button>
            </div>
          </div>
        ))}
      </div>
      <Dialog open={dialog !== null} onOpenChange={(open) => { if (!open && !busy) close(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{dialogTitle}</DialogTitle>
            <DialogDescription>
              {dialog === "import" ? t("importHint") : dialog === "add" ? t("formHint") : t("removeHint", { name: dialog?.name ?? "" })}
            </DialogDescription>
          </DialogHeader>
          {notice}
          {dialog === "add" && <AddSharedMcpForm send={send} close={close} busy={busy} />}
          {dialog === "import" && <SharedMcpImportForm send={send} close={close} busy={busy} />}
          {dialog && typeof dialog !== "string" && (
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="outline" />}>{t("cancel")}</DialogClose>
              <Button variant="destructive" disabled={busy} onClick={() => void send({ action: "remove", id: dialog.id }).then((result) => {
                if (result.ok) close();
              })}>{t("remove")}</Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </SettingsCard>
  );
}
