import { expect, test } from "bun:test";
import { isEngineWait, noteWarning, savedWarnings, WARNING_LINE_CHARS, WARNING_LINES, type RunWarningView } from "./run-warnings.ts";

// The lines as engine 0.5.0 writes them, after the task API took their colours off.
const TILT = "[WARNING] The cameras of the model lean about 12 degrees to the same side. If the photos look straight down, their heights are probably wrong and have tilted the model. To leave the heights out, run the job again with a geo.txt file that gives only the positions: EPSG:4326 in the first line, then one line for each photo with its file name, longitude and latitude.";
const FOLDER = "[ERROR] Cannot use project path C:\\Users\\Zoé\\tasks\\0000: it holds 'é', and OpenSfM opens only plain letters in a path on this Windows system. Use a project folder whose whole path has only plain letters (a to z, no accents), digits and common signs, and try again.";
const names = (what: string) => `[ERROR] Cannot use 5 of the ${what}: café 1.jpg, café 2.jpg, café 3.jpg and 2 more. Their names hold letters outside a to z, such as accents, and the programs that make the point cloud and the textures cannot open such files on this Windows system. Rename them with only plain letters (a to z, no accents), digits and common signs, and try again.`;

const noted = (...lines: string[]) => {
  const held: RunWarningView[] = [];
  lines.forEach((line, index) => noteWarning(held, line, index));
  return held;
};

test.each([
  [TILT, "run.warning.tilted_model", { degrees: 12 }],
  ["[WARNING] photo.tif will not be used: its name ends in .tif, but the file is not a TIFF", "run.warning.inputs_left_out", {}],
  ["[WARNING] DJI_0001.JPG seems corrupted and will not be used", "run.warning.inputs_left_out", {}],
  ["[WARNING] DJI_0001.JPG seems corrupted and will not be used: truncated", "run.warning.inputs_left_out", {}],
  ["[WARNING] Skipping /data/task/images/flight.mp4: file header does not match its container", "run.warning.inputs_left_out", {}],
  ["[WARNING] Skipping C:\\data\\images\\flight.mp4: video has 0 frames at 0 fps", "run.warning.inputs_left_out", {}],
  ["[WARNING] Skipping RGB band (24 images)", "run.warning.inputs_left_out", {}],
  ["[WARNING] Leaving out 3 of 40 photos, all bands of their captures: they have no position, and a split job needs one. A geo.txt file can give it to them.", "run.warning.inputs_left_out", {}],
  ["[WARNING] No photo is thermal or carries irradiance or calibration coefficients, disabling --radiometric-calibration camera", "run.warning.calibration_off", {}],
  ["[WARNING] No photo is thermal or carries irradiance, a sun sensor value with a position, or calibration coefficients, disabling --radiometric-calibration camera+sun", "run.warning.calibration_off", {}],
  [FOLDER, "run.refusal.folder_letters", { letter: "é" }],
  ["[ERROR] Cannot use project path C:\\a%b%\\0000: it holds '%', which the shell changes. Move or rename the project folder and try again.", "run.refusal.folder_sign", { sign: "%" }],
  [names("photos"), "run.refusal.file_names", {}],
  [names("videos"), "run.refusal.file_names", {}],
] as const)("the engine's line %s is known", (line, code, data) => {
  expect(noted(line)).toEqual([{ code, data, lines: [line], more: false, line: 0 }]);
});

test.each([
  "[WARNING] A warning no version of this interface knows",
  "[WARNING] Skipping report generation as requested",
  "[WARNING] Skipping band alignment",
  "[WARNING] Skipping subtitle extraction for flight.mp4: file header does not match its container",
  "[WARNING] Cannot find photo.jpg in image list, it will not be used as ground control point.",
  "[WARNING] Reconstruction is not georeferenced, disabling rolling shutter correction",
  "[INFO] photo.tif will not be used: only information",
  "photo.tif will not be used: no level",
  TILT.replace("[WARNING]", "[INFO]"),
  TILT.replace("12", "many"),
  "[ERROR] Cannot use project path /data: some later reason",
  "",
])("the line %p stays a line of the log", (line) => {
  expect(noted(line)).toEqual([]);
});

test("lines of one kind are kept once each, and only the first few", () => {
  const line = (index: number) => `[WARNING] photo ${index}.tif will not be used: it is not a file`;
  const held = noted(line(0), "between", line(0), ...Array.from({ length: 5000 }, (_, index) => line(index)));
  expect(held).toHaveLength(1);
  expect(held[0]).toMatchObject({ line: 0, more: true });
  expect(held[0]!.lines).toEqual(Array.from({ length: WARNING_LINES }, (_, index) => line(index)));
  expect(noteWarning(held, line(9999), 9999)).toBe(false);
});

test("a long line is cut and a huge one is not searched", () => {
  const long = noted(`[WARNING] ${"a".repeat(2000)}.jpg will not be used: broken`);
  expect(long[0]!.lines[0]).toHaveLength(WARNING_LINE_CHARS + 3);
  expect(noted(`[WARNING] ${"a".repeat(1_000_000)} will not be used: broken`)).toEqual([]);
});

test("the task API's wait line is known with the line end it carries", () => {
  expect(isEngineWait("Waiting for the engine of the last run to end\n")).toBe(true);
  expect(isEngineWait("[INFO] Waiting for the engine of the last run to end")).toBe(false);
});

test("saved warnings are read back, and anything else is not", () => {
  const held = noted(TILT, FOLDER);
  expect(savedWarnings(JSON.parse(JSON.stringify(held)))).toEqual(held);
  for (const wrong of [undefined, null, {}, [null], [{ code: "run.warning.other" }], [{ ...held[0], lines: [1] }], [{ ...held[0], line: "1" }]]) expect(savedWarnings(wrong)).toBeNull();
});
