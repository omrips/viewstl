import { test } from "node:test";
import assert from "node:assert/strict";
import { zipSync, unzipSync } from "fflate";
import { validateScene } from "../../src/scene-import.js";
import { readSceneDocument } from "../../src/scene-reader.js";
import { exportSceneArchive } from "../../src/scene-export.js";
import { DEFAULT_LIMITS as limits } from "../../src/geometry.js";

const preview = {
  version: 1,
  filename: "Knot #1.webp",
  view: { row: 2, column: 35, zoom: 1.25 },
};
const placement = {
  position: { x: 32, y: 0, z: -45 },
  originalPosition: { x: 2, y: 3, z: 4 },
  rotation: { x: 0, y: 2, z: 194 },
  baseRadius: 52,
  scale: 115,
  opacity: 0.8,
};
const validate = (p, models = []) =>
  validateScene({ models, preview: p }, limits);
const model = { filename: "0.stl" };
test("VSJ preview references keep the photo view and detached placement metadata", () => {
  assert.deepEqual(validate(preview), { models: [], preview });
  const input = { ...preview, placement },
    scene = validate(input, [model]);
  assert.deepEqual(scene.preview, input);
  scene.preview.placement.position.x++;
  assert.equal(placement.position.x, 32);
  assert.throws(() => validate(input), /requires a model/);
  assert.throws(() => validate(undefined), /empty/);
});
test("Scene preview input is bounded and local to the selected files", () => {
  for (const filename of [
    "https://example.org/p.webp",
    "../name.webp",
    "..\\p.webp",
    "file.stl",
    "p\n.webp",
    null,
  ])
    assert.throws(() => validate({ ...preview, filename }), /WebP/);
  for (const change of [
    { row: 15 },
    { column: 120 },
    { zoom: Infinity },
    { zoom: -1 },
    { row: 0.5 },
  ]) {
    assert.throws(
      () => validate({ ...preview, view: { ...preview.view, ...change } }),
      /WebP/,
    );
  }
  for (const change of [
    { scale: 0 },
    { opacity: 1.2 },
    { position: {} },
    { baseRadius: NaN },
    { rotation: { x: 0, y: 0, z: 1e9 } },
  ])
    assert.throws(
      () =>
        validate({ ...preview, placement: { ...placement, ...change } }, [
          model,
        ]),
      /WebP/,
    );
});
test("VSB attachment round trip keeps original bytes and charges archive limits", async () => {
  const bytes = Uint8Array.of(82, 73, 70, 70, 5, 6, 7, 8);
  const scene = { models: [], preview };
  const progress = [];
  const run = (policy) =>
    exportSceneArchive(
      scene,
      [],
      policy,
      (v) => progress.push(v),
      bytes.buffer,
    );
  const archive = await run(limits).arrayBuffer();
  const loaded = readSceneDocument(archive, "vsb", limits);
  assert.deepEqual(loaded.scene, scene);
  assert.deepEqual(new Uint8Array(loaded.previewBytes), bytes);
  assert.deepEqual(Object.keys(loaded.files), []);
  assert.deepEqual(progress.at(-1), { phase: "complete", loaded: 1, total: 1 });
  assert.throws(() => run({ ...limits, max_archive_entries: 1 }), /limit/);
  assert.throws(
    () =>
      run({
        ...limits,
        max_uncompressed_bytes: JSON.stringify(scene).length + 1,
      }),
    /limit/,
  );
  const parts = unzipSync(new Uint8Array(archive));
  delete parts["preview.webp"];
  assert.throws(
    () => readSceneDocument(zipSync(parts).buffer, "vsb", limits),
    /missing/,
  );
});
