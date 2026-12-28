import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeStoredZip } from "../../test-support/stored-zip-writer.ts";
import { folderSnapshot } from "../../test-support/import-folder.ts";
import { TaskClient } from "../task-api/task-client.ts";
import { FakeTaskApi } from "../../test-support/fake-task-api.ts";
import { eventually, openHarness, type Harness } from "../testing/harness.ts";
import type { RunView } from "../../shared/api-types.ts";
import type { RunReviewView } from "../../shared/run-review.ts";

let h: Harness, api: FakeTaskApi, project: number, engine: number;
const send = (method: string, path: string, body?: unknown) => fetch(h.base + path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
async function upload(name: string, text: string) {
  const bytes = Buffer.from(text), sha256 = createHash("sha256").update(bytes).digest("hex");
  const path = `/api/projects/${project}/uploads`;
  const session = await (await send("POST", path, { name, sha256, size: bytes.length })).json() as { id: string };
  expect((await fetch(`${h.base}${path}/${session.id}/chunks/0`, { method: "PUT", body: bytes, headers: { "x-chunk-sha256": sha256 } })).status).toBe(204);
  expect((await send("POST", `${path}/${session.id}/complete`)).status).toBe(200);
}
async function initial() {
  await upload("first.jpg", "first synthetic photo");
  const review = await (await send("GET", `/api/projects/${project}/run-review?engineId=${engine}&preset=quick-map`)).json() as RunReviewView;
  const response = await send("POST", `/api/projects/${project}/runs`, { engineId: engine, preset: "quick-map", name: "Original", revision: review.revision });
  expect(response.status).toBe(202);
  const run = await response.json() as RunView;
  await eventually(async () => h.runs.get(run.id)?.state === "queued");
  return h.runs.get(run.id)!;
}
beforeEach(async () => {
  api = new FakeTaskApi(); await api.start(); h = openHarness({ runPollMs: 10 });
  project = h.ctx.projects.create("Field", "").id;
  engine = h.engineStore.addRemote({ name: "First engine", address: api.address, token: api.token }).id;
});
afterEach(async () => { await h.stop(); await api.stop(); });

test("retry restarts the same task without uploads and retains the original options and log", async () => {
  const original = await initial();
  api.setTask(original.taskUuid!, { statusCode: 30, errorMessage: "Processing failed", output: ["Original log"] });
  await eventually(async () => h.runs.get(original.id)?.state === "failed");
  const response = await send("POST", `/api/runs/${original.id}/retry`);
  expect(response.status).toBe(202);
  const retry = await response.json() as RunView;
  expect(retry.id).not.toBe(original.id);
  await eventually(async () => h.runs.get(retry.id)?.state === "queued");
  expect(h.runs.get(retry.id)).toMatchObject({ options: original.options, taskUuid: original.taskUuid });
  expect(api.uploads).toHaveLength(1);
  expect(api.tasks.size).toBe(1);
  expect(h.tracker.log(original.id, 0).lines).toEqual(["Original log"]);
  expect(h.tracker.log(retry.id, 0).lines).toEqual([]);
  expect(h.runs.get(original.id)?.state).toBe("failed");
});

test.each(["retry", "again"] as const)("%s from an older attempt protects the completed task owner's unsaved archive", async action => {
  const original = await initial();
  api.setTask(original.taskUuid!, { statusCode: 30 });
  await eventually(async () => h.runs.get(original.id)?.state === "failed");
  const retry = await (await send("POST", `/api/runs/${original.id}/retry`)).json() as RunView;
  await eventually(async () => h.runs.get(retry.id)?.state === "queued");
  api.setTask(original.taskUuid!, { statusCode: 40, results: null, output: ["Completed retry"] });
  await eventually(async () => h.tracker.view(retry.id)?.results?.state === "failed");
  const restarts = api.requests.filter(request => request.path === "/task/restart").length;
  const body = { engineId: engine, preset: "custom", sourceRunId: original.id };
  const repeat = async () => {
    if (action === "retry") return send("POST", `/api/runs/${original.id}/retry`);
    const review = await (await send("POST", `/api/projects/${project}/run-review`, body)).json() as RunReviewView;
    return send("POST", `/api/projects/${project}/runs`, { ...body, name: "Older attempt", revision: review.revision });
  };
  const blockedReview = await (await send("POST", `/api/projects/${project}/run-review`, body)).json() as RunReviewView;
  expect(blockedReview.blocked?.code).toBe("run.results_not_ready");
  const response = await repeat();
  expect(response.status).toBe(409);
  expect((await response.json()).error.code).toBe("run.results_not_ready");
  expect(api.requests.filter(request => request.path === "/task/restart")).toHaveLength(restarts);
  expect(h.runs.get(retry.id)?.taskRetired).toBe(false);
  expect(api.tasks.get(original.taskUuid!)?.statusCode).toBe(40);
  expect(h.runs.list(project, 0, 20)).toHaveLength(2);

  const fixture = join(h.dataFolder, "completed-retry.zip");
  writeStoredZip(fixture, [{ name: "odm_report/report.pdf", data: Buffer.from("completed retry report") }]);
  const archive = await readFile(fixture);
  api.setTask(original.taskUuid!, { results: archive });
  expect((await send("POST", `/api/runs/${retry.id}/results`)).status).toBe(202);
  await eventually(async () => h.tracker.view(retry.id)?.resultsAvailable === true);
  const allowed = await repeat();
  expect(allowed.status).toBe(202);
  const next = await allowed.json() as RunView;
  await eventually(async () => h.runs.get(next.id)?.state === "queued");
  expect(h.runs.get(retry.id)?.taskRetired).toBe(true);
  expect(Buffer.from(await (await send("GET", `/api/runs/${retry.id}/results`)).arrayBuffer())).toEqual(archive);
  expect(h.tracker.log(retry.id, 0).lines).toEqual(["Completed retry"]);
  expect(api.uploads).toHaveLength(1);
});

test.each(["deleted", "missing"] as const)("an older retry can continue when the completed owner's archive is %s", async disposition => {
  const original = await initial();
  api.setTask(original.taskUuid!, { statusCode: 30 });
  await eventually(async () => h.runs.get(original.id)?.state === "failed");
  const retry = await (await send("POST", `/api/runs/${original.id}/retry`)).json() as RunView;
  await eventually(async () => h.runs.get(retry.id)?.state === "queued");
  api.setTask(original.taskUuid!, { statusCode: 40, results: null });
  await eventually(async () => h.tracker.view(retry.id)?.results?.state === "failed");
  if (disposition === "deleted") {
    expect((await send("DELETE", `/api/runs/${retry.id}/results`)).status).toBe(200);
  } else {
    api.tasks.delete(original.taskUuid!);
  }
  const response = await send("POST", `/api/runs/${original.id}/retry`);
  expect(response.status).toBe(202);
  const next = await response.json() as RunView;
  await eventually(async () => h.runs.get(next.id)?.state === "queued");
  expect(api.uploads).toHaveLength(disposition === "deleted" ? 1 : 2);
  expect(h.runs.get(next.id)?.taskUuid === original.taskUuid).toBe(disposition === "deleted");
  expect(h.runs.get(retry.id)?.state).toBe("completed");
});

test("a missing task is recreated from the original uploads after the project changes", async () => {
  const original = await initial();
  api.setTask(original.taskUuid!, { statusCode: 30 });
  await eventually(async () => h.runs.get(original.id)?.state === "failed");
  const originalImages = [...api.tasks.get(original.taskUuid!)!.images];
  await upload("later.jpg", "a later flight");
  api.tasks.delete(original.taskUuid!);
  const response = await send("POST", `/api/runs/${original.id}/retry`);
  expect(response.status).toBe(202);
  const retry = await response.json() as RunView;
  await eventually(async () => h.runs.get(retry.id)?.state === "queued");
  const next = h.runs.get(retry.id)!;
  expect(next.taskUuid).not.toBe(original.taskUuid);
  expect(api.tasks.get(next.taskUuid!)?.images).toEqual(originalImages);
  expect(api.tasks.get(next.taskUuid!)?.options).toEqual(original.options);
  expect(api.uploads).toHaveLength(2);
});

test("run again reviews original photos, restarts with changed settings and creates a task on another engine", async () => {
  const original = await initial();
  api.setTask(original.taskUuid!, { statusCode: 30 });
  await eventually(async () => h.runs.get(original.id)?.state === "failed");
  await upload("later.jpg", "later photos");
  const again = async (engineId: number, value: number) => {
    const body = { engineId, preset: "custom", sourceRunId: original.id, options: [{ name: "orthophoto-resolution", value }] };
    const response = await send("POST", `/api/projects/${project}/run-review`, body);
    expect(response.status).toBe(200);
    const review = await response.json() as RunReviewView;
    expect(review.photos.included).toBe(1);
    const started = await send("POST", `/api/projects/${project}/runs`, { ...body, name: "Another run", revision: review.revision });
    expect(started.status).toBe(202);
    const run = await started.json() as RunView;
    await eventually(async () => h.runs.get(run.id)?.state === "queued");
    return h.runs.get(run.id)!;
  };
  const changed = await again(engine, 8);
  expect(changed.taskUuid).toBe(original.taskUuid);
  expect(api.tasks.get(changed.taskUuid!)?.options).toContainEqual({ name: "orthophoto-resolution", value: 8 });
  expect(api.uploads).toHaveLength(1);
  const other = new FakeTaskApi(); await other.start();
  try {
    const id = h.engineStore.addRemote({ name: "Other engine", address: other.address, token: other.token }).id;
    const remote = await again(id, 9);
    expect(remote.engineId).toBe(id);
    expect(other.tasks.size).toBe(1);
    expect(other.uploads).toHaveLength(1);
    expect(other.requests.some(request => request.path === "/task/restart")).toBe(false);
    expect(other.tasks.get(remote.taskUuid!)?.options).toContainEqual({ name: "orthophoto-resolution", value: 9 });
  } finally { await other.stop(); }
});

test("project run history is newest first and delete removes its engine task and record", async () => {
  const original = await initial();
  api.setTask(original.taskUuid!, { statusCode: 30 });
  await eventually(async () => h.runs.get(original.id)?.state === "failed");
  const retry = await (await send("POST", `/api/runs/${original.id}/retry`)).json() as RunView;
  await eventually(async () => h.runs.get(retry.id)?.state === "queued");
  const response = await send("GET", `/api/projects/${project}/runs`);
  expect(response.status).toBe(200);
  expect((await response.json()).runs.map((run: RunView) => run.id)).toEqual([retry.id, original.id]);
  expect((await send("DELETE", `/api/runs/${original.id}`)).status).toBe(409);
  expect((await send("DELETE", `/api/runs/${retry.id}`)).status).toBe(204);
  expect(api.tasks.size).toBe(0);
  expect(h.runs.get(retry.id)).toBeNull();
  expect(h.runs.get(original.id)?.state).toBe("failed");
  expect((await send("DELETE", `/api/runs/${original.id}`)).status).toBe(204);
});

test("waiting shows the engine total rather than counting this interface's runs", async () => {
  api.info.taskQueueCount = 7;
  const original = await initial();
  await eventually(async () => h.tracker.view(original.id)?.queueCount === 8);
  expect(api.requests.some(request => request.path === "/info")).toBe(true);
});

test("an active task lost by the engine is recovered without operator action", async () => {
  const original = await initial();
  api.tasks.delete(original.taskUuid!);
  await eventually(async () => h.runs.get(original.id)?.taskUuid !== original.taskUuid && h.runs.get(original.id)?.state === "queued");
  expect(api.tasks.size).toBe(1);
  expect(api.uploads).toHaveLength(2);
  expect(h.runs.get(original.id)?.options).toEqual(original.options);
});

test("rerunning a completed task preserves its archive and deletion removes only the chosen run", async () => {
  const original = await initial();
  const fixture = join(h.dataFolder, "archive.zip");
  writeStoredZip(fixture, [{ name: "odm_report/report.pdf", data: Buffer.from("original report") }]);
  const archive = await readFile(fixture);
  api.setTask(original.taskUuid!, { statusCode: 40, results: archive, output: ["Finished original"] });
  await eventually(async () => h.tracker.view(original.id)?.resultsAvailable === true);
  const body = { engineId: engine, preset: "custom", sourceRunId: original.id, options: [{ name: "orthophoto-resolution", value: 8 }] };
  const review = await (await send("POST", `/api/projects/${project}/run-review`, body)).json() as RunReviewView;
  const repeated = await send("POST", `/api/projects/${project}/runs`, { ...body, name: "Rerun", revision: review.revision });
  const run = await repeated.json() as RunView;
  await eventually(async () => h.runs.get(run.id)?.state === "queued");
  expect(Buffer.from(await (await send("GET", `/api/runs/${original.id}/results`)).arrayBuffer())).toEqual(archive);
  expect(h.tracker.log(original.id, 0).lines).toEqual(["Finished original"]);
  api.setTask(original.taskUuid!, { statusCode: 30 });
  await eventually(async () => h.runs.get(run.id)?.state === "failed");
  expect((await send("DELETE", `/api/runs/${original.id}`)).status).toBe(204);
  expect(await Bun.file(h.tracker.results.path(original)).exists()).toBe(false);
  expect(api.tasks.has(original.taskUuid!)).toBe(true);
  expect(h.runs.get(run.id)?.state).toBe("failed");
});

test("linked recovery uses the original private URL after project selection changes and restart", async () => {
  const folder = await mkdtemp(join(tmpdir(), "aidm-replay-"));
  const source = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(null, { headers: { "content-type": "application/zip", "content-length": "10" } }) });
  try {
    await h.stop(); h = openHarness({ dataFolder: folder, runPollMs: 10 });
    project = h.ctx.projects.create("Linked", "").id; engine = h.engineStore.addRemote({ name: "Engine", address: api.address, token: api.token }).id;
    const originalUrl = `http://127.0.0.1:${source.port}/first.zip?signed=original`;
    expect((await send("PUT", `/api/projects/${project}/link`, { url: originalUrl })).status).toBe(200);
    const review = await (await send("GET", `/api/projects/${project}/run-review?engineId=${engine}&preset=quick-map`)).json() as RunReviewView;
    const run = await (await send("POST", `/api/projects/${project}/runs`, { engineId: engine, preset: "quick-map", name: "Linked", revision: review.revision })).json() as RunView;
    await eventually(async () => h.runs.get(run.id)?.state === "queued");
    const uuid = h.runs.get(run.id)!.taskUuid!;
    api.setTask(uuid, { statusCode: 30 }); await eventually(async () => h.runs.get(run.id)?.state === "failed");
    expect((await send("DELETE", `/api/projects/${project}/link`)).status).toBe(200);
    expect((await send("PUT", `/api/projects/${project}/link`, { url: `http://127.0.0.1:${source.port}/other.zip` })).status).toBe(200);
    await h.stop(); h = openHarness({ dataFolder: folder, runPollMs: 10 }); api.tasks.delete(uuid);
    const retry = await (await send("POST", `/api/runs/${run.id}/retry`)).json() as RunView;
    await eventually(async () => h.runs.get(retry.id)?.state === "queued");
    expect(api.tasks.get(h.runs.get(retry.id)!.taskUuid!)?.zipurl).toBe(originalUrl);
    expect(JSON.stringify(await (await send("GET", `/api/runs/${retry.id}/settings`)).json())).not.toContain(originalUrl);
    expect(api.uploads).toHaveLength(0);
  } finally { await h.stop(); await source.stop(true); await rm(folder, { recursive: true, force: true }); }
});

test("import recovery keeps the original folder selection and never changes its files", async () => {
  const folder = await mkdtemp(join(tmpdir(), "aidm-original-import-"));
  const other = await mkdtemp(join(tmpdir(), "aidm-other-import-"));
  try {
    await writeFile(join(folder, "one.jpg"), "original import"); await writeFile(join(other, "new.jpg"), "different import");
    const before = await folderSnapshot(folder);
    expect((await send("PUT", `/api/projects/${project}/import`, { path: folder })).status).toBe(200);
    const review = await (await send("GET", `/api/projects/${project}/run-review?engineId=${engine}&preset=quick-map`)).json() as RunReviewView;
    const run = await (await send("POST", `/api/projects/${project}/runs`, { engineId: engine, preset: "quick-map", name: "Imported", revision: review.revision })).json() as RunView;
    await eventually(async () => h.runs.get(run.id)?.state === "queued");
    const uuid = h.runs.get(run.id)!.taskUuid!, images = api.tasks.get(uuid)!.images.slice();
    api.setTask(uuid, { statusCode: 30 }); await eventually(async () => h.runs.get(run.id)?.state === "failed");
    expect((await send("PUT", `/api/projects/${project}/import`, { path: other })).status).toBe(200);
    api.tasks.delete(uuid);
    const retry = await (await send("POST", `/api/runs/${run.id}/retry`)).json() as RunView;
    await eventually(async () => h.runs.get(retry.id)?.state === "queued");
    expect(api.tasks.get(h.runs.get(retry.id)!.taskUuid!)?.images).toEqual(images);
    expect(await folderSnapshot(folder)).toEqual(before);
    api.setTask(h.runs.get(retry.id)!.taskUuid!, { statusCode: 30 }); await eventually(async () => h.runs.get(retry.id)?.state === "failed");
    api.tasks.clear(); await writeFile(join(folder, "one.jpg"), "changed original");
    const failed = await (await send("POST", `/api/runs/${run.id}/retry`)).json() as RunView;
    await eventually(async () => h.runs.get(failed.id)?.state === "failed");
    expect(h.runs.get(failed.id)?.problem?.code).toBe("project_run.photos_changed");
    expect(api.tasks.size).toBe(0);
  } finally { await rm(folder, { recursive: true, force: true }); await rm(other, { recursive: true, force: true }); }
});

test("authentication failure cannot create duplicate tasks, and failed deletion keeps the run", async () => {
  const run = await initial(); api.setTask(run.taskUuid!, { statusCode: 30 });
  await eventually(async () => h.runs.get(run.id)?.state === "failed");
  api.token = "different";
  const retry = await (await send("POST", `/api/runs/${run.id}/retry`)).json() as RunView;
  await eventually(async () => h.runs.get(retry.id)?.state === "failed");
  expect(api.tasks.size).toBe(1); expect(api.uploads).toHaveLength(1);
  expect((await send("DELETE", `/api/runs/${run.id}`)).status).toBe(502);
  expect(h.runs.get(run.id)?.state).toBe("failed");
});

test("a restart whose response is lost follows the existing task instead of creating a duplicate", async () => {
  await h.stop();
  h = openHarness({ runPollMs: 10, runClientFor: endpoint => new TaskClient(endpoint, { fetch: (async (input, init) => {
    const response = await fetch(input, init);
    if (new URL(String(input)).pathname === "/task/restart") { await response.body?.cancel(); throw new Error("Lost restart response"); }
    return response;
  }) as typeof fetch }) });
  project = h.ctx.projects.create("Field", "").id; engine = h.engineStore.addRemote({ name: "Engine", address: api.address, token: api.token }).id;
  const run = await initial(); api.setTask(run.taskUuid!, { statusCode: 30 });
  await eventually(async () => h.runs.get(run.id)?.state === "failed");
  const retry = await (await send("POST", `/api/runs/${run.id}/retry`)).json() as RunView;
  await eventually(async () => h.runs.get(retry.id)?.state === "queued");
  expect(h.runs.get(retry.id)?.taskUuid).toBe(run.taskUuid);
  expect(api.tasks.size).toBe(1); expect(api.uploads).toHaveLength(1);
});

test("a restart that never reaches the engine cannot reuse the previous completed archive", async () => {
  await h.stop();
  h = openHarness({ runPollMs: 10, runClientFor: endpoint => new TaskClient(endpoint, { fetch: (async (input, init) => {
    if (new URL(String(input)).pathname === "/task/restart") throw new Error("Restart request did not reach the engine");
    return fetch(input, init);
  }) as typeof fetch }) });
  project = h.ctx.projects.create("Field", "").id; engine = h.engineStore.addRemote({ name: "Engine", address: api.address, token: api.token }).id;
  const original = await initial();
  const fixture = join(h.dataFolder, "archive.zip"); writeStoredZip(fixture, [{ name: "odm_report/report.pdf", data: Buffer.from("original") }]);
  api.setTask(original.taskUuid!, { statusCode: 40, results: await readFile(fixture), output: ["Original completed"] });
  await eventually(async () => h.tracker.view(original.id)?.resultsAvailable === true);
  const body = { engineId: engine, preset: "custom", sourceRunId: original.id, options: [{ name: "orthophoto-resolution", value: 8 }] };
  const review = await (await send("POST", `/api/projects/${project}/run-review`, body)).json() as RunReviewView;
  const repeated = await (await send("POST", `/api/projects/${project}/runs`, { ...body, name: "Unconfirmed restart", revision: review.revision })).json() as RunView;
  await eventually(async () => h.runs.get(repeated.id)?.problem?.code === "run.restart_unconfirmed");
  expect(h.tracker.view(repeated.id)?.resultsAvailable).toBe(false);
  expect(h.tracker.log(repeated.id, 0).lines).toEqual([]);
  expect(api.tasks.size).toBe(1); expect(api.uploads).toHaveLength(1);
});

test("cancelling during a restart with a lost response still cancels the engine task", async () => {
  await h.stop();
  let received = false, release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  h = openHarness({ runPollMs: 10, runClientFor: endpoint => new TaskClient(endpoint, { fetch: (async (input, init) => {
    const response = await fetch(input, init);
    if (new URL(String(input)).pathname === "/task/restart") { received = true; await delayed; await response.body?.cancel(); throw new Error("Lost restart response"); }
    return response;
  }) as typeof fetch }) });
  project = h.ctx.projects.create("Field", "").id; engine = h.engineStore.addRemote({ name: "Engine", address: api.address, token: api.token }).id;
  try {
    const original = await initial(); api.setTask(original.taskUuid!, { statusCode: 30 });
    await eventually(async () => h.runs.get(original.id)?.state === "failed");
    const run = await (await send("POST", `/api/runs/${original.id}/retry`)).json() as RunView;
    await eventually(async () => received);
    const cancelling = h.ctx.projectRuns.cancel(run.id); release();
    const result = await cancelling;
    expect(result?.ok && result.value.state).toBe("cancelled");
    expect(api.tasks.get(original.taskUuid!)?.statusCode).toBe(50);
    expect(api.uploads).toHaveLength(1);
  } finally { release(); }
});

test("an unrelated not-found error cannot recreate or remove an engine task", async () => {
  await h.stop();
  let wrongInfo = false, wrongRestart = false;
  h = openHarness({ runPollMs: 10, runClientFor: endpoint => new TaskClient(endpoint, { fetch: (async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (wrongRestart && path === "/task/restart" || wrongInfo && /^\/task\/[^/]+\/info$/.test(path)) return Response.json({ error: "Program not found" });
    return fetch(input, init);
  }) as typeof fetch }) });
  project = h.ctx.projects.create("Field", "").id; engine = h.engineStore.addRemote({ name: "Engine", address: api.address, token: api.token }).id;
  const original = await initial(); wrongInfo = true;
  await eventually(async () => h.runs.get(original.id)?.state === "engine_unreachable");
  expect(h.runs.get(original.id)?.taskUuid).toBe(original.taskUuid);
  expect(api.tasks.size).toBe(1); expect(api.uploads).toHaveLength(1);
  wrongInfo = false; api.setTask(original.taskUuid!, { statusCode: 30 });
  await eventually(async () => h.runs.get(original.id)?.state === "failed");
  wrongRestart = true;
  const retry = await (await send("POST", `/api/runs/${original.id}/retry`)).json() as RunView;
  await eventually(async () => h.runs.get(retry.id)?.state === "failed");
  expect(api.tasks.size).toBe(1); expect(api.uploads).toHaveLength(1);
});

test("a completed run whose task and uncached archive are missing can recreate its original photos", async () => {
  const original = await initial();
  api.setTask(original.taskUuid!, { statusCode: 40, results: null });
  await eventually(async () => h.tracker.view(original.id)?.results?.state === "failed");
  api.tasks.delete(original.taskUuid!);
  const body = { engineId: engine, preset: "custom", sourceRunId: original.id };
  const review = await (await send("POST", `/api/projects/${project}/run-review`, body)).json() as RunReviewView;
  expect(review.blocked).toBeNull();
  const response = await send("POST", `/api/projects/${project}/runs`, { ...body, name: "Recovered", revision: review.revision });
  expect(response.status).toBe(202);
  const run = await response.json() as RunView;
  await eventually(async () => h.runs.get(run.id)?.state === "queued");
  expect(h.runs.get(run.id)?.taskUuid).not.toBe(original.taskUuid);
  expect(api.uploads).toHaveLength(2);
});

test("an application restart keeps the engine task of an unconfirmed restart", async () => {
  const folder = await mkdtemp(join(tmpdir(), "aidm-pending-restart-"));
  try {
    await h.stop(); h = openHarness({ dataFolder: folder, runPollMs: 10 });
    project = h.ctx.projects.create("Field", "").id; engine = h.engineStore.addRemote({ name: "Engine", address: api.address, token: api.token }).id;
    const original = await initial(); api.setTask(original.taskUuid!, { statusCode: 30 });
    await eventually(async () => h.runs.get(original.id)?.state === "failed");
    const pending = h.runs.create({ projectId: project, engineId: engine, options: original.options });
    h.runs.claimTask(pending.id, engine, original.taskUuid!);
    await h.stop(); h = openHarness({ dataFolder: folder, runPollMs: 10 });
    await eventually(async () => h.runs.get(pending.id)?.state === "failed");
    expect(h.runs.get(pending.id)?.problem?.code).toBe("run.restart_unconfirmed");
    expect(api.tasks.has(original.taskUuid!)).toBe(true);
    expect(api.requests.some(request => request.path === "/task/remove")).toBe(false);
  } finally { await h.stop(); await rm(folder, { recursive: true, force: true }); }
});

// What task API 2.9.0 writes, line end included, while a restarted task waits for the engine of its last attempt (libs/Task.js).
const WAIT = "Waiting for the engine of the last run to end\n";
const TILT = "[WARNING] The cameras of the model lean about 12 degrees to the same side. If the photos look straight down, their heights are probably wrong and have tilted the model.";
const SKIPPED = "[WARNING] photo.tif will not be used: its name ends in .tif, but the file is not a TIFF";
const runView = async (id: number) => await (await send("GET", `/api/runs/${id}`)).json() as RunView;
const cancel = async (id: number) => await send("POST", `/api/runs/${id}/cancel`);
const retry = async (id: number) => {
  const response = await send("POST", `/api/runs/${id}/retry`);
  expect(response.status).toBe(202);
  return (await response.json() as RunView).id;
};
/** Starts a restarted task the way API 2.9.0 does when the engine of the cancelled run has not ended. */
const waitForLastEngine = () => { api.onCommit = task => { Object.assign(task, { statusCode: 20, processingTime: 0, output: [WAIT] }); }; };

test("an immediate restart shows the reported wait until the new engine writes, and the cancelled run stays as it was", async () => {
  const original = await initial();
  api.setTask(original.taskUuid!, { statusCode: 20, processingTime: 4000, output: ["[INFO]    Running dataset stage", TILT] });
  await eventually(async () => (await runView(original.id)).warnings?.length === 1);
  expect((await cancel(original.id)).status).toBe(200);
  const before = await runView(original.id);
  expect(before.state).toBe("cancelled");
  waitForLastEngine();
  const next = await retry(original.id);
  await eventually(async () => (await runView(next)).engineWait === true);
  expect(await runView(next)).toMatchObject({ state: "processing", warnings: [], restarted: false });
  expect(h.tracker.log(next, 0).lines).toEqual([WAIT.replace("\n", " ")]);

  // The engine's computer drops off the network and comes back while the task still waits.
  await api.stop();
  await eventually(async () => (await runView(next)).state === "engine_unreachable");
  expect((await runView(next)).engineWait).toBe(false);
  await api.restart();
  await eventually(async () => (await runView(next)).engineWait === true);

  api.setTask(original.taskUuid!, { processingTime: 3000, output: [WAIT, "[INFO]    Running dataset stage", SKIPPED] });
  await eventually(async () => (await runView(next)).engineWait === false);
  await eventually(async () => (await runView(next)).warnings?.[0]?.code === "run.warning.inputs_left_out");
  api.setTask(original.taskUuid!, { statusCode: 30, errorMessage: "Cannot process dataset" });
  await eventually(async () => (await runView(next)).state === "failed");
  expect(await runView(original.id)).toEqual(before);
  expect(h.tracker.log(original.id, 0).lines).toEqual(["[INFO]    Running dataset stage", TILT]);
  expect(api.uploads).toHaveLength(1);
});

test("the reported wait outlives a restart of aidm-ui, and a run cancelled while it waits stays cancelled", async () => {
  const folder = await mkdtemp(join(tmpdir(), "aidm-engine-wait-"));
  try {
    await h.stop(); h = openHarness({ dataFolder: folder, runPollMs: 10 });
    project = h.ctx.projects.create("Field", "").id; engine = h.engineStore.addRemote({ name: "Engine", address: api.address, token: api.token }).id;
    const original = await initial();
    await cancel(original.id);
    waitForLastEngine();
    const next = await retry(original.id);
    await eventually(async () => (await runView(next)).engineWait === true);
    await h.stop(); h = openHarness({ dataFolder: folder, runPollMs: 10 });
    expect((await runView(next)).engineWait).toBe(true);
    expect((await cancel(next)).status).toBe(200);
    await Bun.sleep(50);
    for (const id of [original.id, next]) expect(await runView(id)).toMatchObject({ state: "cancelled", engineWait: false, resultsAvailable: false });
  } finally { await h.stop(); await rm(folder, { recursive: true, force: true }); }
});

test("a restart whose last engine cannot be ended fails with the API's reason and no wait", async () => {
  const original = await initial();
  await cancel(original.id);
  waitForLastEngine();
  const next = await retry(original.id);
  await eventually(async () => (await runView(next)).engineWait === true);
  api.setTask(original.taskUuid!, { statusCode: 30, errorMessage: "Could not start process (the engine of the last run is still there)" });
  await eventually(async () => (await runView(next)).state === "failed");
  expect(await runView(next)).toMatchObject({ engineWait: false, engineMessage: "Could not start process (the engine of the last run is still there)" });
});

test("a poll that sees the cancel before its answer arrives does not turn it into an error", async () => {
  await h.stop();
  class SlowAnswer extends TaskClient {
    override async cancelTask(uuid: string, signal?: AbortSignal) {
      const result = await super.cancelTask(uuid, signal);
      await eventually(async () => h.runs.latestForProject(project)?.state === "cancelled");
      return result;
    }
  }
  h = openHarness({ runPollMs: 10, runClientFor: endpoint => new SlowAnswer(endpoint) });
  project = h.ctx.projects.create("Field", "").id; engine = h.engineStore.addRemote({ name: "Engine", address: api.address, token: api.token }).id;
  const original = await initial();
  const response = await cancel(original.id);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ state: "cancelled", problem: null });
});

test("a cancelled rerun never takes the archive of the run before it, and an unfinished archive is recovered by a later try", async () => {
  const original = await initial();
  const pack = async (text: string) => {
    const fixture = join(h.dataFolder, "archive.zip");
    writeStoredZip(fixture, [{ name: "odm_report/report.pdf", data: Buffer.from(text) }]);
    return new Uint8Array(await readFile(fixture));
  };
  const first = await pack("first report"), second = await pack("second report");
  api.setTask(original.taskUuid!, { statusCode: 40, results: first });
  await eventually(async () => (await runView(original.id)).resultsAvailable);
  const body = { engineId: engine, preset: "custom", sourceRunId: original.id };
  const review = await (await send("POST", `/api/projects/${project}/run-review`, body)).json() as RunReviewView;
  // Until a run builds its own archive, the engine still serves the last one.
  api.onCommit = task => { Object.assign(task, { statusCode: 20, processingTime: 0, results: first }); };
  const rerun = await (await send("POST", `/api/projects/${project}/runs`, { ...body, name: "Rerun", revision: review.revision })).json() as RunView;
  await eventually(async () => (await runView(rerun.id)).state === "processing");
  expect((await cancel(rerun.id)).status).toBe(200);
  expect(await runView(rerun.id)).toMatchObject({ state: "cancelled", resultsAvailable: false });
  expect((await send("POST", `/api/runs/${rerun.id}/results`)).status).toBe(409);
  expect((await send("GET", `/api/runs/${rerun.id}/results`)).status).toBe(409);

  api.onCommit = undefined;
  const next = await retry(rerun.id);
  await eventually(async () => h.runs.get(next)?.state === "queued");
  // The API answers "Asset not ready" while an archive is not whole.
  api.setTask(original.taskUuid!, { statusCode: 40, results: null });
  await eventually(async () => (await runView(next)).results?.state === "failed");
  expect((await runView(next)).resultsAvailable).toBe(false);
  expect((await send("GET", `/api/runs/${next}/outputs/report`)).status).toBe(409);
  api.setTask(original.taskUuid!, { results: second });
  expect((await send("POST", `/api/runs/${next}/results`)).status).toBe(202);
  await eventually(async () => (await runView(next)).resultsAvailable);
  expect(await (await send("GET", `/api/runs/${next}/outputs/report`)).text()).toBe("second report");
  expect(await (await send("GET", `/api/runs/${original.id}/outputs/report`)).text()).toBe("first report");
});

test("a cancelled linked run restarts its own task, shows the wait, and a lost task drops the old warnings", async () => {
  const source = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(null, { headers: { "content-type": "application/zip", "content-length": "10" } }) });
  try {
    const url = `http://127.0.0.1:${source.port}/flight.zip`;
    expect((await send("PUT", `/api/projects/${project}/link`, { url })).status).toBe(200);
    const review = await (await send("GET", `/api/projects/${project}/run-review?engineId=${engine}&preset=quick-map`)).json() as RunReviewView;
    const run = await (await send("POST", `/api/projects/${project}/runs`, { engineId: engine, preset: "quick-map", name: "Linked", revision: review.revision })).json() as RunView;
    await eventually(async () => h.runs.get(run.id)?.state === "queued");
    const uuid = h.runs.get(run.id)!.taskUuid!;
    expect((await cancel(run.id)).status).toBe(200);
    waitForLastEngine();
    const next = await retry(run.id);
    await eventually(async () => (await runView(next)).engineWait === true);
    expect(h.runs.get(next)?.taskUuid).toBe(uuid);
    expect(api.tasks.size).toBe(1);
    api.setTask(uuid, { processingTime: 5000, output: [WAIT, TILT] });
    await eventually(async () => (await runView(next)).warnings?.length === 1);

    // The engine loses the task: the photos are linked again, and the lost attempt's warning and time no longer count.
    api.tasks.delete(uuid);
    await eventually(async () => h.runs.get(next)?.taskUuid !== uuid && h.runs.get(next)?.state === "queued");
    expect(await runView(next)).toMatchObject({ warnings: [], engineWait: false, processingTime: null, restartedAtLine: 2 });
    expect(api.tasks.get(h.runs.get(next)!.taskUuid!)?.zipurl).toBe(url);
    expect(h.tracker.log(next, 0).lines).toContain(TILT);
    expect((await runView(run.id)).state).toBe("cancelled");
    expect(api.uploads).toHaveLength(0);
  } finally { await source.stop(true); }
});
