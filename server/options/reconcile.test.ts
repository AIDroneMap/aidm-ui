import { expect, test } from "bun:test";
import type { EngineOption } from "../../shared/engine-options.ts";
import { assertCatalogueDrift, assertEditorRows } from "../../test-support/catalogue-drift.ts";
import recorded from "../../test-support/fixtures/task-api-2.9.0-options.json";
import recordedOlder from "../../test-support/fixtures/task-api-2.7.0-options.json";
import { reconcileOptions } from "./reconcile.ts";

const released = () => structuredClone(recorded) as EngineOption[];
const older = () => structuredClone(recordedOlder) as EngineOption[];

test("the recorded 2.9.0 list gives one explained row per option, each matching the catalogue", () => {
  const rows = reconcileOptions(released());
  expect(rows).toHaveLength(80);
  expect(() => assertEditorRows(released(), rows, "2.9.0")).not.toThrow();
  expect(() => assertCatalogueDrift(rows, "2.9.0", "engine")).not.toThrow();
  expect(rows.filter((row) => row.changes.length).map((row) => row.name)).toEqual([]);
});

test("an older engine's list gives the same rows, keeps its own point cloud qualities and is marked only there", () => {
  const rows = reconcileOptions(older());
  expect(() => assertEditorRows(older(), rows, "2.7.0")).not.toThrow();
  expect(() => assertCatalogueDrift(rows, "2.7.0", "engine")).not.toThrow();
  expect(rows.filter((row) => row.changes.length).map((row) => [row.name, row.changes])).toEqual([["pc-quality", ["domain"]]]);
  expect(rows.find((row) => row.name === "pc-quality")).toMatchObject({ domain: ["ultra", "high", "medium", "low", "lowest"], defaultValue: "medium" });
});

test("only point cloud quality offers ultra-plus, and every default and lock is the same on both engines", () => {
  const rows = reconcileOptions(released()), before = reconcileOptions(older());
  expect(rows.filter((row) => Array.isArray(row.domain) && row.domain.includes("ultra-plus")).map((row) => row.name)).toEqual(["pc-quality"]);
  // The process count is the recording machine's core count.
  const facts = (list: typeof rows) => list.filter((row) => !row.machineDefault).map(({ name, type, defaultValue, locked }) => ({ name, type, defaultValue, locked }));
  expect(facts(rows)).toEqual(facts(before));
});

test("the count check fails on a row that is unexplained, missing or extra", () => {
  const added = [...released(), { name: "brand-new-option", type: "bool", value: "false", domain: "", help: "New help" } satisfies EngineOption];
  expect(() => assertEditorRows(added, reconcileOptions(added), "2.9.0")).toThrow('"unexplained":["brand-new-option"]');

  // A name the catalogue keeps as not offered never becomes a row, so a task API that starts offering it fails here.
  const offered = [...released(), { name: "gcp", type: "string", value: "", domain: "path", help: "Ground control" } satisfies EngineOption];
  expect(() => assertEditorRows(offered, reconcileOptions(offered), "2.9.0")).toThrow('"dropped":["gcp"]');

  const rows = reconcileOptions(released());
  expect(() => assertEditorRows(released(), rows.slice(1), "2.9.0")).toThrow(`"dropped":["${rows[0]!.name}"]`);
  expect(() => assertEditorRows(released().filter((option) => option.name !== rows[0]!.name), rows, "2.9.0")).toThrow(`"extra":["${rows[0]!.name}"]`);
  expect(() => assertEditorRows(released(), [...rows, rows[0]!], "2.9.0")).toThrow("81 rows for 80 options");
});

test("a process count the engine took from its machine is not a change from the catalogue", () => {
  const options = released().map((option) => option.name === "max-concurrency" ? { ...option, value: "32" } : option);
  const row = reconcileOptions(options).find((option) => option.name === "max-concurrency");
  expect(row).toMatchObject({ defaultValue: 32, changes: [], group: "performance-and-limits" });
  const tiles = reconcileOptions(released().map((option) => option.name === "tiles" ? { ...option, value: "true" } : option)).find((option) => option.name === "tiles");
  expect(tiles?.changes).toEqual(["defaultValue"]);
});

test("every row keeps the engine's help, so the settings row can quote the engine's own words", () => {
  const rows = reconcileOptions(released());
  for (const option of released()) expect(rows.find((row) => row.name === option.name)?.help, option.name).toBe(option.help);
});

test("a test-mode list passes the count check with its four retired options unexplained, and with nothing more or less", () => {
  const retired = ["build-overviews", "pc-rectify", "pc-tile", "texturing-skip-local-seam-leveling"];
  const missing = ["gps-z-offset", "matcher-order", "report-units", "sfm-no-partial"];
  const legacy = (names: readonly string[]) => [
    ...released().filter((option) => !missing.includes(option.name)),
    ...names.map((name) => ({ name, type: "bool", value: "false", domain: "", help: "Retired" }) satisfies EngineOption),
  ];
  const bundled = legacy(retired);
  expect(() => assertEditorRows(bundled, reconcileOptions(bundled), "2.9.0", "test-mode")).not.toThrow();
  expect(() => assertEditorRows(bundled, reconcileOptions(bundled), "2.9.0")).toThrow('"unexplained":["build-overviews","pc-rectify","pc-tile","texturing-skip-local-seam-leveling"]');
  const another = legacy([...retired, "brand-new-option"]);
  expect(() => assertEditorRows(another, reconcileOptions(another), "2.9.0", "test-mode")).toThrow('"unexplained":["brand-new-option","build-overviews"');
  const fewer = legacy(retired.slice(1));
  expect(() => assertEditorRows(fewer, reconcileOptions(fewer), "2.9.0", "test-mode")).toThrow('"unexplained":["pc-rectify"');
  expect(() => assertEditorRows(bundled, reconcileOptions(bundled).slice(1), "2.9.0", "test-mode")).toThrow('"dropped"');
});
