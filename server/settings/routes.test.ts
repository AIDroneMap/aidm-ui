import { afterEach, expect, test } from "bun:test";
import { networkInterfaces } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLUSTER_HOSTS_MAX, PASSPHRASE_MIN_LENGTH, type ClusterHostsSettingView, type LocalEngineView, type SettingsView } from "../../shared/api-types.ts";
import { eventually, lanTest, openHarness, type Harness } from "../testing/harness.ts";

let harness: Harness | undefined;

afterEach(async () => {
  await harness?.stop();
  harness = undefined;
});

function put(h: Harness, path: string, body: unknown): Promise<Response> {
  return fetch(`${h.base}${path}`, { method: "PUT", body: JSON.stringify(body) });
}

test("basemap settings default to off", async () => {
  harness = openHarness();
  const response = await fetch(`${harness.base}/api/settings/basemap`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ enabled: false, url: "", scheme: "xyz", attribution: "" });
});

test("basemap settings round trip and survive reopening the database", async () => {
  const folder = await mkdtemp(join(tmpdir(), "aidm-basemap-"));
  try {
    harness = openHarness({ dataFolder: folder });
    const value = { enabled: true, url: "https://tiles.example:8443/{z}/{x}/{y}?key=a%2Fb", scheme: "tms", attribution: "Map data" };
    const response = await put(harness, "/api/settings/basemap", value);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(value);
    await harness.stop();
    harness = openHarness({ dataFolder: folder });
    expect(await (await fetch(`${harness.base}/api/settings/basemap`)).json()).toEqual(value);
    const disabled = { ...value, enabled: false };
    expect(await (await put(harness, "/api/settings/basemap", disabled)).json()).toEqual(disabled);
  } finally {
    await harness?.stop();
    harness = undefined;
    await rm(folder, { recursive: true, force: true });
  }
});

test("invalid basemap settings are rejected without changing the saved value", async () => {
  harness = openHarness();
  const valid = { enabled: true, url: "http://tiles.example/{z}/{x}/{y}", scheme: "xyz", attribution: "" };
  for (const value of [
    { ...valid, url: "" }, { ...valid, url: "ftp://tiles.example/{z}/{x}/{y}" },
    { ...valid, url: "https://tiles.example/{z}/{x}" }, { ...valid, url: "https://tiles.example/{z}/{x}/{y}/{foo}" },
    { ...valid, url: "https://tiles.example/{z}/{x}/{y}/{" }, { ...valid, url: "https://@tiles.example/{z}/{x}/{y}" },
    { ...valid, url: "https://{z}.example/{x}/{y}/{z}" }, { ...valid, url: "https://example:{z}/{x}/{y}/{z}" },
    { ...valid, url: "https://*.example/{z}/{x}/{y}" }, { ...valid, url: "https://evil%3Bexample/{z}/{x}/{y}" },
    { ...valid, url: "https://user:pass@tiles.example/{z}/{x}/{y}" }, { ...valid, url: "https://tiles.example/{z}/{x}/{y}#fragment" },
    { ...valid, url: "https://tiles.example/{z}/{x}/{y}?a=hello world" }, { ...valid, url: "https://tiles.example/{z}/{x}/{y}\n" },
    { ...valid, url: `https://tiles.example/{z}/{x}/{y}?${"a".repeat(4096)}` },
    { ...valid, attribution: "a".repeat(513) }, { ...valid, scheme: "other" }, { ...valid, enabled: "true" },
    { ...valid, enabled: false, url: "bad" }, {},
  ]) {
    const response = await put(harness, "/api/settings/basemap", value);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { code: "preferences.basemap_invalid", data: {} } });
  }
  expect(await (await fetch(`${harness.base}/api/settings/basemap`)).json()).toEqual({ enabled: false, url: "", scheme: "xyz", attribution: "" });
  expect((await put(harness, "/api/settings/basemap", valid)).status).toBe(200);
  const malformed = await fetch(`${harness.base}/api/settings/basemap`, { method: "PUT", body: "{" });
  expect(await malformed.json()).toEqual({ error: { code: "preferences.basemap_invalid", data: {} } });
});

test("settings show the stored port, the port in use and the local network addresses", async () => {
  harness = openHarness();
  const view = (await (await fetch(`${harness.base}/api/settings`)).json()) as SettingsView;
  expect(view.port).toBeNull();
  expect(view.listeningPort).toBe(harness.port);
  expect(view.lan.enabled).toBe(false);

  const expected = Object.values(networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .filter((entry) => entry.family === "IPv4" && !entry.internal)
    .map((entry) => entry.address);
  expect(view.lan.addresses).toEqual(expected);
});

test("a valid port is stored and shown; null goes back to the default", async () => {
  harness = openHarness();
  const stored = (await (await put(harness, "/api/settings/port", { port: 9100 })).json()) as SettingsView;
  expect(stored.port).toBe(9100);
  expect(harness.settings.get("server.port")).toBe(9100);

  const cleared = await put(harness, "/api/settings/port", { port: null });
  expect(cleared.status).toBe(200);
  expect(((await cleared.json()) as SettingsView).port).toBeNull();
});

test("a port outside 1 to 65535 or not a whole number is refused with the limits", async () => {
  harness = openHarness();
  for (const port of [0, 70000, 1.5, "8823", -1, true, []]) {
    const response = await put(harness, "/api/settings/port", { port });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: { code: "preferences.port_invalid", data: { min: 1, max: 65535 } },
    });
  }
  expect(harness.settings.get("server.port")).toBeNull();
  expect((await put(harness, "/api/settings/port", { port: 1 })).status).toBe(200);
  expect((await put(harness, "/api/settings/port", { port: 65535 })).status).toBe(200);
});

test("a port request without a port is an invalid body", async () => {
  harness = openHarness();
  const response = await put(harness, "/api/settings/port", {});
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: { code: "api.invalid_body", data: {} } });
});

test("the LAN switch needs a passphrase of the minimum length", async () => {
  harness = openHarness();
  const response = await put(harness, "/api/settings/lan", { enabled: true, passphrase: "short" });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({
    error: { code: "preferences.passphrase_too_short", data: { min: PASSPHRASE_MIN_LENGTH } },
  });
  expect(harness.settings.get("lan.enabled")).toBe(false);

  const missing = await put(harness, "/api/settings/lan", { enabled: true });
  expect(missing.status).toBe(400);
  expect(((await missing.json()) as { error: { code: string } }).error.code).toBe("api.invalid_body");
});

test("turning the LAN switch on stores a hash and moves the listener to every interface after answering", async () => {
  harness = openHarness();
  const response = await put(harness, "/api/settings/lan", { enabled: true, passphrase: "long enough passphrase" });
  expect(response.status).toBe(200);
  expect(((await response.json()) as SettingsView).lan.enabled).toBe(true);

  const hash = harness.settings.get("lan.passphraseHash");
  expect(hash).toStartWith("$argon2id$");
  expect(hash).not.toContain("long enough passphrase");
  await eventually(async () => harness!.rebinds.length === 1);
  expect(harness.rebinds).toEqual(["0.0.0.0"]);
});

test("turning the LAN switch off removes the hash and moves the listener back to loopback", async () => {
  harness = openHarness();
  await put(harness, "/api/settings/lan", { enabled: true, passphrase: "long enough passphrase" });
  const response = await put(harness, "/api/settings/lan", { enabled: false });
  expect(((await response.json()) as SettingsView).lan.enabled).toBe(false);
  expect(harness.settings.get("lan.passphraseHash")).toBeNull();
  expect(harness.settings.get("lan.enabled")).toBe(false);
  await eventually(async () => harness!.rebinds.length === 2);
  expect(harness.rebinds).toEqual(["0.0.0.0", "127.0.0.1"]);
});

test("the passphrase hash is in no response", async () => {
  harness = openHarness();
  const passphrase = "long enough passphrase";
  const bodies: string[] = [];
  const read = async (response: Response) => {
    bodies.push(await response.text());
  };
  await read(await put(harness, "/api/settings/lan", { enabled: true, passphrase }));
  await read(await fetch(`${harness.base}/api/settings`));
  await read(await fetch(`${harness.base}/api/auth/session`));
  await read(await fetch(`${harness.base}/api/health`));

  const hash = harness.settings.get("lan.passphraseHash") as string;
  for (const body of bodies) {
    expect(body).not.toContain(hash);
    expect(body).not.toContain("argon2");
    expect(body).not.toContain(passphrase);
  }
});

test("a rebind that fails puts the LAN setting back and says so in the log", async () => {
  harness = openHarness({
    rebind: async () => {
      throw new Error("port is busy");
    },
  });
  const response = await put(harness, "/api/settings/lan", { enabled: true, passphrase: "long enough passphrase" });
  expect(response.status).toBe(200);

  await eventually(async () => {
    const view = (await (await fetch(`${harness!.base}/api/settings`)).json()) as SettingsView;
    return !view.lan.enabled;
  });
  expect(harness.settings.get("lan.passphraseHash")).toBeNull();
  expect(harness.logs.join("\n")).toContain("port is busy");
});

test("a rebind that fails when the switch goes off keeps the switch on with the old passphrase", async () => {
  let fail = false;
  harness = openHarness({
    rebind: async () => {
      if (fail) throw new Error("port is busy");
    },
  });
  await put(harness, "/api/settings/lan", { enabled: true, passphrase: "long enough passphrase" });
  const hash = harness.settings.get("lan.passphraseHash");
  fail = true;
  await put(harness, "/api/settings/lan", { enabled: false });

  await eventually(async () => harness!.logs.length > 0);
  expect(harness.settings.get("lan.enabled")).toBe(true);
  expect(harness.settings.get("lan.passphraseHash")).toBe(hash);
});

test("the listener moves only after the answer has had time to arrive", async () => {
  harness = openHarness();
  await put(harness, "/api/settings/lan", { enabled: true, passphrase: "long enough passphrase" });
  expect(harness.rebinds).toEqual([]);
  await eventually(async () => harness!.rebinds.length === 1);
});

test("a passphrase longer than 1024 characters is an invalid body and nothing changes", async () => {
  harness = openHarness();
  const response = await put(harness, "/api/settings/lan", { enabled: true, passphrase: "x".repeat(1025) });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: { code: "api.invalid_body", data: {} } });
  expect(harness.settings.get("lan.enabled")).toBe(false);
});

const CLUSTER = "/api/settings/cluster-hosts";

function clusterRequest(base: string, method: "GET" | "POST" | "DELETE", host?: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${base}${CLUSTER}`, { method, headers, body: host === undefined ? undefined : JSON.stringify({ host }) });
}

test("the list of cluster addresses starts empty, takes and drops one address at a time, and survives reopening the database", async () => {
  const folder = await mkdtemp(join(tmpdir(), "aidm-cluster-"));
  try {
    harness = openHarness({ dataFolder: folder });
    expect(await (await clusterRequest(harness.base, "GET")).json()).toEqual({ saved: [], applied: null, engine: "not_running", editable: true });
    expect(((await (await clusterRequest(harness.base, "POST", "First.example.com:3000/")).json()) as ClusterHostsSettingView).saved).toEqual(["first.example.com:3000"]);
    await clusterRequest(harness.base, "POST", "https://10.0.0.5");
    // The same address again is one entry.
    expect(((await (await clusterRequest(harness.base, "POST", "first.example.com:3000")).json()) as ClusterHostsSettingView).saved).toEqual(["first.example.com:3000", "https://10.0.0.5"]);
    await harness.stop();
    harness = openHarness({ dataFolder: folder });
    const removed = await clusterRequest(harness.base, "DELETE", "first.example.com:3000");
    expect(((await removed.json()) as ClusterHostsSettingView).saved).toEqual(["https://10.0.0.5"]);
    expect((await clusterRequest(harness.base, "DELETE", "never.example.com")).status).toBe(200);
  } finally {
    await harness?.stop();
    harness = undefined;
    await rm(folder, { recursive: true, force: true });
  }
});

test("a refused cluster address is not saved, answered back or logged, and the list has a limit", async () => {
  harness = openHarness();
  for (const [host, code] of [
    ["http://user:fake-for-tests-7q2@node.example.com:3000", "preferences.cluster_credentials"],
    ["http://node.example.com:3000/?token=fake-for-tests-7q2", "preferences.cluster_extra_parts"],
    ["node.example.com:fake-for-tests-7q2", "preferences.cluster_port_invalid"],
    ["https://fake-for-tests-7q2.example.com:3000", "preferences.cluster_scheme_port"],
    ["fake-for-tests-7q2\r\nnode.example.com", "preferences.cluster_address_invalid"],
    [["fake-for-tests-7q2.example.com"], "api.invalid_body"],
    [null, "api.invalid_body"],
  ] as const) {
    const refused = await clusterRequest(harness.base, "POST", host);
    expect(refused.status).toBe(400);
    const text = await refused.text();
    expect((JSON.parse(text) as { error: { code: string } }).error.code).toBe(code);
    expect(text).not.toContain("fake-for-tests-7q2");
  }
  expect(harness.logs.join("\n")).not.toContain("fake-for-tests-7q2");

  for (let index = 0; index < CLUSTER_HOSTS_MAX; index++) {
    expect((await clusterRequest(harness.base, "POST", `node-${index}.example.com:3000`)).status).toBe(200);
  }
  const over = await clusterRequest(harness.base, "POST", "one-more.example.com:3000");
  expect(over.status).toBe(400);
  expect(await over.json()).toEqual({ error: { code: "preferences.cluster_too_many", data: { max: CLUSTER_HOSTS_MAX } } });
  expect(((await (await clusterRequest(harness.base, "GET")).json()) as ClusterHostsSettingView).saved).toHaveLength(CLUSTER_HOSTS_MAX);
});

lanTest("a device on the network cannot change the list of cluster addresses, even when it is signed in", async (address) => {
  harness = openHarness({ hostname: "0.0.0.0" });
  await put(harness, "/api/settings/lan", { enabled: true, passphrase: "fake-for-tests-lan1" });
  await clusterRequest(harness.base, "POST", "kept.example.com:3000");
  const remote = `http://${address}:${harness.port}`;
  const login = await fetch(`${remote}/api/auth/login`, { method: "POST", body: JSON.stringify({ passphrase: "fake-for-tests-lan1" }) });
  expect(login.status).toBe(204);
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

  // The session is good: it reads the list, and is told that it cannot change it.
  const read = await clusterRequest(remote, "GET", undefined, { cookie });
  expect(await read.json()).toMatchObject({ saved: ["kept.example.com:3000"], editable: false });
  for (const claimed of [{}, { "x-forwarded-for": "127.0.0.1" }] as Array<Record<string, string>>) {
    for (const [method, host] of [["POST", "other.example.com:3000"], ["DELETE", "kept.example.com:3000"], ["POST", "not an address"]] as const) {
      const refused = await clusterRequest(remote, method, host, { cookie, ...claimed });
      expect(refused.status).toBe(403);
      expect(await refused.json()).toEqual({ error: { code: "preferences.cluster_local_only", data: {} } });
    }
  }
  // Without a session it does not even see the list.
  expect((await clusterRequest(remote, "GET")).status).toBe(401);
  expect((await clusterRequest(remote, "POST", "other.example.com:3000")).status).toBe(401);
  const local = (await (await fetch(`${harness.base}/api/local-engine`)).json()) as LocalEngineView;
  expect(local.clusterHosts.saved).toEqual(["kept.example.com:3000"]);
});

test("a page of another site cannot change the list of cluster addresses through the operator's browser", async () => {
  harness = openHarness();
  for (const headers of [{ origin: "http://evil.example.com" }, { host: "evil.example.com" }] as Array<Record<string, string>>) {
    expect((await clusterRequest(harness.base, "POST", "other.example.com:3000", headers)).status).toBe(403);
  }
  expect(((await (await clusterRequest(harness.base, "GET")).json()) as ClusterHostsSettingView).saved).toEqual([]);
});
