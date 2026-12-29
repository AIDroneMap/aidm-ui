import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import type { ApiError } from "../../shared/api-error.ts";
import type { GpuView, LocalEngineView, PackagesView, RefreshView, VariantId } from "../../shared/api-types.ts";
import { base64ToBytes, bytesToBase64 } from "../../shared/base64.ts";
import { FakeRuntime } from "../../test-support/fake-runtime.ts";
import {
  linuxInputs,
  macInputs,
  nvidiaQueryRule,
  recordedMachine,
  windowsInputs,
  type MachineInputs,
} from "../../test-support/recorded-machine.ts";
import { ScriptedRunner, recorded, type ScriptedRule } from "../../test-support/scripted-runner.ts";
import { BUILTIN_SEQUENCE, generateSigner, sampleManifest, signedRelease } from "../../test-support/signed-manifest.ts";
import { NVIDIA_QUERY_ARGV, NVIDIA_TOOLKIT_GUIDE_URL } from "../machine/gpu.ts";
import type { InstalledPackage } from "../settings/settings.ts";
import { eventually, openHarness, type Harness } from "../testing/harness.ts";
import legacy from "./builtin/2.5.0.json";
import older from "./builtin/2.7.0.json";
import former from "./builtin/2.9.0.json";
import current from "./builtin/2.9.1.json";
import { ACCEPTED_KEYS } from "./keys.ts";
import type { ManifestVariant } from "./schema.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A harness whose release requests are recorded and all fail, as on a computer that never looked for a release. */
function open(options: Parameters<typeof openHarness>[0] = {}): { h: Harness; requests: string[] } {
  const requests: string[] = [];
  const h = openHarness({
    enginePollMs: 50,
    ...options,
    manifest: {
      fetch: async (url) => {
        requests.push(url);
        throw new Error("No release lookup was requested by the operator");
      },
      ...options.manifest,
    },
  });
  cleanups.push(() => h.stop());
  return { h, requests };
}

const send = (h: Harness, method: string, path: string) => fetch(`${h.base}${path}`, { method });
const packages = async (h: Harness) => (await (await send(h, "GET", "/api/packages")).json()) as PackagesView;
const localView = async (h: Harness) => (await (await send(h, "GET", "/api/local-engine")).json()) as LocalEngineView;

// Setup offers the published 2.9.1 package for this computer, and asks no release server for it.

const NO_CARD: GpuView = { state: "not_used", reason: null, guideUrl: null };
const NOT_CHECKED: GpuView = { state: "not_checked", reason: null, guideUrl: null };
const USED: GpuView = { state: "used", reason: null, guideUrl: null };
const FORCED: GpuView = { state: "not_used", reason: { code: "gpu.forced_cpu", data: {} }, guideUrl: null };

const LINUX_CARD: ScriptedRule = { argv: ["nvidia-smi", "-L"], result: recorded("nvidia", "smi-l") };
const LINUX_PASSTHROUGH: ScriptedRule = { argv: ["nvidia-ctk", "cdi", "list"], result: recorded("nvidia-ctk", "cdi-list") };
const LINUX_NO_PASSTHROUGH: ScriptedRule = { argv: ["nvidia-ctk", "cdi", "list"], result: recorded("nvidia-ctk", "cdi-list-none") };
const windowsDriver = (version: string): ScriptedRule => ({
  argv: NVIDIA_QUERY_ARGV,
  result: { exitCode: 0, stdout: `NVIDIA GeForce RTX 4070, ${version}\n`, stderr: "" },
});

interface Setup {
  name: string;
  machine: MachineInputs;
  /** What answers the graphics card checks on Linux. */
  gpuRules?: ScriptedRule[];
  forceCpu?: boolean;
  variant: VariantId;
  processorSize?: number;
  gpu: GpuView;
}

const setups: Setup[] = [
  { name: "Linux x64 without a graphics card", machine: linuxInputs(), variant: "linux-amd64-cpu", gpu: NO_CARD },
  { name: "Linux arm64", machine: linuxInputs({ arch: "arm64" }), variant: "linux-arm64-cpu", gpu: NOT_CHECKED },
  {
    name: "Linux x64 with a graphics card",
    machine: linuxInputs(),
    gpuRules: [LINUX_CARD, LINUX_PASSTHROUGH],
    variant: "linux-amd64-gpu",
    processorSize: 580956015,
    gpu: USED,
  },
  {
    name: "Linux x64 with a graphics card the container tool cannot pass on",
    machine: linuxInputs(),
    gpuRules: [LINUX_CARD, LINUX_NO_PASSTHROUGH],
    variant: "linux-amd64-cpu",
    gpu: {
      state: "not_used",
      reason: { code: "gpu.no_passthrough", data: { runtime: "podman", guideUrl: NVIDIA_TOOLKIT_GUIDE_URL } },
      guideUrl: NVIDIA_TOOLKIT_GUIDE_URL,
    },
  },
  {
    name: "Linux x64 with a graphics card and the processor-only choice",
    machine: linuxInputs(),
    gpuRules: [LINUX_CARD, LINUX_PASSTHROUGH],
    forceCpu: true,
    variant: "linux-amd64-cpu",
    gpu: FORCED,
  },
  { name: "Apple silicon", machine: macInputs("26"), variant: "linux-arm64-cpu", gpu: NOT_CHECKED },
  { name: "Windows without a graphics card", machine: windowsInputs(), variant: "windows-x64", gpu: NO_CARD },
  {
    name: "Windows with a driver at the floor",
    machine: windowsInputs({ rules: [windowsDriver("576.57")] }),
    variant: "windows-x64-cuda",
    gpu: USED,
  },
  {
    name: "Windows with a driver above the floor",
    machine: windowsInputs({ rules: [nvidiaQueryRule("smi-query")] }),
    variant: "windows-x64-cuda",
    gpu: USED,
  },
  {
    name: "Windows with a driver just below the floor",
    machine: windowsInputs({ rules: [windowsDriver("576.56")] }),
    variant: "windows-x64",
    gpu: {
      state: "not_used",
      reason: { code: "gpu.driver_too_old", data: { driverVersion: "576.56", minimumDriverVersion: "576.57" } },
      guideUrl: null,
    },
  },
  {
    name: "Windows with a current driver and the processor-only choice",
    machine: windowsInputs({ rules: [nvidiaQueryRule("smi-query")] }),
    forceCpu: true,
    variant: "windows-x64",
    gpu: FORCED,
  },
];

const SIZES: Partial<Record<VariantId, number>> = {
  "linux-amd64-cpu": 580956015,
  "linux-arm64-cpu": 517512195,
  "linux-amd64-gpu": 4021094089,
  "windows-x64": 722021331,
  "windows-x64-cuda": 750151178,
};

test.each(setups.map((setup) => [setup.name, setup] as const))(
  "a fresh install on %s is offered the published 2.9.1 package without a release check",
  async (_, setup) => {
    const { h, requests } = open({ machine: recordedMachine(setup.machine), gpuRunner: new ScriptedRunner(setup.gpuRules ?? []) });
    if (setup.forceCpu) h.settings.set("local.forceCpu", true);
    expect(await packages(h)).toEqual({
      offer: {
        packageVersion: "2.9.1",
        engineVersion: "0.5.0",
        variant: setup.variant,
        kind: setup.variant.startsWith("windows") ? "native" : "container",
        size: SIZES[setup.variant] as number,
        processorSize: setup.processorSize ?? null,
        source: "builtin",
        tag: null,
      },
      gpu: setup.gpu,
      reason: null,
      updateCheck: null,
      lastCheck: null,
    });
    expect((await h.manifests.held()).manifest.sequence).toBe(2009001);
    expect(requests).toEqual([]);
  },
);

// An engine that is already installed stays until the operator chooses the update.

function containerPackage(manifest: typeof legacy | typeof older | typeof former, variant: "linux-amd64-cpu" | "linux-arm64-cpu" | "linux-amd64-gpu"): InstalledPackage {
  return {
    packageVersion: manifest.packageVersion,
    variant,
    runtime: "podman",
    container: manifest.variants[variant] as Extract<ManifestVariant, { kind: "container" }>,
  };
}

/** The Windows package of the release before the built-in one. */
function windowsPackage(variant: "windows-x64" | "windows-x64-cuda"): InstalledPackage {
  return {
    packageVersion: former.packageVersion,
    variant,
    native: former.variants[variant] as Extract<ManifestVariant, { kind: "native" }>,
  };
}

const WINDOWS_COMPUTER = { platform: "win32", arch: "x64", totalMemory: 32 * 1024 ** 3, cpuCount: 8 };

test.each<[string, InstalledPackage, Parameters<typeof openHarness>[0]]>([
  ["2.5.0 on Linux", containerPackage(legacy, "linux-amd64-cpu"), {}],
  ["2.7.0 on Linux", containerPackage(older, "linux-amd64-cpu"), {}],
  ["2.7.0 for the graphics card on Linux", containerPackage(older, "linux-amd64-gpu"), {}],
  ["2.7.0 on Linux arm64", containerPackage(older, "linux-arm64-cpu"), {}],
  ["2.9.0 on Linux", containerPackage(former, "linux-amd64-cpu"), {}],
  ["2.9.0 for the graphics card on Linux", containerPackage(former, "linux-amd64-gpu"), {}],
  ["2.9.0 on Linux arm64", containerPackage(former, "linux-arm64-cpu"), {}],
  // The driver meets the floor, and the update still keeps the processor package the operator has.
  [
    "2.9.0 for the processor on Windows",
    windowsPackage("windows-x64"),
    { localMachine: WINDOWS_COMPUTER, machine: recordedMachine(windowsInputs({ rules: [nvidiaQueryRule("smi-query")] })) },
  ],
  [
    "2.9.0 for the graphics card on Windows",
    windowsPackage("windows-x64-cuda"),
    { localMachine: WINDOWS_COMPUTER, machine: recordedMachine(windowsInputs({ rules: [nvidiaQueryRule("smi-query")] })) },
  ],
])("an installed %s gets the 2.9.1 update of its own variant as an offer, and nothing is replaced", async (_, installed, options) => {
  const { h, requests } = open(options);
  h.settings.set("local.enabled", false);
  h.settings.set("local.package", installed);
  h.engineStore.addLocal({
    name: "Local engine",
    token: "fake-for-tests-a1",
    packageKind: "native" in installed ? "native" : "container",
    installedVersion: installed.packageVersion,
  });
  expect(await localView(h)).toMatchObject({
    installed: { packageVersion: installed.packageVersion, variant: installed.variant },
    update: { available: { packageVersion: "2.9.1", size: SIZES[installed.variant] as number }, applying: null },
  });
  expect(h.settings.get("local.package")).toEqual(installed);
  expect(h.runtimes.podman?.starts).toEqual([]);
  expect(h.images.downloads).toEqual([]);
  expect(requests).toEqual([]);
});

test.each([
  ["2.7.0", older],
  ["2.9.0", former],
] as const)("after an update of aidm-ui the installed %s engine runs on, updates to 2.9.1 when asked, goes back, and the projects stay", async (version, installedRelease) => {
  const dataFolder = mkdtempSync(join(os.tmpdir(), "aidm-ui-builtin-"));
  cleanups.push(() => rmSync(dataFolder, { recursive: true, force: true }));
  const installed = containerPackage(installedRelease, "linux-amd64-cpu");
  const imageOf = (manifest: typeof older | typeof former | typeof current) => {
    const { image, digest } = manifest.variants["linux-amd64-cpu"];
    return `${image}@${digest}`;
  };

  // What an earlier aidm-ui left in the data folder: its engine, a project and a finished run.
  const { h: before } = open({ dataFolder });
  const engine = before.engineStore.addLocal({ name: "Local engine", token: "fake-for-tests-a1", packageKind: "container", installedVersion: version });
  before.settings.set("local.package", installed);
  const project = before.ctx.projects.create("Vineyard", "Flown in May");
  const run = before.runs.create({ projectId: project.id, engineId: engine.id, options: [{ name: "dsm", value: true }], name: "First run" });
  before.runs.update(run.id, { state: "completed" });
  const kept = { project: before.ctx.projects.get(project.id), run: before.runs.get(run.id) };
  await before.stop();

  const runtime = new FakeRuntime();
  runtime.holdImage(imageOf(installedRelease));
  const { h, requests } = open({ dataFolder, runtimes: { podman: runtime }, updateReadyTimeoutMs: 3000 });
  const running = async (version: string) => {
    const view = await localView(h);
    return view.state === "ready" && view.installed?.packageVersion === version && view.update.applying === null;
  };
  const images = () => runtime.starts.map((start) => start.spec.image);

  await eventually(() => running(version));
  expect((await localView(h)).update).toMatchObject({ available: { packageVersion: "2.9.1", size: 580956015 }, previous: null });
  expect(h.settings.get("local.package")).toEqual(installed);
  expect(images()).toEqual([imageOf(installedRelease)]);
  expect(h.images.downloads).toEqual([]);

  expect((await send(h, "POST", "/api/local-engine/update")).status).toBe(202);
  await eventually(() => running("2.9.1"));
  expect((await localView(h)).update).toMatchObject({ available: null, previous: { packageVersion: version } });
  expect(images()).toEqual([imageOf(installedRelease), imageOf(current)]);
  expect(runtime.removedImages).toEqual([]);

  expect((await send(h, "POST", "/api/local-engine/rollback")).status).toBe(202);
  await eventually(() => running(version));
  expect((await localView(h)).update).toMatchObject({ available: { packageVersion: "2.9.1" }, previous: { packageVersion: "2.9.1" } });
  expect(images()).toEqual([imageOf(installedRelease), imageOf(current), imageOf(installedRelease)]);

  expect({ project: h.ctx.projects.get(project.id), run: h.runs.get(run.id) }).toEqual(kept);
  expect(requests).toEqual([]);
});

// The manifest an earlier look stored is kept when it is newer than the built-in entry, and only then.

test("a newer manifest stored before the update of aidm-ui stays the offer", async () => {
  const signer = await generateSigner();
  const { h, requests } = open({ manifest: { keys: [signer.key, ...ACCEPTED_KEYS] } });
  const { bytes, signature } = await signedRelease(signer, sampleManifest({ sequence: BUILTIN_SEQUENCE + 1, packageVersion: "2.9.2" }));
  const stored = { bytes: bytesToBase64(bytes), signature: bytesToBase64(signature), tag: "v2.9.2" };
  h.settings.set("manifest.held", stored);
  expect((await packages(h)).offer).toMatchObject({ packageVersion: "2.9.2", source: "downloaded", tag: "v2.9.2" });
  expect(h.settings.get("manifest.held")).toEqual(stored);
  expect(requests).toEqual([]);
});

test.each([
  ["2.7.0", older],
  ["2.9.0", former],
] as const)("the published %s manifest, stored or offered by a release check, does not replace the built-in 2.9.1 entry", async (version, release) => {
  const bytes = await Bun.file(new URL(`./builtin/${version}.json`, import.meta.url)).bytes();
  const signature = base64ToBytes(await Bun.file(new URL(`./builtin/${version}.json.sig.b64`, import.meta.url)).text());
  const { h } = open({
    manifest: {
      releasesUrl: "https://example.com/releases",
      fetch: async (url) => {
        if (url.includes("/latest/")) return new Response(null, { status: 302, headers: { location: `/releases/download/v${version}/manifest.json` } });
        return new Response(url.endsWith(".sig") ? signature : bytes);
      },
    },
  });
  h.settings.set("manifest.held", { bytes: bytesToBase64(bytes), signature: bytesToBase64(signature), tag: `v${version}` });
  h.settings.set("manifest.sequenceFloor", release.sequence);
  expect((await packages(h)).offer).toMatchObject({ packageVersion: "2.9.1", source: "builtin" });

  const refreshed = (await (await send(h, "POST", "/api/packages/refresh")).json()) as RefreshView;
  const refused: ApiError = { code: "manifest.older_sequence", data: { held: 2009001, offered: release.sequence } };
  expect(refreshed.result).toEqual({ ok: false, error: refused });
  expect(refreshed.view.offer).toMatchObject({ packageVersion: "2.9.1", source: "builtin" });
});
