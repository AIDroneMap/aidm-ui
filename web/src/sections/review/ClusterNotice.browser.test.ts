import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eventually, openHarness } from "../../../../server/testing/harness.ts";
import { assetsFromFolder } from "../../../../server/http/static-assets.ts";
import { FakeRuntime } from "../../../../test-support/fake-runtime.ts";
import { FakeTaskApi } from "../../../../test-support/fake-task-api.ts";
import { browserPath } from "../../controls/browser-path.ts";
import { startBrowser } from "../../controls/browser-start.ts";
import { findBrowserPage } from "../../controls/browser-target.ts";
import { installAudits } from "../../controls/page-audits.ts";
import texts from "../../i18n/en.json";

const words = texts as Record<string, string>;
const KEYS = { Tab: 9, Enter: 13, " ": 32, z: 90, Backspace: 8, End: 35, Home: 36, ArrowLeft: 37, ArrowRight: 39 } as const;
const HOST = "node.example.com:3000";
const TOKEN = "fake-for-tests-abc123";
const ADDRESS = `http://${HOST}/?token=${TOKEN}`;
/** What the page may show of that address. */
const SHOWN = `http://${HOST}/...`;
/** The smallest archive a finished run can hold: an empty one. */
const EMPTY_ZIP = new Uint8Array([0x50, 0x4b, 5, 6, ...new Array(18).fill(0)]);

/** Builds the interface's own entry file, styles included, as the server serves it. */
async function buildInterface(folder: string) {
  const build = await Bun.build({ entrypoints: [new URL("../../main.tsx", import.meta.url).pathname], target: "browser", plugins: [{ name: "asset-urls", setup(builder) {
    builder.onResolve({ filter: /\?url$/ }, (args) => ({ path: args.path, namespace: "asset-url" }));
    builder.onLoad({ filter: /.*/, namespace: "asset-url" }, (args) => ({ contents: `export default ${JSON.stringify(`/assets/${args.path.split("/").pop()!.replace("?url", "")}`)}`, loader: "js" }));
  } }] });
  if (!build.success) throw new Error(build.logs.join("\n"));
  for (const output of build.outputs) await Bun.write(join(folder, output.path.endsWith(".css") ? "app.css" : "app.js"), output);
  await Bun.write(join(folder, "index.html"), '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script></html>');
  return assetsFromFolder(folder);
}

test("Settings and Review say by keyboard, in both themes, whether the running engine allows the cluster address of a run", async () => {
  const folder = await mkdtemp(join(tmpdir(), "aidm-cluster-notice-"));
  const publicFiles = join(folder, "public");
  await mkdir(publicFiles);
  const h = openHarness({ runPollMs: 20, assets: await buildInterface(publicFiles), runtimes: { podman: new FakeRuntime({ versionOf: () => "2.9.0" }) }, enginePollMs: 50 });
  h.settings.set("wizard.completed", true);
  const remote = new FakeTaskApi({ info: { version: "2.9.0" } }), older = new FakeTaskApi({ info: { version: "2.7.0" } });
  await remote.start(); await older.start();
  let browser: Awaited<ReturnType<typeof startBrowser>> | undefined, socket: WebSocket | undefined;
  const pending = new Map<number, { resolve(value: any): void; reject(error: Error): void; timer: Timer }>();
  const requests: string[] = [];
  /** The cluster address of every review the page asked for, in order. */
  const reviewed: Array<string | undefined> = [];
  try {
    await fetch(`${h.base}/api/local-engine/install`, { method: "POST" });
    await eventually(async () => h.localEngine.view().state === "ready");
    // The engine is started again, so that it runs as version 2.9.0 whatever package is on offer.
    h.settings.set("local.package", { ...h.settings.get("local.package")!, packageVersion: "2.9.0" });
    const restart = async () => {
      for (const enabled of [false, true]) await fetch(`${h.base}/api/local-engine/enabled`, { method: "PUT", body: JSON.stringify({ enabled }) });
      await eventually(async () => h.localEngine.view().state === "ready");
    };
    await restart();
    const localId = h.engineStore.local()!.id;
    const remoteId = h.engineStore.addRemote({ name: "Field engine", address: remote.address, token: remote.token }).id;
    const olderId = h.engineStore.addRemote({ name: "Older engine", address: older.address, token: older.token }).id;
    const project = h.ctx.projects.create("Vineyard north", "").id;
    const change = (method: "POST" | "DELETE") => fetch(`${h.base}/api/settings/cluster-hosts`, { method, body: JSON.stringify({ host: HOST }) });

    browser = await startBrowser(await browserPath(), join(folder, "profile"), "about:blank");
    socket = new WebSocket((await findBrowserPage(Number(browser.port))).webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => { socket!.onopen = () => resolve(); socket!.onerror = () => reject(new Error("browser connection")); });
    let next = 0;
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data));
      if (message.method === "Network.requestWillBeSent") {
        const { url, postData } = message.params.request;
        requests.push(url);
        if (url.endsWith("/run-review") && postData) reviewed.push(JSON.parse(postData).options.find((option: { name: string }) => option.name === "sm-cluster")?.value);
      }
      const item = pending.get(message.id); if (!item) return;
      pending.delete(message.id); clearTimeout(item.timer);
      message.error ? item.reject(new Error(JSON.stringify(message.error))) : item.resolve(message.result);
    };
    const send = (method: string, params: object = {}) => new Promise<any>((resolve, reject) => { const id = ++next; const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timeout`)); }, 10000); pending.set(id, { resolve, reject, timer }); socket!.send(JSON.stringify({ id, method, params })); });
    const evaluate = async <T = unknown>(expression: string): Promise<T> => { const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? JSON.stringify(result.exceptionDetails)); return result.result.value as T; };
    const wait = async (condition: string, ms = 8000) => {
      try { await evaluate(`new Promise((resolve, reject) => { const end = Date.now() + ${ms}; const tick = () => (${condition}) ? resolve(true) : Date.now() > end ? reject(Error("timeout")) : setTimeout(tick, 20); tick(); })`); }
      catch { throw new Error(`Waiting for ${condition}: ${await evaluate("[...document.querySelectorAll('.notice')].map((notice) => notice.innerText).join(' | ')")}`); }
    };
    const press = async (key: keyof typeof KEYS, modifiers = 0) => {
      const common = { modifiers, key, code: key === " " ? "Space" : key, windowsVirtualKeyCode: KEYS[key] };
      await send("Input.dispatchKeyEvent", { type: "keyDown", ...common, ...(key === "Enter" ? { text: "\r" } : key === " " ? { text: " " } : {}) });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...common });
    };
    const button = (text: string) => `[...document.querySelectorAll('main button')].find((button) => button.textContent === ${JSON.stringify(text)})`;
    /** Moves the focus onto a button and presses Enter on it, as a keyboard user does. */
    const activate = async (text: string) => { await wait(`${button(text)} && !${button(text)}.disabled`); await evaluate(`${button(text)}.focus(); true`); await press("Enter"); };
    const settingsNotices = "[...document.querySelectorAll('.settings-row[data-option=\"sm-cluster\"] .notice')]";
    const reviewNotices = "[...document.querySelectorAll('[aria-labelledby=\"review-warnings\"] .notice')]";
    const says = (notices: string, code: string) => `${notices}.some((notice) => notice.textContent.includes(${JSON.stringify(words[code])}))`;
    const link = "a[href='#/preferences'][target]";
    const openSettings = async () => {
      await send("Page.navigate", { url: "about:blank" });
      await send("Page.navigate", { url: `${h.base}/#/projects/${project}/settings` });
      await wait("document.querySelector('#setting-sm-cluster') !== null");
      await evaluate(`(${installAudits.toString()})(); true`);
    };
    const type = async (text: string) => {
      await evaluate("(() => { const field = document.querySelector('#setting-sm-cluster'); field.closest('details').open = true; field.focus(); field.select(); return true; })()");
      await send("Input.insertText", { text });
    };
    const field = "document.querySelector('#setting-sm-cluster')";
    /** The field of a run that has the whole address: it can be reached and left by keyboard, and the page holds no token anywhere. */
    const hidesToken = async (label: string) => {
      await wait(`${field}?.value === ${JSON.stringify(SHOWN)}`);
      const holdsNone = async (when: string) => {
        expect(await evaluate<string>("document.documentElement.outerHTML + [...document.querySelectorAll('input')].map((input) => input.value).join(' ')"), `${label}, ${when}`).not.toContain(TOKEN);
        expect(JSON.stringify(await send("Accessibility.getFullAXTree")), `${label}, ${when}, as a screen reader gets it`).not.toContain(TOKEN);
      };
      await holdsNone("before the focus");
      await evaluate(`${field}.closest('details').open = true; [...${field}.closest('details').parentElement.closest('.settings-group').querySelectorAll('summary')][0].focus(); true`);
      for (let step = 0; step < 60 && !await evaluate<boolean>(`document.activeElement === ${field}`); step++) await press("Tab");
      expect(await evaluate<boolean>(`document.activeElement === ${field}`), `${label}, reached by Tab`).toBe(true);
      expect((await evaluate<{ ring: boolean } | null>("audits.focused()"))?.ring).toBe(true);
      // The browser selects the text of a field that Tab reaches. Typing over it changes nothing.
      expect(await evaluate<string>("getSelection().toString()")).toBe(SHOWN);
      await send("Input.insertText", { text: "x" });
      expect(await evaluate<string>(`${field}.value`)).toBe(SHOWN);
      expect(await evaluate<string>(`${field}.closest('.field').textContent`)).toContain(words["settings.cluster.hidden"]!);
      await holdsNone("with the focus");
      await press("Tab");
      expect(await evaluate<string>("document.activeElement.textContent")).toBe(words["settings.cluster.replace"]!);
      await holdsNone("after the focus");
    };
    /** The focused field while an address with a token is in it: the browser itself keeps the text from a screen reader, whatever the styles say. */
    const coversTyping = async (label: string) => {
      expect(await evaluate<unknown>(`({ focused: document.activeElement === ${field}, type: ${field}.type, autocomplete: ${field}.autocomplete, readOnly: ${field}.readOnly })`), label)
        .toEqual({ focused: true, type: "password", autocomplete: "new-password", readOnly: false });
      const { nodes } = await send("Accessibility.getFullAXTree");
      expect(JSON.stringify(nodes), `${label}, as a screen reader gets it`).not.toContain(TOKEN);
      const node = nodes.find((item: any) => item.role?.value === "textbox" && item.properties?.some((property: any) => property.name === "focused" && property.value.value));
      expect(node?.value?.value, `${label}, the value a screen reader gets`).toMatch(/^•+$/);
      expect(node?.description?.value, `${label}, where the photos go`).toContain(SHOWN);
      expect(await evaluate<string>("document.body.innerText"), label).not.toContain(TOKEN);
    };
    const drawn = async (notices: string, label: string) => {
      await evaluate("Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => {}))).then(() => true)");
      expect(await evaluate<string[]>(`${notices}.flatMap((notice) => audits.textContrast(notice))`), `text, ${label}`).toEqual([]);
      expect(await evaluate<string[]>(`${notices}.flatMap((notice) => audits.edgeContrast(notice))`), `edges, ${label}`).toEqual([]);
      expect(await evaluate<boolean>("document.documentElement.scrollWidth <= innerWidth"), `no sideways scroll, ${label}`).toBe(true);
    };
    const tabToLink = async (notices: string) => {
      for (let step = 0; step < 40; step++) {
        await press("Tab");
        if (await evaluate<boolean>(`document.activeElement.matches(${JSON.stringify(link)}) && ${notices}.some((notice) => notice.contains(document.activeElement))`)) {
          expect((await evaluate<{ ring: boolean } | null>("audits.focused()"))?.ring).toBe(true);
          return;
        }
      }
      throw new Error("Tab never reached the link to Preferences");
    };

    await send("Page.enable"); await send("Network.enable");
    for (const [theme, width] of [["light", 1280], ["dark", 420]] as const) {
      await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
      await openSettings();

      // An edit: the notice follows what is typed, before anything is sent.
      await type("https://node.example.com:3000");
      await wait(says(settingsNotices, "warn.cluster_scheme_port"));
      await type(ADDRESS);
      await wait(says(settingsNotices, "warn.cluster_unlisted"));
      await coversTyping(`pasted, ${theme}`);
      await drawn(`[${field}.closest('.settings-row')]`, `covered address, ${theme}`);
      // Typed key by key instead: the field covers the text from the first character of the hidden part on, and keeps the focus and the caret.
      await type(`http://${HOST}/`);
      expect(await evaluate<string>(`${field}.type`)).toBe("text");
      for (const character of `?token=${TOKEN}`) {
        await send("Input.insertText", { text: character });
        expect(await evaluate<string>(`${field}.type`)).toBe("password");
      }
      await coversTyping(`typed, ${theme}`);
      // It is edited like any field: from the end, from the start, and by going back to an address with nothing to hide.
      for (const key of ["Backspace", "ArrowLeft"] as const) await press(key);
      await send("Input.insertText", { text: "x" });
      await press("Backspace");
      await press("ArrowRight");
      await send("Input.insertText", { text: TOKEN.at(-1)! });
      await press("Home");
      await send("Input.insertText", { text: "x" });
      await press("Backspace");
      expect(await evaluate<string>(`${field}.value`)).toBe(ADDRESS);
      await coversTyping(`edited, ${theme}`);
      await press("End");
      for (let left = `?token=${TOKEN}`.length; left > 0; left--) await press("Backspace");
      expect(await evaluate<unknown>(`({ type: ${field}.type, value: ${field}.value, caret: ${field}.selectionStart })`)).toEqual({ type: "text", value: `http://${HOST}/`, caret: `http://${HOST}/`.length });
      // Put in the middle, the hidden part leaves the caret where it was typed.
      await type(`http://${HOST}`);
      await press("Home");
      for (let step = 0; step < "http://".length; step++) await press("ArrowRight");
      await send("Input.insertText", { text: "user:" });
      await send("Input.insertText", { text: `${TOKEN}@` });
      expect(await evaluate<unknown>(`({ type: ${field}.type, value: ${field}.value, caret: ${field}.selectionStart })`)).toEqual({ type: "password", value: `http://user:${TOKEN}@${HOST}`, caret: `http://user:${TOKEN}@`.length });
      await type(ADDRESS);
      await coversTyping(`typed over, ${theme}`);
      await press("Tab");
      await hidesToken(`typed, ${theme}`);
      // Replace, then leave without typing: the run keeps its address. Undo brings no token back.
      await press("Enter");
      expect(await evaluate<boolean>(`document.activeElement === ${field} && ${field}.value === "" && !${field}.readOnly`)).toBe(true);
      await press("z", 2);
      expect(await evaluate<string>(`${field}.value`)).toBe("");
      await press("Tab");
      await hidesToken(`left empty, ${theme}`);
      await drawn(`[${field}.closest('.settings-row')]`, `hidden address, ${theme}`);
      expect(await evaluate<string>("document.querySelector('#setting-sm-cluster').getAttribute('aria-describedby')")).toContain("setting-sm-cluster-warnings");
      expect(await evaluate<boolean>(says(settingsNotices, "warn.cluster"))).toBe(false);
      await drawn(settingsNotices, `settings, ${theme}`);
      await tabToLink(settingsNotices);

      await activate(words["settings.review"]!);
      await wait(`location.hash.endsWith('/review') && ${says(reviewNotices, "warn.cluster_unlisted")}`);
      // The option is listed once the server has answered with the new review.
      await wait(`document.querySelector('.review').textContent.includes('sm-cluster ${SHOWN}')`);
      expect(await evaluate<string>("document.body.textContent")).not.toContain(TOKEN);
      expect(reviewed.at(-1)).toBe(ADDRESS);
      await drawn(reviewNotices, `review, ${theme}`);
      await evaluate("document.querySelector('#run-name').focus(); true");
      await tabToLink(reviewNotices);

      // The list changes in Preferences: saved, then applied, then removed, then applied again.
      const reload = async (code: string) => { await activate(words["run_start.reload"]!); await wait(says(reviewNotices, code)); await drawn(reviewNotices, `${code}, ${theme}`); };
      await change("POST");
      await reload("warn.cluster_waits");
      await restart();
      await reload("warn.cluster_allowed");
      expect(await evaluate<number>(`${reviewNotices}.filter((notice) => notice.querySelector('a')).length`)).toBe(0);
      await change("DELETE");
      await reload("warn.cluster_removed");
      await restart();
      await reload("warn.cluster_unlisted");
    }

    // The link opens another tab, so the edits of this run stay, and a second press uses the same tab.
    await evaluate("document.querySelector('#run-name').focus(); true");
    await tabToLink(reviewNotices);
    const preferences = async () => (await send("Target.getTargets")).targetInfos.filter((target: { url: string }) => target.url === `${h.base}/#/preferences`) as Array<{ targetId: string }>;
    await press("Enter");
    await eventually(async () => (await preferences()).length === 1);
    await press("Enter");
    await Bun.sleep(500);
    const tabs = await preferences();
    expect(tabs).toHaveLength(1);
    // Closed as an operator would: its live updates hold connections, of which the browser gives this server six.
    await send("Target.closeTarget", { targetId: tabs[0]!.targetId });
    await activate(words["settings.back"]!);
    await hidesToken("back from Review");

    // Another engine, with the same edit: a remote one keeps its own list, and an older one has none.
    const choose = (id: number) => evaluate(`(() => { const select = document.querySelector('#run-engine'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, '${id}'); select.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await choose(remoteId);
    await wait(`${says(settingsNotices, "warn.cluster_remote")} && ${says(settingsNotices, "warn.cluster")}`);
    expect(await evaluate<number>(`${settingsNotices}.filter((notice) => notice.querySelector('a')).length`)).toBe(0);
    await choose(olderId);
    await wait(`${settingsNotices}.length === 1 && ${says(settingsNotices, "warn.cluster")}`);
    await choose(localId);
    await wait(says(settingsNotices, "warn.cluster_unlisted"));

    // A saved preset and a settings file are read like an edit, and give no permission.
    const file = { options: [{ name: "sm-cluster", value: ADDRESS }], preset: "Field cluster", engineVersion: null };
    expect((await fetch(`${h.base}/api/presets`, { method: "POST", body: JSON.stringify(file) })).ok).toBe(true);
    await openSettings();
    expect(await evaluate<number>(`${settingsNotices}.length`)).toBe(0);
    await wait("document.querySelector('.preset-choice input') !== null && !document.querySelector('.preset-choice input').matches(':disabled')");
    await evaluate("document.querySelector('.preset-choice input').focus(); true");
    await press(" ");
    await wait(says(settingsNotices, "warn.cluster_unlisted"));
    await hidesToken("a saved preset");
    // Another address, typed after the button: it is shown while and after it is typed, and the run gets it.
    await press("Enter");
    await send("Input.insertText", { text: "http://other.example.com:3000" });
    await press("Tab");
    expect(await evaluate<boolean>(`${field}.value === "http://other.example.com:3000" && !${field}.readOnly`)).toBe(true);
    await activate(words["settings.review"]!);
    await wait("document.querySelector('.review')?.textContent.includes('sm-cluster http://other.example.com:3000')");
    expect(reviewed.at(-1)).toBe("http://other.example.com:3000");

    const path = join(folder, "settings.json");
    await Bun.write(path, JSON.stringify(file));
    await openSettings();
    await wait("document.querySelector('input[type=file]') !== null && !document.querySelector('input[type=file]').disabled");
    await send("DOM.enable");
    const { root } = await send("DOM.getDocument");
    const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector: "input[type=file]" });
    await send("DOM.setFileInputFiles", { nodeId, files: [path] });
    await wait(says(settingsNotices, "warn.cluster_unlisted"));
    await hidesToken("a settings file");
    await activate(words["settings.review"]!);
    await wait(says(reviewNotices, "warn.cluster_unlisted"));

    // Run again: the settings of an earlier run come back with the whole address, and the engine gets it.
    const post = async (path: string, body: object) => (await fetch(`${h.base}/api/projects/${project}/${path}`, { method: "POST", body: JSON.stringify(body) })).json() as Promise<any>;
    const photo = Buffer.from("synthetic photo"), sha256 = createHash("sha256").update(photo).digest("hex");
    const upload = await post("uploads", { name: "photo.jpg", size: photo.length, sha256 });
    await fetch(`${h.base}/api/projects/${project}/uploads/${upload.id}/chunks/0`, { method: "PUT", headers: { "x-chunk-sha256": sha256 }, body: photo });
    await post(`uploads/${upload.id}/complete`, {});
    const settings = { engineId: remoteId, preset: "custom", options: file.options };
    const { revision } = await post("run-review", settings);
    const first = await post("runs", { ...settings, name: "First", revision });
    const sent = (id: number) => (remote.tasks.get(h.runs.get(id)?.taskUuid ?? "")?.options as typeof file.options | undefined)?.find((option) => option.name === "sm-cluster")?.value;
    await eventually(async () => h.runs.get(first.id)?.state === "queued");
    expect(sent(first.id)).toBe(ADDRESS);
    remote.setTask(h.runs.get(first.id)!.taskUuid!, { statusCode: 40, results: EMPTY_ZIP });
    await eventually(async () => h.runs.get(first.id)?.state === "completed");
    await send("Page.navigate", { url: "about:blank" });
    await send("Page.navigate", { url: `${h.base}/#/projects/${project}/runs` });
    await wait("document.querySelector('.run-row button') !== null");
    await evaluate(`(${installAudits.toString()})(); document.querySelector('.run-row button').focus(); true`);
    await press("Enter");
    await activate(words["run_manage.again"]!);
    await hidesToken("Run again");
    await activate(words["settings.review"]!);
    await wait(says(reviewNotices, "warn.cluster_remote"));
    expect(await evaluate<string>("document.body.textContent")).not.toContain(TOKEN);
    await activate(words["review.start"]!);
    await wait("/^#\\/runs\\//.test(location.hash)");
    const second = Number(await evaluate<string>("location.hash.split('/').pop()"));
    await eventually(async () => h.runs.get(second)?.state === "queued");
    expect(second).not.toBe(first.id);
    expect(sent(second)).toBe(ADDRESS);
    expect(h.settings.get("local.clusterHosts")).toEqual([]);
    expect(requests.filter((url) => !/^(data|blob|about):/.test(url)).every((url) => url.startsWith(h.base))).toBe(true);
  } finally {
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error("test finished")); }
    socket?.close(); await browser?.stop(); await h.stop(); await remote.stop(); await older.stop(); await rm(folder, { recursive: true, force: true });
  }
}, 120000);
