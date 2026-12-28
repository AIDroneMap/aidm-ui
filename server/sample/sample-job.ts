import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { open } from "node:fs/promises";
import { join, basename, dirname } from "node:path";
import type { ApiError } from "../../shared/api-error.ts";
import type {
  EngineView,
  ReferenceTimeView,
  RunView,
  SampleDatasetFileView,
  SampleEngineOffer,
  SampleView,
} from "../../shared/api-types.ts";
import { downloadVerified, sizeOf } from "../downloads/downloader.ts";
import { speedMeter } from "../downloads/speed.ts";
import type { EngineMonitor } from "../engines/engine-monitor.ts";
import type { EngineStore } from "../engines/engine-store.ts";
import { freeBytes as defaultFreeBytes, type FreeBytes } from "../machine/disk.ts";
import { SAMPLE_JOB_PEAK_MEMORY } from "../machine/thresholds.ts";
import { isFinished } from "../runs/run-state.ts";
import type { RunStore } from "../runs/run-store.ts";
import type { RunTracker } from "../runs/run-tracker.ts";
import type { UnreachableLines } from "../task-api/unreachable-lines.ts";
import { isTaskNotFound, TaskClient, type EngineEndpoint, type TaskApiFailure } from "../task-api/task-client.ts";
import type { SampleDatasetEntry } from "./sample-dataset.ts";
import { readStoredZip, type ZipEntry } from "./stored-zip.ts";

export type SampleOutcome =
  | { ok: true; run: RunView }
  | { ok: false; status: number; error: ApiError };

export type DatasetOutcome =
  | { ok: true; dataset: SampleDatasetFileView }
  | { ok: false; status: number; error: ApiError };

export interface SampleJobDeps {
  canUseLocalEngine?: () => boolean;
  dataset: SampleDatasetEntry;
  dataFolder: string;
  runs: RunStore;
  tracker: RunTracker;
  engines: EngineMonitor;
  engineStore: EngineStore;
  /** process.arch of this computer, for choosing the measured reference time. */
  architecture: string;
  log: (line: string) => void;
  fetch?: typeof fetch;
  freeBytes?: FreeBytes;
  clientFor?: (endpoint: EngineEndpoint) => TaskClient;
  /** The "Could not reach" lines, shared with the other clients of each engine. */
  unreachable?: UnreachableLines;
  /** The memory the local engine has, or null for no cap. Without it the local engine counts like a remote one. */
  localMemoryCap?: () => number | null;
}

/** How often the page hears about download and upload progress. */
const PROGRESS_INTERVAL_MS = 150;
const SAMPLE_PROJECT = "sample";

/**
 * The memory cap of an engine: what the sample job may count on. A remote
 * engine has no cap we know of, so it is the total memory it reports. The
 * local engine has the cap the manager gave it; when that is no cap at all
 * (the runtime could not enforce one) it is the total memory as well.
 */
export function engineMemoryCap(engine: EngineView, localCap?: () => number | null): number | null {
  const reported = engine.info?.totalMemory ?? null;
  if (engine.kind !== "local" || localCap === undefined) return reported;
  return localCap() ?? reported;
}

/** One sample run that is being prepared here: downloading, then uploading. */
interface Preparing {
  abort: AbortController;
  done: Promise<void>;
  /** Set when a cancel came after the engine had the task and the engine would not stop it. The cancel route answers with it. */
  cancelFailure: ApiError | null;
}

function referenceFor(dataset: SampleDatasetEntry, architecture: string): ReferenceTimeView | null {
  const entry = dataset.referenceTimes.find((candidate) => candidate.architecture === architecture);
  if (entry === undefined) return null;
  return {
    architecture: entry.architecture === "x64" ? "x86-64" : "arm64",
    seconds: entry.seconds,
    cores: entry.cores,
    memoryGiB: entry.memoryGiB,
  };
}

/** Why a create, upload or commit call failed, for the run. */
function problemForFailure(failure: TaskApiFailure): ApiError {
  return failure.kind === "engine_error"
    ? { code: "run.engine_refused", data: { message: failure.message } }
    : { code: "run.upload_failed", data: {} };
}

/** Why a cancel call failed, for the answer to the operator. */
function cancelFailureError(failure: TaskApiFailure): ApiError {
  if (failure.kind === "engine_error") return { code: "engine.error", data: { message: failure.message } };
  return { code: failure.kind === "unreachable" ? "engine.unreachable" : "engine.bad_response", data: {} };
}

/** The sample job: download the pinned dataset, send its images to an engine, and hand the run to the tracker. */
export class SampleJob {
  private readonly preparing = new Map<number, Preparing>();
  /** True while an imported zip is being written and checked. */
  private importing = false;
  private readonly clientFor: (endpoint: EngineEndpoint) => TaskClient;
  private readonly freeBytes: FreeBytes;

  constructor(private readonly deps: SampleJobDeps) {
    this.clientFor = deps.clientFor ?? ((endpoint) => new TaskClient(endpoint, { log: deps.log, unreachable: deps.unreachable }));
    this.freeBytes = deps.freeBytes ?? defaultFreeBytes;
  }

  view(): SampleView {
    const { dataset } = this.deps;
    const projectId = this.projectId();
    const latest = projectId === null ? null : this.deps.runs.latestForProject(projectId);
    return {
      dataset: {
        name: dataset.name,
        licence: dataset.licence,
        licenceUrl: dataset.licenceUrl,
        attribution: dataset.attribution,
        imageCount: dataset.imageCount,
        size: dataset.size,
      },
      reference: referenceFor(dataset, this.deps.architecture),
      peakMemory: SAMPLE_JOB_PEAK_MEMORY,
      engines: this.deps.engines.views().map((engine) => this.offerFor(engine)),
      run: latest === null ? null : this.deps.tracker.view(latest.id),
    };
  }

  async start(engineId: number): Promise<SampleOutcome> {
    const offer = this.view().engines.find((candidate) => candidate.engineId === engineId);
    if (offer === undefined) return { ok: false, status: 404, error: { code: "engine.not_found", data: {} } };
    if (!offer.offered) {
      return { ok: false, status: 409, error: offer.reason ?? { code: "sample.engine_not_usable", data: {} } };
    }
    if (this.deps.engineStore.get(engineId)?.kind === "local" && this.deps.canUseLocalEngine?.() === false) return { ok: false, status: 409, error: { code: "local.busy", data: {} } };
    const projectId = this.projectId();
    if (projectId === null) throw new Error("The built-in sample project is missing.");
    const latest = this.deps.runs.latestForProject(projectId);
    if (latest !== null && !isFinished(latest.state)) {
      return { ok: false, status: 409, error: { code: "sample.already_running", data: {} } };
    }
    if (this.importing) return { ok: false, status: 409, error: { code: "sample.dataset_in_use", data: {} } };

    const run = this.deps.runs.create({ projectId, engineId, options: this.deps.dataset.options, name: "run.sample_name", preset: "map-with-heights", wayIn: "upload", sample: true });
    const preparing: Preparing = { abort: new AbortController(), done: Promise.resolve(), cancelFailure: null };
    this.deps.tracker.update(run.id, {
      step: "download",
      download: { received: 0, total: this.deps.dataset.size, speed: null, retries: 0, lastRetry: null },
    });
    preparing.done = this.prepare(run.id, engineId, preparing).catch((error: unknown) => {
      this.deps.log(`Run ${run.id} failed: ${error instanceof Error ? error.message : String(error)}`);
      this.finish(run.id, { state: "failed", problem: { code: "server.internal_error", data: {} } });
    });
    this.preparing.set(run.id, preparing);
    void preparing.done.finally(() => this.preparing.delete(run.id));
    return { ok: true, run: this.deps.tracker.view(run.id) as RunView };
  }

  async cancel(runId: number): Promise<SampleOutcome> {
    const run = this.deps.runs.get(runId);
    if (run === null) return { ok: false, status: 404, error: { code: "run.not_found", data: {} } };
    if (isFinished(run.state)) return notCancellable();

    const preparing = this.preparing.get(runId);
    if (preparing !== undefined) {
      // The work stops at its next step and ends the run itself, so only one place decides how it ends.
      preparing.abort.abort();
      await preparing.done;
      if (preparing.cancelFailure !== null) return { ok: false, status: 502, error: preparing.cancelFailure };
      return { ok: true, run: this.deps.tracker.view(runId) as RunView };
    }

    if (run.taskUuid !== null) {
      const engine = run.engineId === null ? null : this.deps.engineStore.get(run.engineId);
      // An engine that was removed cannot be asked, and nothing will ever tell this run more.
      if (engine === null) return this.endWithoutEngine(runId);
      const result = await this.clientFor({ address: engine.address, token: engine.token }).cancelTask(run.taskUuid);
      // The engine may have finished the run while the cancel was on its way, and a finished run never changes.
      const now = this.deps.runs.get(runId);
      // A poll may also have seen the cancel first, and then the run ended as the operator asked.
      if (now?.state === "cancelled") return { ok: true, run: this.deps.tracker.view(runId) as RunView };
      if (now === null || isFinished(now.state)) return notCancellable();
      // An engine that no longer knows the task has nothing to stop.
      if (!result.ok && !isTaskNotFound(result.failure)) {
        if (result.failure.kind === "unreachable") return this.endWithoutEngine(runId);
        return { ok: false, status: 502, error: cancelFailureError(result.failure) };
      }
    }
    this.finish(runId, { state: "cancelled", problem: null });
    return { ok: true, run: this.deps.tracker.view(runId) as RunView };
  }

  /** Stops the work in progress and waits until it has ended, so nothing touches the database afterwards. */
  async stop(): Promise<void> {
    const all = [...this.preparing.values()];
    for (const preparing of all) preparing.abort.abort();
    await Promise.all(all.map((preparing) => preparing.done));
  }

  /** The zip of the sample photos that the data folder keeps. */
  datasetFile(): SampleDatasetFileView {
    const path = this.zipPath();
    const present = existsSync(path);
    return { present, size: present ? sizeOf(path) : null, fileName: this.deps.dataset.fileName };
  }

  /**
   * Deletes the kept zip, only because the operator asked. Nothing else
   * ever does (see zipPath). Refused while a run is downloading or sending
   * it, or while an import is writing it.
   */
  deleteDatasetFile(): DatasetOutcome {
    if (this.datasetBusy()) return { ok: false, status: 409, error: { code: "sample.dataset_in_use", data: {} } };
    rmSync(this.zipPath(), { force: true });
    return { ok: true, dataset: this.datasetFile() };
  }

  /**
   * Takes the zip from the operator instead of the download, for a copy made
   * on another computer. The body is written to a temporary file next to the
   * kept zip while its SHA-256 is computed, so it is never held in memory. A
   * body that is not exactly the pinned size, or whose SHA-256 is not the
   * pinned one, is deleted and refused. Only a checked zip gets the name.
   */
  async importDatasetFile(body: ReadableStream<Uint8Array> | null, declaredLength: number | null): Promise<DatasetOutcome> {
    const { dataset } = this.deps;
    const wrongSize = (found?: number): DatasetOutcome => ({
      ok: false,
      status: 400,
      error: { code: "sample.import_wrong_size", data: found === undefined ? { size: dataset.size } : { size: dataset.size, found } },
    });
    if (this.datasetBusy()) return { ok: false, status: 409, error: { code: "sample.dataset_in_use", data: {} } };
    if (body === null) return wrongSize(0);
    if (declaredLength !== null && declaredLength !== dataset.size) return wrongSize(declaredLength);

    const path = this.zipPath();
    mkdirSync(dirname(path), { recursive: true });
    const free = this.freeBytes(dirname(path));
    if (free < dataset.size) {
      return { ok: false, status: 507, error: { code: "download.not_enough_space", data: { needed: dataset.size, free } } };
    }

    this.importing = true;
    const temporary = `${path}.import`;
    rmSync(temporary, { force: true });
    try {
      const hasher = new Bun.CryptoHasher("sha256");
      const file = await open(temporary, "w");
      let received = 0;
      try {
        for await (const chunk of body) {
          received += chunk.byteLength;
          // More than the pinned size can only be the wrong file. Stop before it fills the disk.
          if (received > dataset.size) return wrongSize(received);
          hasher.update(chunk);
          await file.write(chunk);
        }
      } finally {
        await file.close();
      }
      if (received !== dataset.size) return wrongSize(received);
      if (hasher.digest("hex") !== dataset.sha256) {
        this.deps.log(`Import of ${dataset.fileName}: check failed, the SHA-256 is not the pinned one. The file was discarded.`);
        return { ok: false, status: 400, error: { code: "sample.import_mismatch", data: {} } };
      }
      renameSync(temporary, path);
      this.deps.log(`Import of ${dataset.fileName}: checked and kept, ${received} bytes`);
      return { ok: true, dataset: this.datasetFile() };
    } finally {
      rmSync(temporary, { force: true });
      this.importing = false;
    }
  }

  /**
   * Where the sample photos are kept, and the rule that keeps them.
   *
   * The zip is stored once at <data>/downloads/<fileName> and reused whenever
   * its SHA-256 is the pinned one. It is not downloaded again for a new run, a
   * run on another engine, a run after a cancel or a failure, a restart of
   * aidm-ui or an update of the engine. Nothing in aidm-ui removes it except
   * the operator's delete in the settings, and a file whose SHA-256 is not the
   * pinned one, which is not the dataset and is replaced by a new download.
   * A download is written to "<name>.part" and an import to "<name>.import",
   * and each gets the final name only after its SHA-256 has been checked.
   */
  private zipPath(): string {
    return join(this.deps.dataFolder, "downloads", this.deps.dataset.fileName);
  }

  /** True while a run is downloading or sending the zip, or an import is writing it. */
  private datasetBusy(): boolean {
    return this.importing || this.preparing.size > 0;
  }

  private projectId(): number | null {
    return this.deps.runs.builtinProjectId(SAMPLE_PROJECT);
  }

  private offerFor(engine: EngineView): SampleEngineOffer {
    const memoryCap = engineMemoryCap(engine, this.deps.localMemoryCap);
    const base = { engineId: engine.id, engineName: engine.name, local: engine.kind === "local", memoryCap };
    if (!this.deps.engines.isUsable(engine.id)) {
      return { ...base, offered: false, reason: { code: "sample.engine_not_usable", data: {} } };
    }
    if (memoryCap === null) return { ...base, offered: false, reason: { code: "sample.memory_unknown", data: {} } };
    if (memoryCap <= SAMPLE_JOB_PEAK_MEMORY) {
      return {
        ...base,
        offered: false,
        reason: { code: "sample.memory_below_peak", data: { cap: memoryCap, peak: SAMPLE_JOB_PEAK_MEMORY } },
      };
    }
    return { ...base, offered: true, reason: null };
  }

  /** The engine cannot be reached, so the run ends here. The engine may still do the work. */
  private endWithoutEngine(runId: number): SampleOutcome {
    this.finish(runId, { state: "cancelled", problem: { code: "run.cancelled_without_engine", data: {} } });
    return { ok: true, run: this.deps.tracker.view(runId) as RunView };
  }

  /** Ends a run, unless it has already ended: a finished run never changes. */
  private finish(runId: number, end: { state: "failed" | "cancelled"; problem: ApiError | null }): void {
    const run = this.deps.runs.get(runId);
    if (run === null || isFinished(run.state)) return;
    this.deps.tracker.update(runId, end);
  }

  /** Best effort: the engine task of a run that did not get through is removed so it does not stay behind. */
  private async removeTask(client: TaskClient, runId: number, uuid: string): Promise<void> {
    const failed = () => this.deps.log(`Run ${runId}: the engine task could not be removed.`);
    try {
      const removed = await client.removeTask(uuid);
      if (!removed.ok) failed();
    } catch {
      failed();
    }
  }

  /** Download, check, upload and commit. Ends by handing the run to the tracker or by finishing it. */
  private async prepare(runId: number, engineId: number, preparing: Preparing): Promise<void> {
    const { dataset, tracker } = this.deps;
    const { signal } = preparing.abort;
    // The zip is kept and reused; see zipPath for the rule.
    const zipPath = this.zipPath();

    let lastShown = 0;
    let lastReceived = 0;
    let retries = 0;
    let lastRetry: ApiError | null = null;
    const speed = speedMeter();
    const showDownload = (received: number, total: number) =>
      tracker.update(runId, { download: { received, total, speed: speed(received), retries, lastRetry } });
    const downloaded = await downloadVerified(
      { url: dataset.url, size: dataset.size, sha256: dataset.sha256, path: zipPath },
      {
        fetch: this.deps.fetch,
        log: this.deps.log,
        label: `sample dataset ${dataset.fileName}`,
        signal,
        freeBytes: this.freeBytes,
        onProgress: (received, total) => {
          lastReceived = received;
          const now = Date.now();
          if (received < total && now - lastShown < PROGRESS_INTERVAL_MS) return;
          lastShown = now;
          showDownload(received, total);
        },
        onRetry: (reason) => {
          retries++;
          lastRetry = reason;
          showDownload(lastReceived, dataset.size);
        },
      },
    );
    if (!downloaded.ok) {
      if (downloaded.error.code === "download.cancelled" || signal.aborted) {
        return this.finish(runId, { state: "cancelled", problem: null });
      }
      return this.finish(runId, { state: "failed", problem: downloaded.error });
    }
    if (signal.aborted) return this.finish(runId, { state: "cancelled", problem: null });

    let images: ZipEntry[];
    try {
      const entries = await readStoredZip(zipPath);
      images = entries.filter((entry) => /\.jpe?g$/i.test(entry.name));
    } catch (error) {
      this.deps.log(`Run ${runId}: the dataset file cannot be read: ${error instanceof Error ? error.message : String(error)}`);
      images = [];
    }
    if (images.length !== dataset.imageCount) {
      return this.finish(runId, {
        state: "failed",
        problem: { code: "sample.dataset_invalid", data: { expected: dataset.imageCount, found: images.length } },
      });
    }

    const engine = this.deps.engineStore.get(engineId);
    if (engine === null) return this.finish(runId, { state: "failed", problem: { code: "run.upload_failed", data: {} } });
    const client = this.clientFor({ address: engine.address, token: engine.token });

    const created = await client.createTask("Sample job", dataset.options, signal);
    if (!created.ok) {
      if (signal.aborted) return this.finish(runId, { state: "cancelled", problem: null });
      return this.finish(runId, { state: "failed", problem: problemForFailure(created.failure) });
    }
    const { uuid } = created.value;
    try {
      tracker.update(runId, {
        taskUuid: uuid,
        state: "uploading",
        step: "upload",
        download: null,
        upload: { done: 0, total: images.length },
      });
      await this.sendImages(runId, client, uuid, images, zipPath, preparing);
    } catch (error) {
      // Whatever went wrong, the engine must not keep a task that no run will ever follow.
      await this.removeTask(client, runId, uuid);
      throw error;
    }
  }

  /** Upload every image, commit, and hand the run to the tracker. The task exists on the engine already. */
  private async sendImages(
    runId: number,
    client: TaskClient,
    uuid: string,
    images: ZipEntry[],
    zipPath: string,
    preparing: Preparing,
  ): Promise<void> {
    const { tracker } = this.deps;
    const { signal } = preparing.abort;

    const stopTask = async (end: { state: "failed" | "cancelled"; problem: ApiError | null }) => {
      await this.removeTask(client, runId, uuid);
      this.finish(runId, end);
    };

    let shown = 0;
    for (const [index, image] of images.entries()) {
      if (signal.aborted) return stopTask({ state: "cancelled", problem: null });
      const data = Bun.file(zipPath).slice(image.offset, image.offset + image.size);
      const sent = await client.uploadImage(uuid, basename(image.name), data, signal);
      if (signal.aborted) return stopTask({ state: "cancelled", problem: null });
      if (!sent.ok) return stopTask({ state: "failed", problem: problemForFailure(sent.failure) });
      const now = Date.now();
      if (index + 1 === images.length || now - shown >= PROGRESS_INTERVAL_MS) {
        shown = now;
        tracker.update(runId, { upload: { done: index + 1, total: images.length } });
      }
    }

    const committed = await client.commitTask(uuid, signal);
    if (!committed.ok) {
      // A commit cut short by a cancel may have reached the engine, and removing the task is right either way.
      if (signal.aborted) return stopTask({ state: "cancelled", problem: null });
      return stopTask({ state: "failed", problem: problemForFailure(committed.failure) });
    }
    if (signal.aborted) {
      // The engine has the task now, so it is cancelled rather than removed. No signal here: it is already aborted.
      const cancelled = await client.cancelTask(uuid);
      if (cancelled.ok || isTaskNotFound(cancelled.failure)) {
        return this.finish(runId, { state: "cancelled", problem: null });
      }
      // The engine did not stop the task, so it may still run. The run goes on being followed and the cancel route says why.
      preparing.cancelFailure = cancelFailureError(cancelled.failure);
    }
    // No await between the commit and the hand-over, so a cancel arriving now finds a run the tracker follows.
    this.preparing.delete(runId);
    tracker.update(runId, { state: "queued", step: null, upload: null });
    tracker.follow(runId);
  }
}

function notCancellable(): SampleOutcome {
  return { ok: false, status: 409, error: { code: "run.not_cancellable", data: {} } };
}
