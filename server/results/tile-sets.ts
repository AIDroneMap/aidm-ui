import type { TileSetView } from "../../shared/api-types.ts";
import type { ArchiveEntry } from "./zip.ts";

/** The engine's 3D Tiles folders: modules/ogctiles.py of aidm v0.5.0. A multispectral or thermal run uses the same two. */
const SETS: Array<Pick<TileSetView, "name" | "folder">> = [
  { name: "model", folder: "3d_tiles/model" },
  { name: "point-cloud", folder: "3d_tiles/pointcloud" },
];
/** Folders the two converters work in and remove once they have succeeded: `.temp` for the model, the others for the point cloud. */
const WORK_FOLDERS = /^(?:\.temp|tmp|entwine)\//;

/**
 * The 3D Tiles sets an archive holds, read from its entry list only. A set is
 * complete when it has a tileset.json with content, at least one tile, and no
 * work folder: the point cloud converter writes tileset.json before the tiles,
 * so that file alone does not prove a finished set.
 */
export function tileSetsIn(entries: readonly ArchiveEntry[]): TileSetView[] {
  return SETS.flatMap(({ name, folder }) => {
    let found = false, tileset = false, tile = false, unfinished = false;
    for (const entry of entries) {
      if (!entry.name.startsWith(`${folder}/`)) continue;
      const path = entry.name.slice(folder.length + 1);
      if (WORK_FOLDERS.test(path)) found = unfinished = true;
      if (path === "" || path.endsWith("/")) continue;
      found = true;
      if (entry.size === 0) continue;
      if (path === "tileset.json") tileset = true;
      else if (/\.(?:b3dm|pnts)$/.test(path)) tile = true;
    }
    return found ? [{ name, folder, complete: tileset && tile && !unfinished }] : [];
  });
}
