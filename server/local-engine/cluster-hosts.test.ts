import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import type { ClusterHostsSettingView, LocalEngineView } from "../../shared/api-types.ts";
import { FakeFileServer } from "../../test-support/fake-file-server.ts";
import { FakeRuntime } from "../../test-support/fake-runtime.ts";
import { archiveFetch, buildNativeArchive, nativeRelease } from "../../test-support/native-archive.ts";
import { generateSigner, signedRelease, type TestSigner } from "../../test-support/signed-manifest.ts";
import { ACCEPTED_KEYS } from "../manifest/keys.ts";
import { spawnEngine, type SpawnEngine } from "../packages/native-package.ts";
import { CONTAINER_NAME } from "../packages/container-package.ts";
import { TaskClient } from "../task-api/task-client.ts";
import { eventually, openHarness, type Harness } from "../testing/harness.ts";

// The list of trusted cluster addresses, from the route that changes it to the engine that is started with it.

const NAME = "AIDM_ALLOWED_CLUSTER_HOSTS";
const FIRST = "first.example.com:3000";
const SECOND = "second.example.com:3000";

let fake: FakeFileServer;
let signer: TestSigner;
let sequence = 0;
const open: Harness[] = [];
const folders: string[] = [];
let inherited: string | undefined;

beforeEach(async () => {
  fake = new FakeFileServer();
  await fake.start();
  signer = await generateSigner();
  sequence = 0;
  // aidm-ui itself was started with a list. No engine may ever see it.
  inherited = process.env[NAME];
  process.env[NAME] = "inherited.example.com:3000";
});

afterEach(async () => {
  for (const harness of open.splice(0)) await harness.stop();
  await fake.stop();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  if (inherited === undefined) delete process.env[NAME];
  else process.env[NAME] = inherited;
});

function keptFolder(): string {
  const folder = mkdtempSync(join(os.tmpdir(), "aidm-ui-cluster-"));
  folders.push(folder);
  return folder;
}

/** What each native start was given as the list. */
function recordingSpawn() {
  const lists: Array<string | undefined> = [];
  const spawn: SpawnEngine = (argv, options) => {
    lists.push(options.env[NAME]);
    return spawnEngine(argv, options);
  };
  return { lists, spawn };
}

function openNative(spawn: SpawnEngine, dataFolder = keptFolder(), clientFor?: NonNullable<Parameters<typeof openHarness>[0]>["clientFor"]): Harness {
  const h = openHarness({
    ...(clientFor === undefined ? {} : { clientFor }),
    enginePollMs: 50,
    runtimes: {},
    dataFolder,
    updateReadyTimeoutMs: 3000,
    manifest: { releasesUrl: fake.url("/releases"), keys: [signer.key, ...ACCEPTED_KEYS], fetch: (url, init) => fetch(url, init) },
    native: { spawn, fetch: archiveFetch((path) => fake.url(path)) },
  });
  open.push(h);
  return h;
}

async function close(h: Harness, options?: { leaveEngines?: boolean }): Promise<void> {
  open.splice(open.indexOf(h), 1);
  await h.stop(options);
}

/** Publishes a release of the native package and lets aidm-ui find it, as the operator's check does. */
async function offer(h: Harness, version: string): Promise<void> {
  const archive = await buildNativeArchive({ version });
  const { bytes, signature } = await signedRelease(signer, nativeRelease(archive, ++sequence));
  fake.files.set(archive.path, archive.bytes);
  fake.files.set(`/releases/download/v${version}/manifest.json`, bytes);
  fake.files.set(`/releases/download/v${version}/manifest.json.sig`, signature);
  fake.redirects.set("/releases/latest/download/manifest.json", `/releases/download/v${version}/manifest.json`);
  expect(((await (await send(h, "POST", "/api/packages/refresh")).json()) as { result: { ok: boolean } }).result.ok).toBe(true);
}

const send = (h: Harness, method: string, path: string, body?: unknown) =>
  fetch(`${h.base}${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const localView = async (h: Harness) => (await (await send(h, "GET", "/api/local-engine")).json()) as LocalEngineView;
const list = async (h: Harness) => (await (await send(h, "GET", "/api/settings/cluster-hosts")).json()) as ClusterHostsSettingView;

async function change(h: Harness, method: "POST" | "DELETE", host: string): Promise<ClusterHostsSettingView> {
  const response = await send(h, method, "/api/settings/cluster-hosts", { host });
  expect(response.status).toBe(200);
  return (await response.json()) as ClusterHostsSettingView;
}

async function untilVersion(h: Harness, version: string): Promise<void> {
  await eventually(async () => {
    const view = await localView(h);
    return view.state === "ready" && view.installed?.packageVersion === version && view.update.applying === null;
  }, 8000);
}

async function install(h: Harness, version: string): Promise<void> {
  await offer(h, version);
  expect((await send(h, "POST", "/api/local-engine/install")).status).toBe(202);
  await untilVersion(h, version);
}

async function restart(h: Harness): Promise<void> {
  expect((await send(h, "PUT", "/api/local-engine/enabled", { enabled: false })).status).toBe(200);
  expect((await send(h, "PUT", "/api/local-engine/enabled", { enabled: true })).status).toBe(200);
}

test("additions and removals wait for the next start, which is never forced, and the running list stays known when aidm-ui starts again", async () => {
  const { lists, spawn } = recordingSpawn();
  const folder = keptFolder();
  const h = openNative(spawn, folder);
  expect(await list(h)).toEqual({ saved: [], applied: null, engine: "not_running", editable: true });
  await install(h, "2.9.0");
  expect(lists).toEqual([""]);
  expect(await list(h)).toEqual({ saved: [], applied: [], engine: "running", editable: true });

  // Saved, and the running engine still has the list it was started with.
  await change(h, "POST", FIRST);
  expect(await change(h, "POST", SECOND)).toEqual({ saved: [FIRST, SECOND], applied: [], engine: "running", editable: true });
  expect(lists).toHaveLength(1);
  await restart(h);
  expect(lists).toEqual(["", `${FIRST},${SECOND}`]);
  expect(await list(h)).toEqual({ saved: [FIRST, SECOND], applied: [FIRST, SECOND], engine: "running", editable: true });

  // A removal is not in effect before the next start either, and the view says so also after aidm-ui itself started again.
  expect((await change(h, "DELETE", FIRST)).applied).toEqual([FIRST, SECOND]);
  await close(h, { leaveEngines: true });
  const again = openNative(spawn, folder);
  await untilVersion(again, "2.9.0");
  expect(lists).toHaveLength(2);
  expect(await list(again)).toEqual({ saved: [SECOND], applied: [FIRST, SECOND], engine: "running", editable: true });
  expect((await localView(again)).clusterHosts).toEqual({ saved: [SECOND], applied: [FIRST, SECOND], engine: "running" });
  // What the engine was started with is not part of its limits.
  expect(Object.keys((await localView(again)).caps.applied ?? {}).sort()).toEqual(["cpus", "memoryBytes"]);

  await change(again, "DELETE", SECOND);
  await restart(again);
  expect(lists.at(-1)).toBe("");
  expect(await list(again)).toMatchObject({ saved: [], applied: [] });
  await send(again, "PUT", "/api/local-engine/enabled", { enabled: false });
  expect(await list(again)).toMatchObject({ saved: [], applied: null, engine: "not_running" });
}, 30_000);

test("an engine that an earlier aidm-ui started is not said to use any list, until it is started again", async () => {
  const { spawn } = recordingSpawn();
  const h = openNative(spawn);
  await install(h, "2.9.0");
  await change(h, "POST", FIRST);
  // What an aidm-ui from before the list has recorded.
  h.settings.set("local.applied", { memoryBytes: null, cpus: null });
  expect(await list(h)).toMatchObject({ saved: [FIRST], applied: null, engine: "running" });
  await restart(h);
  expect(await list(h)).toMatchObject({ saved: [FIRST], applied: [FIRST], engine: "running" });
}, 30_000);

test("an update and the way back keep the list and start each version with it, and an engine from before the list is said to ignore it", async () => {
  const { lists, spawn } = recordingSpawn();
  const h = openNative(spawn);
  await install(h, "2.8.0");
  await change(h, "POST", FIRST);
  expect(await list(h)).toMatchObject({ saved: [FIRST], applied: null, engine: "ignores_list" });

  await offer(h, "2.9.0");
  await eventually(async () => (await localView(h)).update.available?.packageVersion === "2.9.0");
  expect((await send(h, "POST", "/api/local-engine/update")).status).toBe(202);
  await untilVersion(h, "2.9.0");
  expect(lists).toEqual(["", FIRST]);
  expect(await list(h)).toMatchObject({ saved: [FIRST], applied: [FIRST], engine: "running" });

  expect((await send(h, "POST", "/api/local-engine/rollback")).status).toBe(202);
  await untilVersion(h, "2.8.0");
  expect(lists).toEqual(["", FIRST, FIRST]);
  expect(await list(h)).toMatchObject({ saved: [FIRST], applied: null, engine: "ignores_list" });
}, 30_000);

test("while the engine changes version, the list is judged by the version that was started and not by the one on record", async () => {
  const { lists, spawn } = recordingSpawn();
  // The answers of this version are held back, so a change to it cannot end.
  let heldBack: string | null = null;
  const h = openNative(spawn, keptFolder(), (endpoint, options) =>
    new TaskClient(endpoint, {
      ...options,
      fetch: (async (input: string, init?: RequestInit) => {
        const response = await fetch(input, init);
        if (heldBack !== null && (await response.clone().text()).includes(`"${heldBack}"`)) throw new Error("no answer");
        return response;
      }) as unknown as typeof fetch,
    }));
  await install(h, "2.8.0");
  await change(h, "POST", FIRST);
  await offer(h, "2.9.0");
  await eventually(async () => (await localView(h)).update.available?.packageVersion === "2.9.0");

  /** Starts a change of version and reads what the page would show once the new engine runs and has not answered. */
  const during = async (action: "update" | "rollback", to: string, starts: number, recorded: string) => {
    heldBack = to;
    expect((await send(h, "POST", `/api/local-engine/${action}`)).status).toBe(202);
    await eventually(async () => lists.length === starts && h.settings.get("local.applied") !== null);
    const [shown, view] = [await list(h), await localView(h)];
    expect(view.installed?.packageVersion).toBe(recorded);
    expect(view.update.applying).not.toBeNull();
    expect(view.clusterHosts).toEqual({ saved: shown.saved, applied: shown.applied, engine: shown.engine });
    heldBack = null;
    return shown;
  };
  expect(await during("update", "2.9.0", 2, "2.8.0")).toMatchObject({ saved: [FIRST], applied: [FIRST], engine: "running" });
  await untilVersion(h, "2.9.0");
  // 2.8.0 runs, and it can send photos to any cluster address a run names.
  expect(await during("rollback", "2.8.0", 3, "2.9.0")).toMatchObject({ saved: [FIRST], applied: null, engine: "ignores_list" });
  await untilVersion(h, "2.8.0");
  expect(await list(h)).toMatchObject({ saved: [FIRST], applied: null, engine: "ignores_list" });
}, 30_000);

test("a container gets the saved list too, and settings kept for runs add nothing to it", async () => {
  const podman = new FakeRuntime();
  const h = openHarness({ enginePollMs: 50, runtimes: { podman } });
  open.push(h);
  await change(h, "POST", FIRST);
  const saved = await send(h, "POST", "/api/presets", { preset: "Cluster", engineVersion: null, options: [{ name: "sm-cluster", value: `http://${SECOND}` }] });
  expect(saved.status).toBe(201);
  expect((await send(h, "POST", "/api/local-engine/install")).status).toBe(202);
  await eventually(async () => (await localView(h)).state === "ready");
  // Brought back after a crash, it has the list again.
  await podman.kill(CONTAINER_NAME);
  await eventually(async () => podman.starts.length === 2 && (await localView(h)).state === "ready", 8000);
  for (const { argv } of podman.starts) expect(argv.filter((flag) => flag.startsWith(NAME))).toEqual([`${NAME}=${FIRST}`]);
  expect((await list(h)).saved).toEqual([FIRST]);
}, 30_000);
