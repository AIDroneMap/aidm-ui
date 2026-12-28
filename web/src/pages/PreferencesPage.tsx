import { BasemapSettings } from "../basemap/BasemapSettings.tsx";
import { ClusterHosts } from "../preferences/ClusterHosts.tsx";
import { ThemePreference } from "../preferences/ThemePreference.tsx";
import { Toggle } from "../controls/Toggle.tsx";
import { Button } from "../controls/Button.tsx";
import { NumberField } from "../controls/NumberField.tsx";
import { TextField } from "../controls/TextField.tsx";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, asApiFailure, upload, type ApiFailure } from "../api.ts";
import { BusyButton } from "../components/BusyButton.tsx";
import { ErrorMessage } from "../components/ErrorMessage.tsx";
import { UpdateCheckQuestion } from "../components/UpdateCheckQuestion.tsx";
import { formatBytes } from "../format.ts";
import { t } from "../i18n/translate.ts";
import { messageParams } from "../machine.ts";
import { ScreenLoading } from "./ScreenLoading.tsx";
import "./preferences.css";
import {
  DEFAULT_PORT,
  PASSPHRASE_MIN_LENGTH,
  PORT_MAX,
  PORT_MIN,
  type LanSettingRequest,
  type LocalEngineView,
  type PackagesView,
  type PortSettingRequest,
  type RefreshResult,
  type RefreshView,
  type SampleDatasetFileView,
  type SettingsView as SettingsData,
  type UpdateCheck,
  type UpdateCheckRequest,
  type WizardUpdateRequest,
  type WizardView,
} from "../../../shared/api-types.ts";

export type Section = "load" | "port" | "lan" | "wizard" | "updates" | "dataset";

export interface PreferencesFormProps {
  /** Null while the settings are loading. */
  settings: SettingsData | null;
  /** The server's platform, null until the local engine view has loaded. */
  platform: string | null;
  /** The last failure and the section it belongs to, so it shows next to the cause. */
  failure: { section: Section; error: ApiFailure } | null;
  /** The section being saved, or null. */
  saving: "port" | "lan" | "wizard" | null;
  /** The section that was just saved, or null. */
  saved: "port" | "lan-on" | "lan-off" | null;
  portDraft: string;
  onPortDraftChange: (value: string) => void;
  onSavePort: () => void;
  /** True when the operator ticked the switch and has not saved yet. */
  lanWantsOn: boolean;
  onLanWantsOnChange: (value: boolean) => void;
  passphrase: string;
  onPassphraseChange: (value: string) => void;
  onSaveLan: () => void;
  onTurnLanOff: () => void;
  /** Opens the setup wizard again, from its first screen. */
  onRunWizard: () => void;
  /** Null while the packages are loading. */
  packages: PackagesView | null;
  updateSaving: boolean;
  /** True just after the answer to the update question was saved. */
  updateSaved: boolean;
  onUpdateCheckChange: (value: UpdateCheck) => void;
  /** True while the operator's look for a newer engine is under way. */
  refreshing: boolean;
  refreshResult: RefreshResult | null;
  onRefresh: () => void;
  /** The sample photos the data folder keeps. Null while they are loading. */
  dataset: SampleDatasetFileView | null;
  /** True while the question before deleting them is open. */
  datasetAsking: boolean;
  /** What is under way on them, or null. */
  datasetWorking: "delete" | "import" | null;
  /** What just finished, to say aloud. */
  datasetDone: "deleted" | "imported" | null;
  onDatasetAskDelete: () => void;
  onDatasetKeep: () => void;
  onDatasetDelete: () => void;
  onDatasetImport: (file: File) => void;
}

function Failure({ props, section, id }: { props: PreferencesFormProps; section: Section; id?: string }) {
  return props.failure?.section === section ? <ErrorMessage failure={props.failure.error} id={id} /> : null;
}

function updatesStatus(props: PreferencesFormProps): string {
  const result = props.refreshResult;
  if (props.refreshing) return t("preferences.updates.refreshing");
  if (props.updateSaving) return t("updates.saving");
  if (props.updateSaved) return t("updates.saved");
  if (result?.ok) return result.replaced ? t("preferences.updates.found", { tag: result.tag }) : t("preferences.updates.none");
  return "";
}

/** The question before the sample photos are deleted. Focus goes to its first button, because the button that opened it is gone. */
function DatasetDeleteAsk({ onConfirm, onKeep }: { onConfirm: () => void; onKeep: () => void }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  return (
    <div role="group" aria-label={t("preferences.dataset.delete_ask")} className="actions">
      <p>{t("preferences.dataset.delete_ask")}</p>
      <Button ref={first} type="button" variant="danger" onClick={onConfirm}>
        {t("preferences.dataset.delete_confirm")}
      </Button>
      <Button type="button" className="secondary" onClick={onKeep}>
        {t("preferences.dataset.delete_keep")}
      </Button>
    </div>
  );
}

/** The top of the screen. The heading takes the focus when the screen opens, as on every screen of the shell. */
function PreferencesHeader() {
  return (
    <header className="page-header">
      <div className="page-header-text">
        <h1 tabIndex={-1}>{t("preferences.title")}</h1>
        <p className="page-header-subtitle">{t("preferences.subtitle")}</p>
      </div>
    </header>
  );
}

/**
 * The import of the sample photos from a zip file. The browser's file field
 * stays hidden; the project's button opens it, as on the Photos section.
 */
function DatasetImport({ working, onImport }: { working: boolean; onImport: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="field">
      <input
        ref={input}
        id="settings-dataset-import"
        type="file"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        accept=".zip,application/zip"
        disabled={working}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Cleared, so the same file can be chosen again after a refusal.
          event.target.value = "";
          if (file !== undefined) onImport(file);
        }}
      />
      <Button variant="secondary" disabled={working} aria-describedby="settings-dataset-import-hint" onClick={() => input.current?.click()}>
        {t("preferences.dataset.import_label")}
      </Button>
      <p id="settings-dataset-import-hint" className="hint">
        {t("preferences.dataset.import_hint")}
      </p>
    </div>
  );
}

export function PreferencesForm(props: PreferencesFormProps) {
  const { settings } = props;
  if (!settings) {
    return (
      <>
        <PreferencesHeader />
        {props.failure ? <ErrorMessage failure={props.failure.error} /> : <ScreenLoading text={t("preferences.loading")} />}
      </>
    );
  }

  const lanOn = settings.lan.enabled;
  const portInvalid = props.failure?.section === "port" && props.failure.error.code === "preferences.port_invalid";
  const submitPort = (event: FormEvent) => {
    event.preventDefault();
    props.onSavePort();
  };
  const submitLan = (event: FormEvent) => {
    event.preventDefault();
    props.onSaveLan();
  };

  return (
    <>
      <PreferencesHeader />

      <section aria-labelledby="settings-port-title">
        <h2 id="settings-port-title">{t("preferences.port.title")}</h2>
        <p>{t("preferences.port.current", { port: settings.listeningPort })}</p>
        <form onSubmit={submitPort}>
          <NumberField
            id="settings-port"
            label={t("preferences.port.label")}
            hint={t("preferences.port.hint", { port: DEFAULT_PORT })}
            inputMode="numeric"
            min={PORT_MIN}
            max={PORT_MAX}
            placeholder={String(DEFAULT_PORT)}
            aria-invalid={portInvalid ? "true" : undefined}
            aria-describedby={portInvalid ? "settings-port-error" : undefined}
            value={props.portDraft}
            onChange={(event) => props.onPortDraftChange(event.target.value)}
          />
          <Failure props={props} section="port" id="settings-port-error" />
          <Button type="submit" disabled={props.saving === "port"}>
            {props.saving === "port" ? t("common.saving") : t("preferences.port.save")}
          </Button>
          <p role="status">{props.saved === "port" ? t("preferences.port.saved") : ""}</p>
        </form>
      </section>

      <section aria-labelledby="settings-lan-title">
        <h2 id="settings-lan-title">{t("preferences.lan.title")}</h2>
        <p>{t("preferences.lan.explain")}</p>
        <Toggle
            id="settings-lan"
            label={t("preferences.lan.switch")}
            hint={props.platform === "win32" ? t("preferences.lan.windows_firewall") : undefined}
            checked={lanOn || props.lanWantsOn}
            disabled={props.saving === "lan"}
            onChange={(event) => {
              if (lanOn) props.onTurnLanOff();
              else props.onLanWantsOnChange(event.target.checked);
            }}
          />

        <Failure props={props} section="lan" />
        {!lanOn && props.lanWantsOn && (
          <form onSubmit={submitLan}>
            <TextField
              id="settings-passphrase"
              type="password"
              label={t("preferences.lan.passphrase_label")}
              hint={t("preferences.lan.passphrase_hint", { min: PASSPHRASE_MIN_LENGTH })}
              autoComplete="new-password"
              minLength={PASSPHRASE_MIN_LENGTH}
              required
              value={props.passphrase}
              onChange={(event) => props.onPassphraseChange(event.target.value)}
            />
            <Button type="submit" disabled={props.saving === "lan"}>
              {props.saving === "lan" ? t("common.saving") : t("preferences.lan.save")}
            </Button>
          </form>
        )}

        {lanOn && (
          <>
            {settings.lan.addresses.length > 0 ? (
              <>
                <p>{t("preferences.lan.addresses_title")}</p>
                <ul>
                  {settings.lan.addresses.map((address) => (
                    <li key={address}>
                      <code>{`http://${address}:${settings.listeningPort}/`}</code>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p>{t("preferences.lan.no_addresses")}</p>
            )}
            <Button type="button" disabled={props.saving === "lan"} onClick={props.onTurnLanOff}>
              {t("preferences.lan.turn_off")}
            </Button>
          </>
        )}
        <p role="status">
          {props.saved === "lan-on" ? t("preferences.lan.saved_on") : props.saved === "lan-off" ? t("preferences.lan.saved_off") : ""}
        </p>
      </section>

      <section aria-labelledby="settings-updates-title">
        <h2 id="settings-updates-title">{t("preferences.updates.title")}</h2>
        <UpdateCheckQuestion
          idPrefix="settings"
          value={props.packages?.updateCheck ?? null}
          saving={props.updateSaving}
          loading={props.packages === null}
          onChange={props.onUpdateCheckChange}
        />
        <Failure props={props} section="updates" />
        {props.refreshResult && !props.refreshResult.ok && (
          <p role="alert" className="error">
            {t(props.refreshResult.error.code, messageParams(props.refreshResult.error))}
          </p>
        )}
        <div className="actions">
          <Button
            type="button"
            aria-disabled={props.refreshing ? "true" : undefined}
            onClick={() => {
              if (!props.refreshing) props.onRefresh();
            }}
          >
            {props.refreshing ? t("preferences.updates.refreshing") : t("preferences.updates.refresh")}
          </Button>
        </div>
        <p role="status">{updatesStatus(props)}</p>
      </section>

      <section aria-labelledby="settings-dataset-title">
        <h2 id="settings-dataset-title">{t("preferences.dataset.title")}</h2>
        <p>{t("preferences.dataset.explain")}</p>
        {props.dataset === null ? (
          <p>{t("preferences.dataset.loading")}</p>
        ) : props.dataset.present ? (
          <p>{t("preferences.dataset.kept", { name: props.dataset.fileName, size: formatBytes(props.dataset.size ?? 0) })}</p>
        ) : (
          <p>{t("preferences.dataset.absent")}</p>
        )}
        {props.dataset?.present &&
          (props.datasetAsking ? (
            <DatasetDeleteAsk onConfirm={props.onDatasetDelete} onKeep={props.onDatasetKeep} />
          ) : (
            <div className="actions">
              <BusyButton busy={props.datasetWorking !== null} className="secondary" onClick={props.onDatasetAskDelete}>
                {props.datasetWorking === "delete" ? t("preferences.dataset.deleting") : t("preferences.dataset.delete")}
              </BusyButton>
            </div>
          ))}
        <DatasetImport working={props.datasetWorking !== null} onImport={props.onDatasetImport} />
        <Failure props={props} section="dataset" />
        <p role="status">
          {props.datasetWorking === "import"
            ? t("preferences.dataset.importing")
            : props.datasetDone === "deleted"
              ? t("preferences.dataset.deleted")
              : props.datasetDone === "imported"
                ? t("preferences.dataset.imported")
                : ""}
        </p>
      </section>

      <section aria-labelledby="settings-local-title">
        <h2 id="settings-local-title">{t("preferences.local.title")}</h2>
        <p>{t("preferences.local.explain")}</p>
        <a href="#/engines">{t("preferences.local.link")}</a>
      </section>

      <section aria-labelledby="settings-wizard-title">
        <h2 id="settings-wizard-title">{t("preferences.wizard.title")}</h2>
        <p>{t("preferences.wizard.explain")}</p>
        <Failure props={props} section="wizard" />
        <div className="actions">
          <Button type="button" disabled={props.saving === "wizard"} onClick={props.onRunWizard}>
            {props.saving === "wizard" ? t("preferences.wizard.running") : t("preferences.wizard.run")}
          </Button>
          <a href="#/wizard/check">{t("preferences.wizard.check_link")}</a>
        </div>
      </section>
    </>
  );
}

export function PreferencesPage({
  onAuthRequired,
  onWizardReopened,
}: {
  onAuthRequired: () => void;
  /** Called once the server has recorded that the wizard is open again. */
  onWizardReopened: () => void;
}) {
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [platform, setPlatform] = useState<string | null>(null);
  const [failure, setFailure] = useState<PreferencesFormProps["failure"]>(null);
  const [saving, setSaving] = useState<PreferencesFormProps["saving"]>(null);
  const [saved, setSaved] = useState<PreferencesFormProps["saved"]>(null);
  const [portDraft, setPortDraft] = useState("");
  const [lanWantsOn, setLanWantsOn] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [packages, setPackages] = useState<PackagesView | null>(null);
  const [updateSaving, setUpdateSaving] = useState(false);
  const [updateSaved, setUpdateSaved] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshResult, setRefreshResult] = useState<RefreshResult | null>(null);
  const [dataset, setDataset] = useState<SampleDatasetFileView | null>(null);
  const [datasetAsking, setDatasetAsking] = useState(false);
  const [datasetWorking, setDatasetWorking] = useState<PreferencesFormProps["datasetWorking"]>(null);
  const [datasetDone, setDatasetDone] = useState<PreferencesFormProps["datasetDone"]>(null);

  const fail = (section: Section, error: unknown) => {
    const failure = asApiFailure(error);
    if (failure.code === "auth.passphrase_required") onAuthRequired();
    setFailure({ section, error: failure });
  };

  const receive = (next: SettingsData) => {
    setSettings(next);
    setPortDraft(next.port === null ? "" : String(next.port));
  };

  useEffect(() => {
    let current = true;
    api<SettingsData>("GET", "/api/settings").then(
      (loaded) => {
        if (current) receive(loaded);
      },
      (error: unknown) => {
        if (current) fail("load", error);
      },
    );
    api<PackagesView>("GET", "/api/packages").then(
      (loaded) => {
        if (current) setPackages(loaded);
      },
      (error: unknown) => {
        if (current) fail("updates", error);
      },
    );
    api<LocalEngineView>("GET", "/api/local-engine").then(
      (loaded) => {
        if (current) setPlatform(loaded.platform);
      },
      (error: unknown) => {
        if (current) fail("lan", error);
      },
    );
    api<SampleDatasetFileView>("GET", "/api/sample/dataset").then(
      (loaded) => {
        if (current) setDataset(loaded);
      },
      (error: unknown) => {
        if (current) fail("dataset", error);
      },
    );
    return () => {
      current = false;
    };
    // The page loads once; the callbacks it uses are re-created on every render.
  }, []);

  const save = async (
    section: "port" | "lan",
    path: string,
    body: PortSettingRequest | LanSettingRequest,
    done: NonNullable<PreferencesFormProps["saved"]>,
  ) => {
    setSaving(section);
    setFailure(null);
    setSaved(null);
    try {
      receive(await api<SettingsData>("PUT", path, body));
      setSaved(done);
      if (section === "lan") {
        setPassphrase("");
        setLanWantsOn(false);
      }
    } catch (error) {
      fail(section, error);
    } finally {
      setSaving(null);
    }
  };

  const savePort = () => {
    const text = portDraft.trim();
    const port = text === "" ? null : Number(text);
    void save("port", "/api/settings/port", { port }, "port");
  };

  const saveUpdateCheck = async (value: UpdateCheck) => {
    setUpdateSaving(true);
    setUpdateSaved(false);
    setRefreshResult(null);
    setFailure(null);
    try {
      const body: UpdateCheckRequest = { value };
      await api<unknown>("PUT", "/api/settings/update-check", body);
      setPackages((current) => (current ? { ...current, updateCheck: value } : current));
      setUpdateSaved(true);
    } catch (error) {
      fail("updates", error);
    } finally {
      setUpdateSaving(false);
    }
  };

  const refresh = async () => {
    setRefreshing(true);
    setUpdateSaved(false);
    setRefreshResult(null);
    setFailure(null);
    try {
      const answer = await api<RefreshView>("POST", "/api/packages/refresh");
      setPackages(answer.view);
      setRefreshResult(answer.result);
    } catch (error) {
      fail("updates", error);
    } finally {
      setRefreshing(false);
    }
  };

  const changeDataset = async (work: "delete" | "import", done: "deleted" | "imported", send: () => Promise<SampleDatasetFileView>) => {
    setDatasetWorking(work);
    setDatasetAsking(false);
    setDatasetDone(null);
    setFailure(null);
    try {
      setDataset(await send());
      setDatasetDone(done);
    } catch (error) {
      fail("dataset", error);
    } finally {
      setDatasetWorking(null);
    }
  };

  const runWizard = async () => {
    setSaving("wizard");
    setFailure(null);
    setSaved(null);
    try {
      const body: WizardUpdateRequest = { completed: false };
      await api<WizardView>("PUT", "/api/wizard", body);
      onWizardReopened();
      window.location.hash = "#/wizard";
    } catch (error) {
      fail("wizard", error);
    } finally {
      setSaving(null);
    }
  };

  return (<div className="preferences">
    <PreferencesForm
      settings={settings}
      platform={platform}
      failure={failure}
      saving={saving}
      saved={saved}
      portDraft={portDraft}
      onPortDraftChange={setPortDraft}
      onSavePort={savePort}
      lanWantsOn={lanWantsOn}
      onLanWantsOnChange={(value) => {
        setLanWantsOn(value);
        setFailure(null);
        if (!value) setPassphrase("");
      }}
      passphrase={passphrase}
      onPassphraseChange={setPassphrase}
      onSaveLan={() => void save("lan", "/api/settings/lan", { enabled: true, passphrase }, "lan-on")}
      onTurnLanOff={() => void save("lan", "/api/settings/lan", { enabled: false }, "lan-off")}
      onRunWizard={() => void runWizard()}
      packages={packages}
      updateSaving={updateSaving}
      updateSaved={updateSaved}
      onUpdateCheckChange={(value) => void saveUpdateCheck(value)}
      refreshing={refreshing}
      refreshResult={refreshResult}
      onRefresh={() => void refresh()}
      dataset={dataset}
      datasetAsking={datasetAsking}
      datasetWorking={datasetWorking}
      datasetDone={datasetDone}
      onDatasetAskDelete={() => setDatasetAsking(true)}
      onDatasetKeep={() => setDatasetAsking(false)}
      onDatasetDelete={() => void changeDataset("delete", "deleted", () => api<SampleDatasetFileView>("DELETE", "/api/sample/dataset"))}
      onDatasetImport={(file) => void changeDataset("import", "imported", () => upload<SampleDatasetFileView>("/api/sample/dataset", file))}
    />
    <ClusterHosts onAuthRequired={onAuthRequired} />
    <ThemePreference />
    <BasemapSettings onAuthRequired={onAuthRequired} />
  </div>);
}
