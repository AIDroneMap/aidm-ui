import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  CLUSTER_HOST_MAX_LENGTH,
  CLUSTER_HOSTS_SINCE,
  type ClusterHostRequest,
  type ClusterHostsSettingView,
} from "../../../shared/api-types.ts";
import { api, asApiFailure, type ApiFailure } from "../api.ts";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { Button } from "../controls/Button.tsx";
import { Notice } from "../controls/Notice.tsx";
import { StatusPill } from "../controls/StatusPill.tsx";
import { TextField } from "../controls/TextField.tsx";
import { t } from "../i18n/translate.ts";
import { useLocalEngine } from "../localEngine.ts";
import { messageParams } from "../machine.ts";
import "./cluster-hosts.css";

/** An address in the list the page shows: a saved one, or one taken out that the running engine still has. */
interface Row {
  host: string;
  state: "in_use" | "added" | "removed" | null;
}

/** The saved addresses, then the ones only the running engine has. No state is given where aidm-ui does not know the engine's list. */
export function clusterRows({ saved, applied }: Pick<ClusterHostsSettingView, "saved" | "applied">): Row[] {
  if (applied === null) return saved.map((host) => ({ host, state: null }));
  return [
    ...saved.map((host): Row => ({ host, state: applied.includes(host) ? "in_use" : "added" })),
    ...applied.filter((host) => !saved.includes(host)).map((host): Row => ({ host, state: "removed" })),
  ];
}

/** What the operator must know about the engine and this list, or null when the running engine has the list as it is saved. */
function EngineNotice({ view, rows }: { view: ClusterHostsSettingView; rows: Row[] }) {
  if (view.engine === "ignores_list") return <Notice role="note" tone="warn"><p>{t("preferences.cluster.ignored", { version: CLUSTER_HOSTS_SINCE })}</p></Notice>;
  if (view.engine === "not_running") return <p>{t("preferences.cluster.not_running")}</p>;
  if (view.applied !== null && rows.every((row) => row.state === "in_use")) return null;
  return (
    <Notice role="note" tone="warn">
      <p>{t(view.applied === null ? "preferences.cluster.unknown" : "preferences.cluster.pending")}</p>
      <p>{t("preferences.cluster.apply")}</p>
      <a href="#/engines">{t("preferences.cluster.engines_link")}</a>
    </Notice>
  );
}

export interface ClusterHostsFormProps {
  view: ClusterHostsSettingView;
  draft: string;
  onDraftChange: (value: string) => void;
  onAdd: () => void;
  onRemove: (host: string) => void;
  working: boolean;
  /** What went wrong and with what, so that it shows beside its cause. */
  failure: { action: "add" | "remove"; error: ApiFailure } | null;
  /** What just finished, to say aloud. */
  done: "added" | "removed" | null;
}

export function ClusterHostsForm({ view, draft, onDraftChange, onAdd, onRemove, working, failure, done }: ClusterHostsFormProps) {
  const rows = clusterRows(view);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!working) onAdd();
  };
  return (
    <>
      <p>{t("preferences.cluster.explain")}</p>
      <EngineNotice view={view} rows={rows} />
      <h3 id="cluster-list-title" tabIndex={-1}>{t("preferences.cluster.list")}</h3>
      {rows.length === 0 ? (
        <p>{t("preferences.cluster.empty")}</p>
      ) : (
        <ul className="cluster-hosts" aria-labelledby="cluster-list-title">
          {rows.map(({ host, state }) => (
            <li key={host}>
              <code>{host}</code>
              {state !== null && <StatusPill tone={state === "in_use" ? "ok" : "warn"}>{t(`preferences.cluster.state.${state}`)}</StatusPill>}
              {view.editable && state !== "removed" && (
                <Button variant="secondary" aria-disabled={working || undefined} aria-label={t("preferences.cluster.remove_host", { host })} onClick={() => { if (!working) onRemove(host); }}>
                  {t("preferences.cluster.remove")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {failure?.action === "remove" && <ErrorMessage failure={failure.error} />}
      {view.editable ? (
        <form onSubmit={submit}>
          <TextField
            id="cluster-host"
            label={t("preferences.cluster.label")}
            hint={t("preferences.cluster.hint")}
            error={failure?.action === "add" ? t(failure.error.code, messageParams(failure.error)) : undefined}
            value={draft}
            onChange={(event) => onDraftChange(event.target.value)}
            maxLength={CLUSTER_HOST_MAX_LENGTH}
            required
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
          <Button type="submit" aria-disabled={working || undefined}>{t(working ? "common.saving" : "preferences.cluster.add")}</Button>
        </form>
      ) : (
        <p>{t("preferences.cluster_local_only")}</p>
      )}
      <p role="status">{done === null ? "" : t(`preferences.cluster.${done}`)}</p>
    </>
  );
}

/**
 * The cluster addresses the engine on this computer may send flight photos
 * to. The list is saved at once, one address at a time, and the engine gets
 * it at its next start. The live view of the local engine keeps the page true
 * while the engine starts, stops or changes version.
 */
export function ClusterHosts({ onAuthRequired }: { onAuthRequired: () => void }) {
  const [view, setView] = useState<ClusterHostsSettingView | null>(null);
  const [loadFailure, setLoadFailure] = useState<ApiFailure | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState("");
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<ClusterHostsFormProps["failure"]>(null);
  const [done, setDone] = useState<ClusterHostsFormProps["done"]>(null);
  const authRequired = useRef(onAuthRequired);
  authRequired.current = onAuthRequired;
  const live = useLocalEngine(true, onAuthRequired).view?.clusterHosts;

  const read = useCallback((error: unknown): ApiFailure => {
    const result = asApiFailure(error);
    if (result.code === "auth.passphrase_required") authRequired.current();
    return result;
  }, []);

  useEffect(() => {
    let current = true;
    api<ClusterHostsSettingView>("GET", "/api/settings/cluster-hosts").then(
      (loaded) => {
        if (!current) return;
        setView(loaded);
        setLoadFailure(null);
      },
      (error: unknown) => {
        if (current) setLoadFailure(read(error));
      },
    );
    return () => {
      current = false;
    };
  }, [attempt, read]);

  useEffect(() => {
    if (live !== undefined) setView((known) => (known === null ? null : { ...live, editable: known.editable }));
  }, [live]);

  const change = async (action: "add" | "remove", host: string) => {
    setWorking(true);
    setFailure(null);
    setDone(null);
    try {
      const body: ClusterHostRequest = { host };
      setView(await api<ClusterHostsSettingView>(action === "add" ? "POST" : "DELETE", "/api/settings/cluster-hosts", body));
      setDone(action === "add" ? "added" : "removed");
      if (action === "add") setDraft("");
      // The button that was pressed goes with its row, so the focus moves to the title of the list.
      else document.getElementById("cluster-list-title")?.focus();
    } catch (error) {
      setFailure({ action, error: read(error) });
    } finally {
      setWorking(false);
      // Back to the field, for the next address or to correct this one; its error is read with it.
      if (action === "add") document.getElementById("cluster-host")?.focus();
    }
  };

  return (
    <section aria-labelledby="cluster-title">
      <h2 id="cluster-title">{t("preferences.cluster.title")}</h2>
      {view !== null ? (
        <ClusterHostsForm
          view={view}
          draft={draft}
          onDraftChange={(value) => {
            setDraft(value);
            setDone(null);
          }}
          onAdd={() => void change("add", draft)}
          onRemove={(host) => void change("remove", host)}
          working={working}
          failure={failure}
          done={done}
        />
      ) : loadFailure !== null ? (
        <>
          <ErrorMessage failure={loadFailure} />
          <Button onClick={() => setAttempt((count) => count + 1)}>{t("preferences.cluster.retry")}</Button>
        </>
      ) : (
        <p role="status">{t("preferences.cluster.loading")}</p>
      )}
    </section>
  );
}
