import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assetsFromFolder } from "../../../server/http/static-assets.ts";
import { eventually, openHarness } from "../../../server/testing/harness.ts";
import { FakeRuntime } from "../../../test-support/fake-runtime.ts";
import { browserPath } from "../controls/browser-path.ts";
import { startBrowser } from "../controls/browser-start.ts";
import { findBrowserPage } from "../controls/browser-target.ts";
import { installAudits } from "../controls/page-audits.ts";

const KEYS = { Tab: 9, Enter: 13 } as const;

/** Builds the interface's own entry file, styles included, as the server serves it. */
async function buildInterface(folder: string) {
  const build = await Bun.build({ entrypoints: [new URL("../main.tsx", import.meta.url).pathname], target: "browser", plugins: [{ name: "asset-urls", setup(builder) {
    builder.onResolve({ filter: /\?url$/ }, (args) => ({ path: args.path, namespace: "asset-url" }));
    builder.onLoad({ filter: /.*/, namespace: "asset-url" }, (args) => ({ contents: `export default ${JSON.stringify(`/assets/${args.path.split("/").pop()!.replace("?url", "")}`)}`, loader: "js" }));
  } }] });
  if (!build.success) throw new Error(build.logs.join("\n"));
  for (const output of build.outputs) await Bun.write(join(folder, output.path.endsWith(".css") ? "app.css" : "app.js"), output);
  await Bun.write(join(folder, "index.html"), '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script></html>');
  return assetsFromFolder(folder);
}

test("the trusted cluster addresses are changed by keyboard in both themes, wait for the next engine start, and follow it", async () => {
  const folder = await mkdtemp(join(tmpdir(), "aidm-cluster-browser-"));
  const publicFiles = join(folder, "public");
  await mkdir(publicFiles);
  const h = openHarness({ assets: await buildInterface(publicFiles), runtimes: { podman: new FakeRuntime() }, enginePollMs: 50 });
  h.settings.set("wizard.completed", true);
  let browser: Awaited<ReturnType<typeof startBrowser>> | undefined, socket: WebSocket | undefined;
  const pending = new Map<number, { resolve(value: any): void; reject(error: Error): void; timer: Timer }>();
  try {
    await fetch(`${h.base}/api/local-engine/install`, { method: "POST" });
    await eventually(async () => h.localEngine.view().state === "ready");
    // The package on offer may be older than the list; this test is about one that reads it.
    const installed = h.settings.get("local.package");
    if (installed === null) throw new Error("The engine was not installed.");
    h.settings.set("local.package", { ...installed, packageVersion: "2.9.0" });

    browser = await startBrowser(await browserPath(), join(folder, "profile"), "about:blank");
    socket = new WebSocket((await findBrowserPage(Number(browser.port))).webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => { socket!.onopen = () => resolve(); socket!.onerror = () => reject(new Error("browser connection")); });
    let next = 0;
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data));
      const item = pending.get(message.id); if (!item) return;
      pending.delete(message.id); clearTimeout(item.timer);
      message.error ? item.reject(new Error(JSON.stringify(message.error))) : item.resolve(message.result);
    };
    const send = (method: string, params: object = {}) => new Promise<any>((resolve, reject) => { const id = ++next; const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timeout`)); }, 10000); pending.set(id, { resolve, reject, timer }); socket!.send(JSON.stringify({ id, method, params })); });
    const evaluate = async <T = unknown>(expression: string): Promise<T> => { const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? JSON.stringify(result.exceptionDetails)); return result.result.value as T; };
    const wait = async (condition: string, ms = 8000) => {
      try { await evaluate(`new Promise((resolve, reject) => { const end = Date.now() + ${ms}; const tick = () => (${condition}) ? resolve(true) : Date.now() > end ? reject(Error("timeout")) : setTimeout(tick, 20); tick(); })`); }
      catch { throw new Error(`Waiting for ${condition}: ${await evaluate("document.querySelector('[aria-labelledby=cluster-title]')?.innerText")}`); }
    };
    const press = async (key: keyof typeof KEYS) => {
      const common = { key, code: key, windowsVirtualKeyCode: KEYS[key] };
      await send("Input.dispatchKeyEvent", { type: "keyDown", ...common, ...(key === "Enter" ? { text: "\r" } : {}) });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...common });
    };
    const tabTo = async (selector: string, limit = 60) => {
      for (let step = 0; step < limit; step++) {
        await press("Tab");
        const focus = await evaluate<{ ring: boolean; where: string } | null>("audits.focused()");
        if (focus) expect(focus.ring, `focus ring on ${focus.where}`).toBe(true);
        if (await evaluate<boolean>(`document.activeElement?.matches(${JSON.stringify(selector)}) ?? false`)) return;
      }
      throw new Error(`Tab never reached ${selector}`);
    };
    const section = "document.querySelector('[aria-labelledby=cluster-title]')";
    const drawn = async (label: string) => {
      // A button fades between its colours; what counts is how it looks once it has.
      await evaluate("Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => {}))).then(() => true)");
      expect(await evaluate<string[]>(`audits.textContrast(${section})`), `text, ${label}`).toEqual([]);
      expect(await evaluate<string[]>(`audits.edgeContrast(${section})`), `edges, ${label}`).toEqual([]);
      expect(await evaluate<boolean>("document.documentElement.scrollWidth <= innerWidth"), `no sideways scroll, ${label}`).toBe(true);
    };
    const row = (host: string) => `[...document.querySelectorAll('.cluster-hosts li')].find((row) => row.querySelector('code').textContent === '${host}')`;
    const pill = (host: string) => `${row(host)}?.querySelector('.status-pill')?.textContent`;
    const restart = async () => {
      for (const enabled of [false, true]) await fetch(`${h.base}/api/local-engine/enabled`, { method: "PUT", body: JSON.stringify({ enabled }) });
    };

    await send("Page.enable");
    for (const [theme, width] of [["light", 1280], ["dark", 420]] as const) {
      await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
      await send("Page.navigate", { url: "about:blank" });
      await send("Page.navigate", { url: `${h.base}/#/preferences` });
      await wait("document.querySelector('#cluster-host') !== null");
      await evaluate(`(${installAudits.toString()})(); true`);
      expect(await evaluate<string>(`${section}.innerText`)).toContain("The list is empty.");
      await drawn(`empty, ${theme}`);

      // A refused address keeps the focus in its field, with the reason at the field and nothing saved.
      await tabTo("#cluster-host");
      await send("Input.insertText", { text: "https://node.example.com:3000" });
      await press("Enter");
      await wait("document.querySelector('#cluster-host-error')?.textContent.startsWith('The engine uses https:// only on port 443')");
      expect(await evaluate("document.activeElement.id")).toBe("cluster-host");
      expect(await evaluate("document.activeElement.getAttribute('aria-invalid')")).toBe("true");
      expect(await evaluate<string>("document.activeElement.getAttribute('aria-describedby')")).toContain("cluster-host-error");
      expect(h.settings.get("local.clusterHosts")).toEqual([]);
      await drawn(`refused, ${theme}`);

      // Corrected, it is saved, and the running engine goes on with the list it has.
      await evaluate("document.activeElement.select()");
      await send("Input.insertText", { text: "node.example.com:3000" });
      await press("Enter");
      await wait(`${pill("node.example.com:3000")} === 'Waits for the next engine start'`);
      await wait("document.activeElement.id === 'cluster-host' && document.activeElement.value === ''");
      expect(await evaluate<string>(`${section}.querySelector('.notice').innerText`)).toContain("The running engine still uses the previous list.");
      expect(await evaluate("document.querySelector('#cluster-host-error')")).toBeNull();
      await drawn(`added, ${theme}`);

      // The open page follows the start of the engine by itself.
      await restart();
      await wait(`${pill("node.example.com:3000")} === 'In use' && ${section}.querySelector('.notice') === null`);
      await drawn(`in use, ${theme}`);

      // Removed by keyboard: it stays in view as long as the engine has it, and the focus does not get lost.
      await evaluate("document.querySelector('#cluster-list-title').focus()");
      await tabTo("[aria-label='Remove node.example.com:3000']");
      await press("Enter");
      await wait(`${pill("node.example.com:3000")} === 'In use until the next engine start' && document.activeElement?.id === 'cluster-list-title'`);
      expect(await evaluate(`${row("node.example.com:3000")}.querySelector('button')`)).toBeNull();
      expect(h.settings.get("local.clusterHosts")).toEqual([]);
      await drawn(`removed, ${theme}`);
      await restart();
      await wait(`${row("node.example.com:3000")} === undefined`);
    }
  } finally {
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error("test finished")); }
    socket?.close(); await browser?.stop(); await h.stop(); await rm(folder, { recursive: true, force: true });
  }
}, 90000);
