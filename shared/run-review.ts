import type { ClusterList } from "./cluster-address.ts";
import type { ReconciledOption } from "./engine-options.ts";
import type { SettingsFacts } from "./run-settings.ts";
import type { ApiError } from "./api-error.ts";
import type { EngineInfoView, ProjectPhotoFactsView } from "./api-types.ts";
import type { OptionValue, PresetId } from "./option-catalogue.ts";
import type { RunOutput, SERVER_OUTPUT_KEYS, TilesSplit } from "./run-plan.ts";

export interface ReviewOption {
  name: string;
  value: OptionValue;
  defaultValue: OptionValue;
  help: string;
  unexplained: boolean;
}

export type ImportMode = "copy" | "in-place";

export interface RunReviewView {
  importMode?: { selected: ImportMode; available: boolean; restartRequired: boolean; selectionRequiresCopy: boolean };
  presetName?: string;
  project: { id: number; name: string };
  engine: {
    id: number;
    name: string;
    kind: "local" | "remote";
    info: EngineInfoView;
    gpu: boolean | null;
    imageLimit: number | null;
    imageLimitReported: boolean;
    /** Absent for an engine that checks no list of clusters. */
    clusterList?: ClusterList;
  };
  preset: PresetId;
  presets: Array<{ id: PresetId; departures: ReviewOption[] }>;
  wayIn: "upload" | "import" | "link";
  photos: { included: number | null; excluded: number | null; total: number | null; bytes: number | null };
  facts: ProjectPhotoFactsView | null;
  /** Every option that departs from its default in the editor, with the value the run sends. */
  options: ReviewOption[];
  /** Options left at a default the server gives them, which differs from the engine's own (ADR 0012). */
  serverSet: ReviewOption[];
  outputs: RunOutput[];
  /** Set when 3D Tiles are requested and the engine may split the run. */
  tilesSplit?: TilesSplit;
  alwaysProduced: Array<(typeof SERVER_OUTPUT_KEYS)[number]>;
  revision: string;
  blocked: ApiError | null;
  settings?: { options: ReconciledOption[]; facts: SettingsFacts; matcherWarning: string | null };
}

export interface ProjectRunRequest {
  importMode?: ImportMode;
  sourceRunId?: number;
  presetName?: string;
  engineId: number;
  preset: PresetId;
  name: string;
  revision: string;
  options?: Array<{ name: string; value: OptionValue }>;
}
