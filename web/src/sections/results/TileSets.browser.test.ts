import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assetsFromFolder } from "../../../../server/http/static-assets.ts";
import { eventually, openHarness } from "../../../../server/testing/harness.ts";
import { FakeTaskApi } from "../../../../test-support/fake-task-api.ts";
import { writeStoredZip } from "../../../../test-support/stored-zip-writer.ts";
import { browserPath } from "../../controls/browser-path.ts";
import { startBrowser } from "../../controls/browser-start.ts";
import { findBrowserPage } from "../../controls/browser-target.ts";
import { installAudits } from "../../controls/page-audits.ts";
import texts from "../../i18n/en.json";

const words = texts as Record<string, string>;

/** Builds the production entry, with a plain address standing in for the build tool's `?url` imports. */
async function productionAssets(folder: string) {
  const built = await Bun.build({ entrypoints: [new URL("../../main.tsx", import.meta.url).pathname], target: "browser", plugins: [{ name: "asset-urls", setup(builder) {
    builder.onResolve({ filter: /\?url$/ }, args => ({ path: args.path, namespace: "asset-url" }));
    builder.onLoad({ filter: /.*/, namespace: "asset-url" }, () => ({ contents: 'export default "/asset"', loader: "js" }));
  } }] });
  if (!built.success) throw new Error(built.logs.join("\n"));
  for (const output of built.outputs) await Bun.write(join(folder, output.path.endsWith(".css") ? "app.css" : "app.js"), output);
  await Bun.write(join(folder, "index.html"), '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script></html>');
  return assetsFromFolder(folder);
}

test("a split run with 3D Tiles is explained in Review, and Results names the sets its archive holds, by keyboard and in both themes", async () => {
  const folder = await mkdtemp(join(tmpdir(), "aidm-tile-sets-"));
  const publicFiles = join(folder, "public"); await mkdir(publicFiles); await mkdir(join(folder, "data"));
  const h = openHarness({ dataFolder: join(folder, "data"), assets: await productionAssets(publicFiles), runPollMs: 10 });
  h.settings.set("wizard.completed", true);
  const engine = new FakeTaskApi({ info: { version: "2.9.0" } }); await engine.start();
  h.engineStore.addRemote({ name: "Field engine", address: engine.address, token: engine.token });
  const project = h.ctx.projects.create("Vineyard north", "").id;
  for (const name of ["one.jpg", "two.jpg"]) {
    const bytes = Buffer.from(`synthetic photo ${name}`), sha256 = createHash("sha256").update(bytes).digest("hex");
    const upload = await (await fetch(`${h.base}/api/projects/${project}/uploads`, { method: "POST", body: JSON.stringify({ name, size: bytes.length, sha256 }) })).json() as { id: string };
    await fetch(`${h.base}/api/projects/${project}/uploads/${upload.id}/chunks/0`, { method: "PUT", headers: { "x-chunk-sha256": sha256 }, body: bytes });
    await fetch(`${h.base}/api/projects/${project}/uploads/${upload.id}/complete`, { method: "POST" });
  }

  let browser: Awaited<ReturnType<typeof startBrowser>> | undefined, socket: WebSocket | undefined;
  const pending = new Map<number, { resolve(value: any): void; reject(error: Error): void; timer: Timer }>();
  try {
    browser = await startBrowser(await browserPath(), join(folder, "profile"), "about:blank");
    socket = new WebSocket((await findBrowserPage(Number(browser.port))).webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => { socket!.onopen = () => resolve(); socket!.onerror = () => reject(Error("Browser connection failed")); });
    let next = 0;
    socket.onmessage = event => {
      const message = JSON.parse(String(event.data));
      const item = pending.get(message.id); if (!item) return;
      pending.delete(message.id); clearTimeout(item.timer);
      message.error ? item.reject(Error(JSON.stringify(message.error))) : item.resolve(message.result);
    };
    const send = (method: string, params: object = {}) => new Promise<any>((resolve, reject) => { const id = ++next; const timer = setTimeout(() => { pending.delete(id); reject(Error(`${method} timeout`)); }, 10000); pending.set(id, { resolve, reject, timer }); socket!.send(JSON.stringify({ id, method, params })); });
    const evaluate = async <T = unknown>(expression: string): Promise<T> => { const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? JSON.stringify(result.exceptionDetails)); return result.result.value; };
    const wait = async (condition: string) => {
      try { await evaluate(`new Promise((resolve,reject) => { const end=Date.now()+8000; const check=()=>(${condition})?resolve(true):Date.now()>end?reject(Error('timeout')):setTimeout(check,20);check(); })`); }
      catch { throw Error(`Waiting for ${condition}: ${await evaluate("document.querySelector('main')?.innerText")}`); }
    };
    const press = async (key: "Tab" | "Enter" | " ") => {
      const [code, keyCode, text] = { Tab: ["Tab", 9, undefined], Enter: ["Enter", 13, "\r"], " ": ["Space", 32, " "] }[key] as [string, number, string | undefined];
      await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: keyCode, ...(text ? { text } : {}) });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode });
    };
    const focus = async (selector: string) => { await wait(`document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled`); await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus(); true`); };
    const button = (text: string) => `[...document.querySelectorAll('button')].find(el => el.textContent === ${JSON.stringify(text)})`;
    const activate = async (text: string) => { await wait(`${button(text)} && !${button(text)}.disabled`); await evaluate(`${button(text)}.focus(); true`); await press("Enter"); };
    const items = (selector: string) => evaluate<string[]>(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(el => el.textContent)`);
    /** Both themes keep the text readable and nothing makes the page wider than the window. */
    const checkThemes = async (selector: string) => {
      await evaluate("(installAudits => { installAudits(); return true; })(" + installAudits.toString() + ")");
      for (const theme of ["light", "dark"]) {
        await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
        await wait(`getComputedStyle(document.documentElement).backgroundColor === ${JSON.stringify(theme === "light" ? "rgb(255, 255, 255)" : "rgb(20, 22, 20)")}`);
        // The controls fade from one theme's colours to the other's.
        await wait("document.getAnimations().length === 0");
        expect(await evaluate(`audits.textContrast(document.querySelector(${JSON.stringify(selector)}))`)).toEqual([]);
        expect(await evaluate("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
      }
    };
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

    // 3D Tiles on and a split below the photo count, both by keyboard.
    await send("Page.navigate", { url: `${h.base}/#/projects/${project}/settings` });
    await focus("#setting-3d-tiles"); await press(" ");
    await focus('[data-group="expert"] .settings-fold > summary'); await press("Enter");
    await focus("#setting-split"); await evaluate("document.querySelector('#setting-split').select(); true"); await send("Input.insertText", { text: "1" });
    await wait("document.querySelector('[data-option=\"split\"] .settings-dot') && document.querySelector('[data-option=\"3d-tiles\"] .settings-dot')");
    await activate(words["settings.review"]!);
    await wait(`document.querySelector('section[aria-labelledby="review-outputs"]')?.textContent.includes(${JSON.stringify(words["review.tiles_split.point-cloud"])})`);
    const requested = await items(`section[aria-labelledby="review-outputs"] ul:first-of-type li`);
    expect(requested).toContain(words["run_start.output.3d-tiles-point-cloud"]!);
    expect(requested).not.toContain(words["run_start.output.3d-tiles-simple-model"]!);
    await checkThemes(".review");
    await activate(words["review.start"]!);
    await wait("/^#\\/runs\\/\\d+$/.test(location.hash)");
    await eventually(async () => engine.tasks.size === 1 && [...engine.tasks.values()][0]!.committed);

    // The engine ends with the point cloud tiles whole and a model set that lost its tileset.json.
    const archive = join(folder, "results.zip"), text = (value: string) => new TextEncoder().encode(value);
    writeStoredZip(archive, [
      { name: "odm_report/report.pdf", data: text("report") },
      { name: "3d_tiles/pointcloud/tileset.json", data: text("{}") }, { name: "3d_tiles/pointcloud/0-0-0-0.pnts", data: text("points") },
      { name: "3d_tiles/model/root.b3dm", data: text("model") },
    ]);
    const run = h.runs.latestForProject(project)!;
    engine.setTask([...engine.tasks.keys()][0]!, { statusCode: 40, processingTime: 1000, output: ["Finished"], results: new Uint8Array(await Bun.file(archive).arrayBuffer()) });
    await eventually(async () => h.tracker.view(run.id)?.resultsAvailable === true);
    await send("Page.navigate", { url: `${h.base}/#/projects/${project}/results` });
    await wait("document.querySelector('main .results-run-facts') && document.querySelector('main .tile-sets')");
    expect(await items("main .tile-sets li strong")).toEqual([words["results.tiles.model"]!, words["results.tiles.point-cloud"]!]);
    expect(await items("main .tile-sets li code")).toEqual(["3d_tiles/model", "3d_tiles/pointcloud"]);
    expect((await items("main .tile-sets li")).map(item => item.includes(words["results.tiles_incomplete"]!))).toEqual([true, false]);
    await checkThemes("main");

    // The archive the text names is reached with Tab, with a visible focus, and holds the tiles.
    await focus("main a");
    const onArchive = `document.activeElement?.getAttribute("href") === "/api/runs/${run.id}/results"`;
    for (let step = 0; step < 10 && !(await evaluate(onArchive)); step++) await press("Tab");
    expect(await evaluate(onArchive)).toBe(true);
    expect(await evaluate("getComputedStyle(document.activeElement).outlineStyle")).not.toBe("none");
    expect(await evaluate("document.activeElement.textContent.trim()")).toBe(words["results.archive"]!);
    expect(words["results.tiles_help"]).toContain(words["results.archive"]!);
  } finally {
    for (const item of pending.values()) clearTimeout(item.timer);
    socket?.close(); await browser?.stop(); await h.stop(); await engine.stop();
    await rm(folder, { recursive: true, force: true });
  }
}, 60_000);
