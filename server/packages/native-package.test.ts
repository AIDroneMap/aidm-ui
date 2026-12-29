import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join, win32 } from "node:path";
import { fakeProgramScript } from "../../test-support/native-archive.ts";
import { recordedText } from "../../test-support/scripted-runner.ts";
import { windowsRunner } from "../../test-support/windows-command-line.ts";
import { systemRunner } from "../process/command-runner.ts";
import type { NativeProcess, Settings } from "../settings/settings.ts";
import {
  engineConfigFile,
  engineSpawner,
  NativePackage,
  spawnEngine,
  usesConfig,
  windowsCommandLineQuery,
  type ChildState,
  type NativePackageDeps,
  type SpawnEngine,
  type SpawnProcess,
} from "./native-package.ts";

const GiB = 1024 ** 3;

let dataFolder: string;
const pids: number[] = [];
let record: NativeProcess | null;

beforeEach(() => {
  // A space in the path, as in a Windows user name with a space.
  dataFolder = mkdtempSync(join(os.tmpdir(), "aidm-ui native-package-"));
  record = null;
  // A package that is already unpacked: its program starts the fake engine.
  const folder = join(dataFolder, "engine-packages", "2.6.0");
  mkdirSync(join(folder, "engine"), { recursive: true });
  writeFileSync(join(folder, "aidm-api"), fakeProgramScript({ reports: "2.6.0" }));
  chmodSync(join(folder, "aidm-api"), 0o755);
});

afterEach(() => {
  for (const pid of pids.splice(0)) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
  rmSync(dataFolder, { recursive: true, force: true });
});

function memorySettings(): Pick<Settings, "get" | "set"> {
  return {
    get: ((key: string) => (key === "local.native" ? record : null)) as unknown as Settings["get"],
    set: ((key: string, value: NativeProcess | null) => {
      if (key === "local.native") record = value;
    }) as unknown as Settings["set"],
  };
}

function packageWith(overrides: Partial<NativePackageDeps> = {}) {
  const starts: number[] = [];
  const spawned: Array<{ argv: string[]; windowsHide: boolean }> = [];
  const spawn: SpawnEngine = (argv, options) => {
    const child = spawnEngine(argv, options);
    starts.push(child.pid);
    spawned.push({ argv, windowsHide: options.windowsHide });
    pids.push(child.pid);
    return child;
  };
  const children = new Map<number, ChildState>();
  const pkg = new NativePackage({
    variant: { kind: "native", url: "https://example.test/a.tar.gz", size: 1000, sha256: "ab".repeat(32), gpu: false },
    variantId: "linux-amd64-cpu",
    version: "2.6.0",
    dataFolder,
    freeBytes: () => 100 * GiB,
    settings: memorySettings(),
    runner: systemRunner(),
    systemd: () => false,
    children,
    log: () => {},
    spawn,
    stopGraceMs: 150,
    ...overrides,
  });
  return { pkg, starts, spawned, children };
}

const startOptions = {
  hostPort: 0,
  token: "a-secret-token",
  memoryBytes: null,
  cpus: null,
  // Inside the data folder of the test, which goes after each test with what the start makes in it.
  get engineDataFolder() {
    return join(dataFolder, "engine-data");
  },
  gpu: false,
  clusterHosts: [] as string[],
};

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("a program that cannot be ended stays on record, and no second program is started next to it", async () => {
  // Nothing reaches the program: neither the polite stop nor the force.
  const { pkg, starts } = packageWith({ sendSignal: () => {} });
  expect((await pkg.start(startOptions)).ok).toBe(true);
  expect(starts).toHaveLength(1);

  const stopped = await pkg.stop();
  expect(stopped).toEqual({ ok: false, error: { code: "runtime.command_failed", data: { operation: "stop", reason: "still_running" } } });
  expect(await pkg.status()).toEqual({ ok: true, value: { state: "running", exitCode: null } });

  const again = await pkg.start(startOptions);
  expect(again).toEqual({ ok: false, error: { code: "runtime.start_failed", data: { reason: "previous_engine_running" } } });
  expect(starts).toHaveLength(1);
  expect(alive(starts[0] as number)).toBe(true);
});

test("a program that is ours is ended, and the next start runs a new one", async () => {
  const { pkg, starts } = packageWith();
  expect((await pkg.start(startOptions)).ok).toBe(true);
  expect((await pkg.start(startOptions)).ok).toBe(true);
  expect(starts).toHaveLength(2);
  expect(alive(starts[0] as number)).toBe(false);
  expect(alive(starts[1] as number)).toBe(true);
  expect((await pkg.stop()).ok).toBe(true);
  expect(alive(starts[1] as number)).toBe(false);
  expect(await pkg.status()).toEqual({ ok: true, value: { state: "missing", exitCode: null } });
});

test("before each start the folders the task API reads where it runs are there, and tests/data in test mode", async () => {
  const { pkg } = packageWith();
  expect((await pkg.start(startOptions)).ok).toBe(true);
  expect(existsSync(join(dataFolder, "engine-data", "data"))).toBe(true);
  expect(existsSync(join(dataFolder, "engine-data", "tmp"))).toBe(true);
  expect(existsSync(join(dataFolder, "engine-data", "tests"))).toBe(false);
  await pkg.stop();
  const testMode = packageWith({ extraArgs: ["--test"] });
  expect((await testMode.pkg.start(startOptions)).ok).toBe(true);
  expect(existsSync(join(dataFolder, "engine-data", "tests", "data"))).toBe(true);
});

test("the command line of the program names its config file and holds no token", async () => {
  if (process.platform !== "linux") return;
  const { pkg, starts } = packageWith();
  expect((await pkg.start(startOptions)).ok).toBe(true);
  // Right after the spawn the new process may not have its command line yet.
  let shown: string[] = [];
  for (let tries = 0; tries < 100 && !shown.join(" ").includes("--config"); tries++) {
    shown = readFileSync(`/proc/${starts[0]}/cmdline`, "utf8").split("\0");
    if (!shown.join(" ").includes("--config")) await Bun.sleep(20);
  }
  expect(shown.join(" ")).toContain(`--config ${join(dataFolder, "engine-config", "native-2.6.0.json")}`);
  expect(shown.join(" ")).not.toContain(startOptions.token);
});

test("a log read with no tail starts at the last 500 lines", async () => {
  const { pkg } = packageWith();
  mkdirSync(join(dataFolder, "logs"), { recursive: true });
  const lines = Array.from({ length: 3000 }, (_, n) => `line ${n + 1}`);
  writeFileSync(join(dataFolder, "logs", "native-engine.out"), `${lines.join("\n")}\n`);

  const seen: string[] = [];
  expect((await pkg.logs({ follow: false, onLine: (line) => seen.push(line) })).ok).toBe(true);
  expect(seen).toHaveLength(500);
  expect(seen[0]).toBe("line 2501");
  expect(seen.at(-1)).toBe("line 3000");

  const few: string[] = [];
  await pkg.logs({ follow: false, tail: 3, onLine: (line) => few.push(line) });
  expect(few).toEqual(["line 2998", "line 2999", "line 3000"]);
});

test("a log read does not cut a line the program is still writing, and hands it over when it ends", async () => {
  const { pkg } = packageWith();
  mkdirSync(join(dataFolder, "logs"), { recursive: true });
  writeFileSync(join(dataFolder, "logs", "native-engine.out"), "first\nsecond\nthird, not finished");
  const seen: string[] = [];
  await pkg.logs({ follow: false, onLine: (line) => seen.push(line) });
  expect(seen).toEqual(["first", "second", "third, not finished"]);
});


/** The environment the running program really has, as Linux shows it. The file is empty until the program is loaded, just after the spawn. */
async function environmentOf(pid: number): Promise<string[]> {
  const deadline = Date.now() + 5000;
  let environment = "";
  while (environment === "" && Date.now() < deadline) {
    environment = readFileSync(`/proc/${pid}/environ`, "utf8");
    if (environment === "") await Bun.sleep(5);
  }
  return environment.split("\0").filter((entry) => /^aidm_allowed_cluster_hosts=/i.test(entry));
}

test.if(process.platform === "linux")("the engine gets the saved cluster addresses and never the ones aidm-ui was started with, also when the list is empty", async () => {
  const names = ["AIDM_ALLOWED_CLUSTER_HOSTS", "Aidm_Allowed_Cluster_Hosts"];
  const before = names.map((name) => process.env[name]);
  try {
    // Windows reads a variable by its name in any case, so a second spelling must not get through either.
    for (const name of names) process.env[name] = "inherited.example.com:3000";
    const { pkg, starts } = packageWith();
    const wrapped = packageWith({
      systemd: () => true,
      wrapWatchMs: 50,
      spawn: (argv, options) => {
        const child = spawnEngine(argv.slice(argv.indexOf("--") + 1), options);
        wrapped.starts.push(child.pid);
        pids.push(child.pid);
        return child;
      },
    });
    for (const [clusterHosts, value] of [[[], ""], [["node.example.com:3000", "https://10.0.0.5"], "node.example.com:3000,https://10.0.0.5"]] as const) {
      expect((await pkg.start({ ...startOptions, clusterHosts })).ok).toBe(true);
      expect(await environmentOf(starts.at(-1) as number)).toEqual([`AIDM_ALLOWED_CLUSTER_HOSTS=${value}`]);
      await pkg.stop();
      expect((await wrapped.pkg.start({ ...startOptions, memoryBytes: GiB, clusterHosts })).ok).toBe(true);
      expect(await environmentOf(wrapped.starts.at(-1) as number)).toEqual([`AIDM_ALLOWED_CLUSTER_HOSTS=${value}`]);
      await wrapped.pkg.stop();
    }
  } finally {
    names.forEach((name, index) => {
      if (before[index] === undefined) delete process.env[name];
      else process.env[name] = before[index];
    });
  }
});

test("the native API can read imports without mounting or restarting for each folder", async () => {
  const { pkg } = packageWith();
  expect((await pkg.start({ ...startOptions, importFolders: [] })).ok).toBe(true);
  const config = JSON.parse(readFileSync(join(dataFolder, "engine-config", "native-2.6.0.json"), "utf8"));
  expect(config.imagesRoot).toBe("/");
});

// The Windows ways, with the platform set to Windows on any host. The program is the fake engine under the Windows name.

function windowsProgram(version = "2.6.0"): string {
  const folder = join(dataFolder, "engine-packages", version);
  mkdirSync(join(folder, "helpers"), { recursive: true });
  writeFileSync(join(folder, "helpers", "odm_python.bat"), helperOf(version));
  const program = join(folder, "aidm-api.exe");
  writeFileSync(program, fakeProgramScript({ reports: version }));
  chmodSync(program, 0o755);
  return program;
}

/** The batch helper in the package of a version. */
function helperOf(version: string): string {
  return `@echo off\r\nrem ${version}\r\n`;
}

function windowsWays(commandLines: Map<number, string[]>, options: { taskkillEnds?: boolean } = {}) {
  return windowsRunner({ commandLine: (pid) => commandLines.get(pid), ...options });
}

test("on Windows the program is aidm-api.exe, started with its console hidden, and elsewhere aidm-api, with no such option", async () => {
  const program = windowsProgram();
  const windows = packageWith({ platform: "win32", runner: windowsWays(new Map()) });
  expect((await windows.pkg.start(startOptions)).ok).toBe(true);
  expect(windows.spawned).toEqual([{ argv: [program, "--config", join(dataFolder, "engine-config", "native-2.6.0.json")], windowsHide: true }]);
  expect((await windows.pkg.stop()).ok).toBe(true);

  const linux = packageWith({ platform: "linux" });
  expect((await linux.pkg.start(startOptions)).ok).toBe(true);
  expect(linux.spawned.map((entry) => [entry.argv[0], entry.windowsHide])).toEqual([[join(dataFolder, "engine-packages", "2.6.0", "aidm-api"), false]]);
});

test("on Windows a folder with only a program without the .exe name is not an installed package", async () => {
  const { pkg } = packageWith({ platform: "win32", runner: windowsWays(new Map()) });
  expect(pkg.isInstalled()).toBe(false);
  expect(await pkg.start(startOptions)).toEqual({ ok: false, error: { code: "runtime.start_failed", data: { reason: "not_unpacked" } } });
  windowsProgram();
  expect(pkg.isInstalled()).toBe(true);
});

test("the program is started detached, with no input, its output in the file, and the hidden console option handed to the spawn", () => {
  const given: Array<Parameters<SpawnProcess>> = [];
  const spawn = engineSpawner((argv, options) => {
    given.push([argv, options]);
    return { pid: 4242, exited: new Promise<number>(() => {}), unref: () => {} };
  });
  mkdirSync(join(dataFolder, "logs"), { recursive: true });
  const outputFile = join(dataFolder, "logs", "native-engine.out");
  spawn(["aidm-api.exe", "--config", "c.json"], { cwd: dataFolder, outputFile, windowsHide: true, env: { ONE: "1" } });
  spawn(["aidm-api", "--config", "c.json"], { cwd: dataFolder, outputFile, windowsHide: false, env: { ONE: "1" } });
  expect(given.map(([argv, options]) => ({ argv, ...options, stdout: typeof options.stdout, stderr: typeof options.stderr }))).toEqual([
    { argv: ["aidm-api.exe", "--config", "c.json"], cwd: dataFolder, stdin: "ignore", stdout: "number", stderr: "number", detached: true, windowsHide: true, env: { ONE: "1" } },
    { argv: ["aidm-api", "--config", "c.json"], cwd: dataFolder, stdin: "ignore", stdout: "number", stderr: "number", detached: true, windowsHide: false, env: { ONE: "1" } },
  ]);
  expect(given[0]?.[1].stdout).toBe(given[0]?.[1].stderr as number);
});

for (const platform of ["linux", "darwin", "win32"] as const) {
  test(`on ${platform} the config file tells the task API to listen on this computer only`, async () => {
    if (platform === "win32") windowsProgram();
    const { pkg } = packageWith({ platform, runner: platform === "win32" ? windowsWays(new Map()) : systemRunner() });
    const started = await pkg.start(startOptions);
    expect(started.ok && started.value.address).toStartWith("http://127.0.0.1:");
    expect(JSON.parse(readFileSync(join(dataFolder, "engine-config", "native-2.6.0.json"), "utf8"))).toEqual({
      token: startOptions.token,
      host: "127.0.0.1",
      port: 0,
      parallelQueueProcessing: 1,
      odx_path: join(dataFolder, "engine-packages", "2.6.0", "engine"),
    });
  });
}

/** A program that is running, but that this run did not start, as after a restart of aidm-ui. */
function runningProgram(): number {
  const child = Bun.spawn(["sleep", "300"], { stdin: "ignore", stdout: "ignore", stderr: "ignore", detached: true });
  child.unref();
  pids.push(child.pid);
  return child.pid;
}

test("on Windows a program whose command line names our config file, quoted for its space, is ours: it is followed, then ended with taskkill and its tree", async () => {
  windowsProgram();
  const pid = runningProgram();
  const config = engineConfigFile(dataFolder, "2.6.0");
  expect(config).toContain(" ");
  const runner = windowsWays(new Map([[pid, [join(dataFolder, "engine-packages", "2.6.0", "aidm-api.exe"), "--config", config, "--test"]]]));
  const signals: number[] = [];
  const { pkg } = packageWith({ platform: "win32", runner, sendSignal: (target) => signals.push(target) });
  record = { pid, port: 3000, version: "2.6.0" };

  expect(await pkg.status()).toEqual({ ok: true, value: { state: "running", exitCode: null } });
  expect(runner.calls).toEqual([{ argv: windowsCommandLineQuery(pid), timeoutMs: 15_000 }]);

  expect((await pkg.stop()).ok).toBe(true);
  expect(runner.calls.filter((call) => call.argv[0] === "taskkill")).toEqual([{ argv: ["taskkill", "/PID", String(pid), "/T", "/F"], timeoutMs: 15_000 }]);
  // No signal: Windows has none that ends a tree.
  expect(signals).toEqual([]);
  expect(alive(pid)).toBe(false);
  expect(record).toBeNull();
});

test("on Windows a program that names another config file, or whose command line cannot be read, is not ours: it is left alone and forgotten", async () => {
  windowsProgram();
  const other = runningProgram();
  const unreadable = runningProgram();
  const runner = windowsWays(new Map([[other, ["C:\\aidm\\aidm-api.exe", "--config", engineConfigFile(dataFolder, "2.5.0")]]]));
  const { pkg } = packageWith({ platform: "win32", runner });

  for (const pid of [other, unreadable]) {
    record = { pid, port: 3000, version: "2.6.0" };
    expect(await pkg.status()).toEqual({ ok: true, value: { state: "stopped", exitCode: null } });
    expect((await pkg.stop()).ok).toBe(true);
    expect(alive(pid)).toBe(true);
    expect(record).toBeNull();
  }
  expect(runner.calls.filter((call) => call.argv[0] === "taskkill")).toEqual([]);
});

test("on Windows a program that taskkill does not end stays on record, and no second program is started next to it", async () => {
  windowsProgram();
  const runner = windowsWays(new Map(), { taskkillEnds: false });
  const { pkg, starts } = packageWith({ platform: "win32", runner });
  expect((await pkg.start(startOptions)).ok).toBe(true);
  expect(await pkg.stop()).toEqual({ ok: false, error: { code: "runtime.command_failed", data: { operation: "stop", reason: "still_running" } } });
  expect(await pkg.start(startOptions)).toEqual({ ok: false, error: { code: "runtime.start_failed", data: { reason: "previous_engine_running" } } });
  expect(starts).toHaveLength(1);
  expect(runner.calls.filter((call) => call.argv[0] === "taskkill")).toHaveLength(2);
});

// The task API up to 2.9.0 starts helpers\odm_python.bat from the folder it runs in (AIDroneMap/aidm-api#145).

const packageHelper = (version: string) => join(dataFolder, "engine-packages", version, "helpers", "odm_python.bat");
const workingHelpers = () => join(startOptions.engineDataFolder, "helpers");
const workingHelper = () => join(workingHelpers(), "odm_python.bat");

/** A Windows package of a version, whose start notes the helper the program would find where it runs. */
function windowsPackage(version: string, overrides: Partial<NativePackageDeps> = {}) {
  const seen: Array<string | null> = [];
  const spawn: SpawnEngine = (argv, options) => {
    const helper = join(options.cwd, "helpers", "odm_python.bat");
    seen.push(existsSync(helper) ? readFileSync(helper, "utf8") : null);
    const child = spawnEngine(argv, options);
    pids.push(child.pid);
    return child;
  };
  const { pkg } = packageWith({ platform: "win32", version, runner: windowsWays(new Map()), spawn, ...overrides });
  return { pkg, seen };
}

test("on Windows the task API finds the helper of its own package in the folder it runs in, on a path with a space", async () => {
  windowsProgram("2.9.0");
  const { pkg, seen } = windowsPackage("2.9.0");
  expect(workingHelper()).toContain(" ");
  expect((await pkg.start(startOptions)).ok).toBe(true);
  expect(seen).toEqual([helperOf("2.9.0")]);
  // Nothing else goes next to it, and the package is as it was.
  expect(readdirSync(workingHelpers())).toEqual(["odm_python.bat"]);
  expect(readFileSync(packageHelper("2.9.0"), "utf8")).toBe(helperOf("2.9.0"));
  // A copy of its own: a change to it does not reach the package.
  expect(statSync(workingHelper()).ino).not.toBe(statSync(packageHelper("2.9.0")).ino);
});

test("on Windows every start, update and way back puts the helper of the version it starts in place", async () => {
  windowsProgram("2.8.0");
  windowsProgram("2.9.0");
  // The manager shares what it started between the versions, so each start ends the program of the other version.
  const children = new Map<number, ChildState>();
  const older = windowsPackage("2.8.0", { children });
  const newer = windowsPackage("2.9.0", { children });
  expect((await older.pkg.start(startOptions)).ok).toBe(true);
  expect((await newer.pkg.start(startOptions)).ok).toBe(true);
  writeFileSync(workingHelper(), "changed since the last start");
  expect((await newer.pkg.start(startOptions)).ok).toBe(true);
  expect((await older.pkg.start(startOptions)).ok).toBe(true);
  expect(older.seen).toEqual([helperOf("2.8.0"), helperOf("2.8.0")]);
  expect(newer.seen).toEqual([helperOf("2.9.0"), helperOf("2.9.0")]);
});

test("on Windows an update from 2.9.0 to 2.9.1 copies no helper, and the way back copies the one of 2.9.0 again", async () => {
  windowsProgram("2.9.0");
  windowsProgram("2.9.1");
  const children = new Map<number, ChildState>();
  const older = windowsPackage("2.9.0", { children });
  const newer = windowsPackage("2.9.1", { children });
  expect((await older.pkg.start(startOptions)).ok).toBe(true);
  // A copy would replace this text.
  writeFileSync(workingHelper(), "left by the older version");
  expect((await newer.pkg.start(startOptions)).ok).toBe(true);
  expect(newer.seen).toEqual(["left by the older version"]);
  expect((await older.pkg.start(startOptions)).ok).toBe(true);
  expect(older.seen).toEqual([helperOf("2.9.0"), helperOf("2.9.0")]);
});

test("on Windows a helper that shares its bytes with another file is replaced, and the other files stay as they were", async () => {
  windowsProgram("2.9.0");
  mkdirSync(workingHelpers(), { recursive: true });
  const notes = join(startOptions.engineDataFolder, "notes.bat");
  writeFileSync(notes, "the pilot's own");
  linkSync(notes, workingHelper());
  writeFileSync(join(workingHelpers(), "other.txt"), "kept");
  const { pkg, seen } = windowsPackage("2.9.0");
  expect((await pkg.start(startOptions)).ok).toBe(true);
  expect(seen).toEqual([helperOf("2.9.0")]);
  expect(readFileSync(notes, "utf8")).toBe("the pilot's own");
  expect(readdirSync(workingHelpers()).sort()).toEqual(["odm_python.bat", "other.txt"]);
  expect(readFileSync(join(workingHelpers(), "other.txt"), "utf8")).toBe("kept");
});

const refusedLayouts: Array<{ name: string; reason: string; arrange: (elsewhere: string) => void }> = [
  { name: "the package has no helpers folder", reason: "helper_missing", arrange: () => rmSync(join(packageHelper("2.9.0"), ".."), { recursive: true }) },
  { name: "the package has no helper", reason: "helper_missing", arrange: () => rmSync(packageHelper("2.9.0")) },
  {
    name: "the package's helpers folder is a link",
    reason: "helper_unsafe",
    arrange: (elsewhere) => {
      rmSync(join(packageHelper("2.9.0"), ".."), { recursive: true });
      symlinkSync(elsewhere, join(packageHelper("2.9.0"), ".."));
    },
  },
  {
    name: "the package's helper is a link",
    reason: "helper_unsafe",
    arrange: (elsewhere) => {
      rmSync(packageHelper("2.9.0"));
      symlinkSync(join(elsewhere, "odm_python.bat"), packageHelper("2.9.0"));
    },
  },
  {
    name: "the package's helper is a folder",
    reason: "helper_unsafe",
    arrange: () => {
      rmSync(packageHelper("2.9.0"));
      mkdirSync(packageHelper("2.9.0"));
    },
  },
  {
    name: "the working folder's helpers folder is a link",
    reason: "helper_unsafe",
    arrange: (elsewhere) => {
      rmSync(workingHelpers(), { recursive: true });
      symlinkSync(elsewhere, workingHelpers());
    },
  },
  {
    name: "the working folder's helpers folder is a file",
    reason: "helper_unsafe",
    arrange: () => {
      rmSync(workingHelpers(), { recursive: true });
      writeFileSync(workingHelpers(), "a file");
    },
  },
  {
    name: "the working folder's helper is a link",
    reason: "helper_unsafe",
    arrange: (elsewhere) => {
      rmSync(workingHelper());
      symlinkSync(join(elsewhere, "odm_python.bat"), workingHelper());
    },
  },
  {
    name: "the working folder's helper is a folder",
    reason: "helper_unsafe",
    arrange: () => {
      rmSync(workingHelper());
      mkdirSync(workingHelper());
    },
  },
];

for (const { name, reason, arrange } of refusedLayouts) {
  test(`on Windows the task API is not started when ${name}, also with a helper left by an earlier start`, async () => {
    windowsProgram("2.8.0");
    windowsProgram("2.9.0");
    const children = new Map<number, ChildState>();
    expect((await windowsPackage("2.8.0", { children }).pkg.start(startOptions)).ok).toBe(true);
    const elsewhere = join(dataFolder, "elsewhere");
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, "odm_python.bat"), "not the engine's");
    arrange(elsewhere);

    const { pkg, seen } = windowsPackage("2.9.0", { children });
    expect(await pkg.start(startOptions)).toEqual({ ok: false, error: { code: "runtime.start_failed", data: { reason } } });
    expect(seen).toEqual([]);
    expect(record).toBeNull();
    expect(readdirSync(elsewhere)).toEqual(["odm_python.bat"]);
    expect(readFileSync(join(elsewhere, "odm_python.bat"), "utf8")).toBe("not the engine's");
  });
}

test("the helper is copied only on Windows and only for the task API versions that need it", async () => {
  const program = windowsProgram("2.9.1");
  const newer = windowsPackage("2.9.1");
  expect((await newer.pkg.start(startOptions)).ok).toBe(true);
  expect(newer.seen).toEqual([null]);
  expect((await newer.pkg.stop()).ok).toBe(true);
  expect(existsSync(workingHelpers())).toBe(false);

  windowsProgram("2.9.0");
  writeFileSync(join(dataFolder, "engine-packages", "2.9.0", "aidm-api"), readFileSync(program));
  chmodSync(join(dataFolder, "engine-packages", "2.9.0", "aidm-api"), 0o755);
  const linux = windowsPackage("2.9.0", { platform: "linux", runner: systemRunner() });
  expect((await linux.pkg.start(startOptions)).ok).toBe(true);
  expect(linux.seen).toEqual([null]);
  expect(existsSync(workingHelpers())).toBe(false);
});

// Command lines Windows printed for a task API that aidm-ui started, and edits of them (test-support/recorded/windows).

const recordedFolder = "C:\\Windows\\system32\\config\\systemprofile\\AppData\\Local\\aidm-ui";
const userFolder = "C:\\Users\\Field Operator\\AppData\\Local\\aidm-ui";

test("a recorded Windows command line names our config file, compared without case and with either slash", () => {
  const line = recordedText("windows", "cim-command-line-engine").trim();
  const ours = win32.join(recordedFolder, "engine-config", "native-2.7.0.json");
  expect(usesConfig(line, ours, "win32")).toBe(true);
  expect(usesConfig(line, ours.toUpperCase(), "win32")).toBe(true);
  expect(usesConfig(line, ours.replaceAll("\\", "/"), "win32")).toBe(true);
  expect(usesConfig(line, win32.join(recordedFolder, "engine-config", "native-2.6.0.json"), "win32")).toBe(false);
});

test("a Windows command line with the paths quoted for a space in the user name names our config file", () => {
  const line = recordedText("windows", "cim-command-line-space").trim();
  expect(usesConfig(line, win32.join(userFolder, "engine-config", "native-2.7.0.json"), "win32")).toBe(true);
  expect(usesConfig(line, win32.join(recordedFolder, "engine-config", "native-2.7.0.json"), "win32")).toBe(false);
});

test("a Windows command line that names the config file of another version is not ours", () => {
  const line = recordedText("windows", "cim-command-line-other-config").trim();
  expect(usesConfig(line, win32.join(recordedFolder, "engine-config", "native-2.7.0.json"), "win32")).toBe(false);
  expect(usesConfig(line, win32.join(recordedFolder, "engine-config", "native-2.6.1.json"), "win32")).toBe(true);
});
