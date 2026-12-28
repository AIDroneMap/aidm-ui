import type { MessageCode } from "./message-codes.ts";

/**
 * The lines of the engine's log that change how the operator should use the
 * results, or that say why the engine refused the photos. The texts are those of
 * the engine (aidm v0.5.0) and of the task API (aidm-api v2.9.0). A line that is
 * not listed here stays what it is: a line of the log.
 */
export const RUN_WARNING_CODES = [
  "run.warning.tilted_model",
  "run.warning.inputs_left_out",
  "run.warning.calibration_off",
  "run.refusal.folder_letters",
  "run.refusal.folder_sign",
  "run.refusal.file_names",
] as const satisfies readonly MessageCode[];
export type RunWarningCode = (typeof RUN_WARNING_CODES)[number];

/** What the engine reported in one or more lines of the run's latest attempt. */
export interface RunWarningView {
  code: RunWarningCode;
  /** Only values the engine wrote in its line. */
  data: Record<string, string | number>;
  /** The first different lines, as the engine wrote them. */
  lines: string[];
  /** True when the log holds more different lines of this code than `lines`. */
  more: boolean;
  /** The line number of the first one in the run's log. */
  line: number;
}

/** How many lines one warning keeps, and how long each may be. The log has the rest. */
export const WARNING_LINES = 5;
export const WARNING_LINE_CHARS = 1000;
/** The engine's own lines are far shorter. A longer one is not searched. */
const MAX_SEARCHED_CHARS = 4096;

/** A line the engine writes for an input it does not use (stages/dataset.py, stages/splitmerge.py, modules/types.py, modules/video/video2dataset.py). */
const LEFT_OUT = [
  /^.+ will not be used: ./,
  /^.+ seems corrupted and will not be used(: .+)?$/,
  /^Skipping (?!subtitle extraction for ).*[\\/].*: ./,
  /^Skipping .+ band \(\d+ images\)$/,
  /^Leaving out \d+ of \d+ photos.*: they have no position/,
];

function reported(line: string): Pick<RunWarningView, "code" | "data"> | null {
  const [, level, message = ""] = /^\[(WARNING|ERROR)\]\s+(.+)$/.exec(line) ?? [];
  if (level === "WARNING") {
    const lean = /^The cameras of the model lean about (\d{1,3}) degrees to the same side\. If the photos look straight down, their heights are probably wrong/.exec(message);
    if (lean) return { code: "run.warning.tilted_model", data: { degrees: Number(lean[1]) } };
    if (/, disabling --radiometric-calibration \S+$/.test(message)) return { code: "run.warning.calibration_off", data: {} };
    if (LEFT_OUT.some((pattern) => pattern.test(message))) return { code: "run.warning.inputs_left_out", data: {} };
  }
  if (level === "ERROR") {
    const letter = /^Cannot use project path .+: it holds '(.{1,2})', and OpenSfM opens only plain letters in a path on this Windows system\./.exec(message);
    if (letter) return { code: "run.refusal.folder_letters", data: { letter: letter[1]! } };
    const sign = /^Cannot use project path .+: it holds '(.)', which the shell changes\./.exec(message);
    if (sign) return { code: "run.refusal.folder_sign", data: { sign: sign[1]! } };
    if (/^Cannot use \d+ of the (photos|videos): .+ on this Windows system\./.test(message)) return { code: "run.refusal.file_names", data: {} };
  }
  return null;
}

/** Adds what a log line reports to `held`, which stays bounded however long the log is. True when `held` changed. */
export function noteWarning(held: RunWarningView[], text: string, line: number): boolean {
  if (text.length > MAX_SEARCHED_CHARS) return false;
  const original = text.trim();
  const found = reported(original);
  if (found === null) return false;
  const shown = original.length > WARNING_LINE_CHARS ? `${original.slice(0, WARNING_LINE_CHARS)}...` : original;
  const existing = held.find((warning) => warning.code === found.code);
  if (existing === undefined) {
    held.push({ ...found, lines: [shown], more: false, line });
    return true;
  }
  if (existing.more || existing.lines.includes(shown)) return false;
  if (existing.lines.length < WARNING_LINES) existing.lines.push(shown);
  else existing.more = true;
  return true;
}

/** True for the line the task API writes while a restarted task waits for the engine of its last attempt to end (aidm-api v2.9.0, libs/Task.js). */
export function isEngineWait(line: string): boolean {
  return line.trim() === "Waiting for the engine of the last run to end";
}

/** Reads what noteWarning kept back from a file. Null for anything else. */
export function savedWarnings(value: unknown): RunWarningView[] | null {
  if (!Array.isArray(value)) return null;
  const valid = value.every((item: Partial<RunWarningView> | null) =>
    typeof item === "object" && item !== null && (RUN_WARNING_CODES as readonly unknown[]).includes(item.code)
    && typeof item.data === "object" && item.data !== null
    && Array.isArray(item.lines) && item.lines.every((line) => typeof line === "string")
    && typeof item.more === "boolean" && typeof item.line === "number");
  return valid ? value as RunWarningView[] : null;
}
