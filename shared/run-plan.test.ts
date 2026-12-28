import { expect, test } from "bun:test";
import { OPTION_CATALOGUE, type PresetId } from "./option-catalogue.ts";
import type { ReconciledOption } from "./engine-options.ts";
import { planPreset, SERVER_OUTPUT_KEYS, type RunOutput, type TilesSplit } from "./run-plan.ts";

const options: ReconciledOption[] = OPTION_CATALOGUE.flatMap((option) =>
  option.bin === "shown" ? [{ ...option, domain: typeof option.domain === "string" ? option.domain : [...option.domain], unexplained: false, changes: [], help: "" }] : [],
);

test("the six presets use catalogue deltas and derive outputs", () => {
  const cases: Array<[PresetId, Array<[string, string | number | boolean]>, RunOutput[]]> = [
    ["quick-map", [["fast-orthophoto", true]], ["orthophoto", "report"]],
    ["map-with-heights", [["dsm", true]], ["orthophoto", "dsm", "3d-model", "report"]],
    ["3d-model", [], ["orthophoto", "3d-model", "report"]],
    ["ground-model", [["dsm", true], ["dtm", true]], ["orthophoto", "dsm", "dtm", "3d-model", "report"]],
    ["multispectral-map", [["radiometric-calibration", "camera"], ["texturing-skip-global-seam-leveling", true]], ["orthophoto", "3d-model", "report"]],
    ["custom", [], ["orthophoto", "3d-model", "report"]],
  ];
  for (const [preset, departures, outputs] of cases) {
    const plan = planPreset(preset, options);
    expect(plan.departures.map(({ name, value }) => [name, value])).toEqual(departures);
    expect(plan.outputs).toEqual(outputs);
  }
});

test("engine defaults win unless a supported preset explicitly sets the option", () => {
  const engine = options.filter((option) => option.name !== "dtm").map((option) =>
    option.name === "dsm" ? { ...option, defaultValue: true } : option,
  );
  const plan = planPreset("ground-model", engine);
  expect(plan.presetOptions).toEqual([{ name: "dsm", value: true }, { name: "dtm", value: true }]);
  expect(plan.unsupportedPresetOptions).toEqual([{ name: "dtm", value: true }]);
  expect(plan.departures).toEqual([]);
  expect(plan.effectiveOptions.find((option) => option.name === "dsm")?.value).toBe(true);
  expect(plan.outputs).toEqual(["orthophoto", "dsm", "3d-model", "report"]);
  expect(SERVER_OUTPUT_KEYS).toEqual(["pc-ept", "cog", "gltf"]);
});

test("skip and fast flags suppress dependent outputs", () => {
  const enabled = new Set(["skip-orthophoto", "skip-3dmodel", "skip-report", "orthophoto-png", "orthophoto-kmz", "3d-tiles", "pc-las", "pc-csv", "pc-copc"]);
  const engine = options.map((option) => enabled.has(option.name) ? { ...option, defaultValue: true } : option);
  expect(planPreset("custom", engine).outputs).toEqual(["pc-las", "pc-csv", "pc-copc", "3d-tiles-simple-model", "3d-tiles-point-cloud"]);
});

test("3D Tiles name the model and the point cloud, and a run that may split promises no tiles of the model", () => {
  type Tiles = { sets: RunOutput[]; split: TilesSplit | null };
  const tiles = (preset: PresetId, edits: Record<string, string | number | boolean>, photoCount: number | null): Tiles => {
    const plan = planPreset(preset, options, Object.entries(edits).map(([name, value]) => ({ name, value })), photoCount);
    return { sets: plan.outputs.filter((output) => output.startsWith("3d-tiles")), split: plan.tilesSplit };
  };
  const both: Tiles = { sets: ["3d-tiles-model", "3d-tiles-point-cloud"], split: null };
  const pointCloud: Tiles = { sets: ["3d-tiles-point-cloud"], split: "point-cloud" };
  const none: Tiles = { sets: [], split: "none" };
  const on = { "3d-tiles": true };
  expect(tiles("custom", {}, 300)).toEqual({ sets: [], split: null });
  expect(tiles("custom", { split: 100 }, 300)).toEqual({ sets: [], split: null });
  for (const preset of ["custom", "multispectral-map"] as const) expect(tiles(preset, on, 300)).toEqual(both);
  // A run with no full 3D model tiles the one it makes for the orthophoto.
  const simple: Tiles = { sets: ["3d-tiles-simple-model", "3d-tiles-point-cloud"], split: null };
  expect(tiles("quick-map", on, 300)).toEqual(simple);
  expect(tiles("custom", { ...on, "skip-3dmodel": true }, 300)).toEqual(simple);
  expect(tiles("custom", { ...on, "skip-3dmodel": true, "use-3dmesh": true }, 300)).toEqual(both);
  // The engine splits only when there are more photos than the value.
  expect(tiles("custom", { ...on, split: 300 }, 300)).toEqual(both);
  expect(tiles("custom", { ...on, split: 299 }, 300)).toEqual(pointCloud);
  expect(tiles("custom", { ...on, split: 100, merge: "pointcloud" }, 300)).toEqual(pointCloud);
  for (const merge of ["orthophoto", "dem"]) expect(tiles("custom", { ...on, split: 100, merge }, 300)).toEqual(none);
  // The merge choice means nothing without a split.
  expect(tiles("custom", { ...on, merge: "dem" }, 300)).toEqual(both);
  // A link's photos are not counted, so a changed split value may split them.
  expect(tiles("custom", on, null)).toEqual(both);
  expect(tiles("custom", { ...on, split: 400 }, null)).toEqual(pointCloud);
});

test("missing suppression flags do not promise dependent outputs", () => {
  const engine = options.filter((option) => !["skip-orthophoto", "skip-3dmodel", "skip-report", "fast-orthophoto"].includes(option.name));
  expect(planPreset("custom", engine).outputs).toEqual([]);
});
