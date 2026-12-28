import { expect, test } from "bun:test";
import type { ArchiveEntry } from "./zip.ts";
import { tileSetsIn } from "./tile-sets.ts";

/** Entries by name, each with content unless its name ends in "/" or it is listed as empty. */
function entries(names: string[], empty: string[] = []): ArchiveEntry[] {
  return [...names, ...empty].map((name) => {
    const size = name.endsWith("/") || empty.includes(name) ? 0 : 10;
    return { name, offset: 0, size, compressedSize: size, method: 0, crc32: 0 };
  });
}

const MODEL = ["3d_tiles/", "3d_tiles/model/", "3d_tiles/model/tileset.json", "3d_tiles/model/root.b3dm", "3d_tiles/model/LOD-0/Mesh-XL-YL.b3dm"];
const POINT_CLOUD = ["3d_tiles/", "3d_tiles/pointcloud/", "3d_tiles/pointcloud/tileset.json", "3d_tiles/pointcloud/0-0-0-0.pnts"];
const model = (complete: boolean) => ({ name: "model" as const, folder: "3d_tiles/model", complete });
const pointCloud = (complete: boolean) => ({ name: "point-cloud" as const, folder: "3d_tiles/pointcloud", complete });

const CASES: Array<[string, ArchiveEntry[], ReturnType<typeof tileSetsIn>]> = [
  ["both sets", entries([...new Set([...MODEL, ...POINT_CLOUD])]), [model(true), pointCloud(true)]],
  ["the model only", entries(MODEL), [model(true)]],
  ["the point cloud only, as a split run leaves it", entries([...POINT_CLOUD, "odm_georeferencing/odm_georeferenced_model.laz"]), [pointCloud(true)]],
  ["both sets of a multispectral run, whose band folders are no sets", entries([...new Set([...MODEL, ...POINT_CLOUD]), "odm_texturing/nir/odm_textured_model_geo.obj"]), [model(true), pointCloud(true)]],
  ["no tiles", entries(["orthophoto_tiles/16/1/2.png", "entwine_pointcloud/ept.json"]), []],
  ["empty folders", entries(["3d_tiles/", "3d_tiles/model/", "3d_tiles/pointcloud/"]), []],
  ["look-alike names", entries(["3d_tiles/model.txt", "3d_tiles/models/tileset.json", "other/3d_tiles/model/tileset.json"]), []],
  ["tiles without tileset.json", entries(["3d_tiles/model/root.b3dm", "3d_tiles/pointcloud/0-0-0-0.pnts"]), [model(false), pointCloud(false)]],
  ["tileset.json without tiles", entries(["3d_tiles/model/tileset.json", "3d_tiles/pointcloud/tileset.json"]), [model(false), pointCloud(false)]],
  ["an empty tileset.json", entries(["3d_tiles/model/root.b3dm"], ["3d_tiles/model/tileset.json"]), [model(false)]],
  ["empty tiles", entries(["3d_tiles/model/tileset.json"], ["3d_tiles/model/root.b3dm"]), [model(false)]],
  ["a tileset.json only below the set's folder", entries(["3d_tiles/model/LOD-0/tileset.json", "3d_tiles/model/root.b3dm"]), [model(false)]],
  ["a point cloud whose conversion stopped after tileset.json", entries([...POINT_CLOUD, "3d_tiles/pointcloud/entwine/", "3d_tiles/pointcloud/entwine/ept.json"]), [pointCloud(false)]],
  ["a point cloud that never got past its work folder", entries(["3d_tiles/pointcloud/tmp/"]), [pointCloud(false)]],
  ["a model with its work folder left", entries([...MODEL, "3d_tiles/model/.temp/"]), [model(false)]],
];

for (const [name, archive, sets] of CASES) test(`an archive with ${name}`, () => {
  expect(tileSetsIn(archive)).toEqual(sets);
});
