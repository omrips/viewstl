import test from "node:test";
import assert from "node:assert/strict";
import { previewWriter, readWebPPreview } from "../../src/webp-container.js";
import { nearestWebPView } from "../../src/webp-preview.js";
import { simplifyDepth, sampleViews } from "../../src/webp-depth.js";
import { placement, depthTexture, hitPreview } from "../../src/webp-image.js";
import { cameraMatrix } from "../../src/math.js";

test("Recorded angles follow camera presets and translated orbits across the seam", () => {
  const preview = { columns: 36, elevations: [-35, 20, 65], startAngle: 30 };
  for (const [view, row, column] of [
    ["front", 1, 33],
    ["right", 1, 6],
    ["left", 1, 24],
    ["back", 1, 15],
    ["top", 2, 33],
    ["bottom", 0, 33],
    ["isometric", 1, 2],
  ])
    assert.deepEqual(nearestWebPView(preview, view), { row, column });
  for (const yaw of [-331, 29, 31, 390]) {
    const rad = (yaw * Math.PI) / 180;
    assert.deepEqual(
      nearestWebPView(preview, {
        position: { x: 4 + Math.sin(rad), y: 7 - Math.cos(rad), z: -2 },
        target: { x: 4, y: 7, z: 0 },
      }),
      { row: 0, column: 0 },
    );
  }
});

// Tiny structural fixtures for RIFF framing only; browser tests encode,
// decode and compare real VP8 images via the normal Save and Open controls.
function still(id) {
  const head = Buffer.alloc(20);
  head.write("RIFF");
  head.writeUInt32LE(24, 4);
  head.write("WEBPVP8 ", 8);
  head.writeUInt32LE(11, 16);
  return new Blob(
    [head, Uint8Array.of(16, 0, 0, 0x9d, 1, 0x2a, 2, 0, 2, 0, id, 0)],
    { type: "image/webp" },
  );
}
const settings = {
  version: 1,
  columns: 2,
  elevations: [-20, 10, 45],
  defaultRow: 1,
  startAngle: 0,
};
async function sample(depth) {
  const writer = previewWriter(settings, 2, 2);
  for (let i = 0; i < 6; i++) await writer.append(still(i));
  return writer.finish(depth);
}
test("WebP coarse maps are bounded and independent of mesh units", async () => {
  const mask = Uint8Array.from({ length: 4096 }, (_, i) =>
    Number(Math.hypot((i % 64) - 31.5, Math.floor(i / 64) - 31.5) < 18),
  );
  const masks = new Map(sampleViews(settings).map((id) => [id, mask]));
  const depth = simplifyDepth(settings, 0.625, masks);
  const file = await sample(depth);
  const p = await readWebPPreview(file);
  assert.deepEqual(p.depth, depth);
  assert.equal(p.depth.maps.length, 6 * 40 * 40);
  assert.equal(
    p.depth.maps.every((v) => v >= 0 && v <= 16),
    true,
  );
  const map = depthTexture(p.depth.maps, 2);
  assert.equal(map.length, 1600);
  assert.ok(map[20 * 40 + 20] > 128);
  assert.equal(map[0], 128);
  assert.equal((await readWebPPreview(await sample())).depth, null);
});
test("WebP malformed depth layout, and invalid levels are rejected", async () => {
  const depth = { aspect: 1, maps: new Uint8Array(6 * 40 * 40) };
  const bytes = Buffer.from(await (await sample(depth)).arrayBuffer());
  const at = bytes.indexOf("VSDP") + 8;
  for (const [k, v] of [
    [0, 0],
    [1, 1],
    [2, 1],
    [3, 17],
    [8, 255],
  ]) {
    const data = Buffer.from(bytes);
    data[at + k] = v;
    await assert.rejects(readWebPPreview(new Blob([data])), /Invalid/);
  }
  for (const aspect of [NaN, Infinity, -1, 0, 2])
    await assert.rejects(sample({ ...depth, aspect }), /Invalid/);
  await assert.rejects(
    sample({ ...depth, maps: depth.maps.slice(1) }),
    /Invalid/,
  );
});
test("Simplification excludes fine interior details and deterministically handles a full camera ring", () => {
  const meta = {
    ...settings,
    columns: 36,
    startAngle: 30,
    elevations: [-35, 20, 65],
  };
  const mask = Uint8Array.from({ length: 4096 }, (_, i) =>
    Number(Math.hypot((i % 64) - 31.5, Math.floor(i / 64) - 31.5) < 22),
  );
  const masks = new Map(sampleViews(meta).map((i) => [i, mask]));
  const a = simplifyDepth(meta, 1, masks),
    b = simplifyDepth(meta, 1, masks);
  assert.deepEqual(a.maps, b.maps);
  assert.equal(a.maps.length, 108 * 40 * 40);
  for (let i = 0; i < 108; i++)
    assert.ok(depthTexture(a.maps, i)[20 * 40 + 20] > 128);
  assert.throws(
    () => simplifyDepth(meta, 1, new Map([[0, new Uint8Array(4096)]])),
    /thin/,
  );
});
test("WebP frame choice follows the local camera and in-plane roll", () => {
  const camera = {
    position: [0, -5, 0],
    target: [0, 0, 0],
    up: [0, 0, 1],
    near: 0.1,
    far: 20,
  };
  const object = {
    x: 0,
    y: 0,
    z: 0,
    scaleVector: [1, 1, 1],
    rotationx: 0,
    rotationy: 0,
    rotationz: 0,
    preview: { columns: 36, startAngle: 30, elevations: [-35, 20, 65] },
  };
  const pose = () => placement(object, camera, cameraMatrix(camera, 1));
  assert.equal(pose().row, 1);
  assert.equal(pose().column, 33);
  object.rotationz = Math.PI / 2;
  assert.equal(pose().column, 24);
  object.rotationz = 0;
  object.rotationy = Math.PI / 2;
  assert.equal(pose().column, 33);
  assert.ok(Math.abs(pose().roll[0]) < 1e-8 && pose().roll[1] < -0.99);
  object.rotationy = 0;
  object.rotationx = Math.PI / 3;
  assert.equal(pose().row, 2);
  object.rotationx = -Math.PI / 3;
  assert.equal(pose().row, 0);
});
test("Depth only changes distance. Alpha controls coverage and picking, including holes and missing depth", () => {
  const camera = {
    position: [0, -5, 0],
    target: [0, 0, 0],
    up: [0, 0, 1],
    near: 0.1,
    far: 20,
  };
  const pose = {
    distance: 5,
    eye: camera.position,
    back: [0, -1, 0],
    right: [1, 0, 0],
    up: [0, 0, 1],
    radius: 1,
    half: 1,
  };
  const image = { width: 1, height: 1, data: Uint8Array.of(255, 0, 0, 255) };
  const maps = new Uint8Array(2 * 1600);
  maps.fill(16, 1600);
  const hit = (id) =>
    hitPreview(
      { image, depth: depthTexture(maps, id) },
      pose,
      [0, 1, 0],
      camera,
    );
  assert.equal(hit(0), 5);
  assert.equal(hit(1), 4.0625);
  assert.equal(depthTexture(null, 0)[100], 128);
  image.data[3] = 0;
  assert.equal(hit(1), Infinity);
  assert.equal(hit(0), Infinity);
});
test("Alpha data survives standard and extra rows with a valid still header", async () => {
  const alpha = Buffer.alloc(14);
  alpha.write("ALPH");
  alpha.writeUInt32LE(5, 4);
  alpha.set([0, 128, 255, 0], 9);
  const writer = previewWriter(settings, 2, 2);
  for (let i = 0; i < 6; i++) {
    const bytes = Buffer.from(await still(i).arrayBuffer());
    const data = Buffer.concat([
      bytes.subarray(0, 12),
      alpha,
      bytes.subarray(12),
    ]);
    data.writeUInt32LE(data.length - 8, 4);
    await writer.append(new Blob([data], { type: "image/webp" }));
  }
  const file = writer.finish();
  const preview = await readWebPPreview(file);
  assert.ok(preview.transparent);
  for (const row of [0, 1, 2]) {
    const b = Buffer.from(await preview.frame(row, 0).arrayBuffer());
    assert.equal(b.toString("ascii", 12, 16), "VP8X");
    assert.equal(b[20], 16);
    assert.deepEqual(b.subarray(30, 44), alpha);
    assert.equal(b.toString("ascii", 44, 48), "VP8 ");
  }
  const bad = Buffer.from(await file.arrayBuffer());
  assert.equal(bad[20], 18);
  bad[bad.indexOf("ALPH") + 8] = 3;
  await assert.rejects(readWebPPreview(new Blob([bad])), /Invalid/);
});
test("WebP main animation and extended rows map back to the right views", async () => {
  const file = await sample();
  const parsed = await readWebPPreview(file);
  assert.equal(file.type, "image/webp");
  assert.deepEqual(parsed.elevations, settings.elevations);
  assert.equal(parsed.defaultRow, 1);
  for (let i = 0; i < 6; i++)
    assert.deepEqual(
      await parsed.frame(Math.floor(i / 2), i % 2).arrayBuffer(),
      await still(i).arrayBuffer(),
    );
  assert.throws(() => parsed.frame(3, 0));
  assert.throws(() => parsed.frame(0, -1));
  assert.throws(() => parsed.frame(0, 0.5));
  assert.throws(() => parsed.elevations.push(30));
});
test("WebP rejects truncated, malformed, oversized or mismatched frame data", async () => {
  const original = Buffer.from(await (await sample()).arrayBuffer());
  const main = original.indexOf("ANMF"),
    extra = original.indexOf("VFRM"),
    desc = original.indexOf("VSTL");
  for (const mutate of [
    (a) => a.write("BAD!", 0),
    (a) => a.writeUInt32LE(0xffffffff, 4),
    (a) => a.writeUInt32LE(0xffffffff, desc + 4),
    (a) => a.writeUInt8(255, desc + 8),
    (a) => a.write("9", a.indexOf('"version":') + 10),
    (a) => a.write("5", a.indexOf('"columns":') + 10),
    (a) => a.writeUInt8(1, main + 8),
    (a) => a.writeUInt8(0, main + 8 + 15),
    (a) => a.writeUInt8(13, extra + 8 + 8 + 6),
    (a) => a.write("URL ", extra + 8),
    (a) => a.write("SKIP", extra),
    (a) => a.write("VSTL", extra),
    (a) => a.writeUInt8(255, 25),
  ]) {
    const a = Buffer.from(original);
    mutate(a);
    await assert.rejects(readWebPPreview(new Blob([a])), /WebP/);
  }
  await assert.rejects(readWebPPreview(still(0)), /no ViewSTL/);
  await assert.rejects(
    readWebPPreview(new Blob([original.subarray(0, -1)])),
    /Invalid/,
  );
  let read = false;
  await assert.rejects(
    readWebPPreview({
      size: 32 * 1024 * 1024 + 1,
      arrayBuffer() {
        read = true;
      },
    }),
    /32 MiB/,
  );
  assert.equal(read, false);
});
test("WebP preview limits, cancellation, unsupported encoder and incomplete writes", async () => {
  for (const override of [
    { version: 2 },
    { columns: 121 },
    { defaultRow: -1 },
    { startAngle: 360 },
    { elevations: [0, 0] },
    { columns: 100, elevations: [-45, -20, 0, 30] },
  ])
    assert.throws(() => previewWriter({ ...settings, ...override }, 2, 2));
  const writer = previewWriter(settings, 2, 2);
  await assert.rejects(
    writer.append(new Blob(["png"], { type: "image/png" })),
    /encode WebP/,
  );
  await writer.append(still(0));
  assert.throws(() => writer.finish(), /incomplete/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    readWebPPreview(still(0), { signal: controller.signal }),
    { name: "AbortError" },
  );
});

test("Prepare, attach and detach a standalone preview without creating mesh data", async (t) => {
  const { prepareWebPObject } = await import("../../src/webp-image.js");
  const original = globalThis.createImageBitmap;
  t.after(() => {
    if (original) globalThis.createImageBitmap = original;
    else delete globalThis.createImageBitmap;
  });
  globalThis.createImageBitmap = async () => ({ close() {} });
  const doc = {
    createElement: () => ({
      getContext: () => ({
        drawImage() {},
        getImageData: () => ({
          data: new Uint8ClampedArray(16),
          width: 2,
          height: 2,
        }),
      }),
    }),
  };
  const preview = await readWebPPreview(await sample());
  const object = await prepareWebPObject(doc, preview);
  const viewer = {
    _bounds: () => null,
    _occupiedMemory: () => 0,
    limits: { max_memory_bytes: 1 },
    _invalidate() {},
    renderer: { lost: true },
    camera: { position: [0, 0, 3] },
    set_auto_zoom() {},
    set_camera_state({ position }) {
      this.camera.position = Object.values(position);
    },
  };
  assert.equal(object.getState().scale, 100);
  assert.throws(() => object.attach(viewer), /memory/);
  assert.equal(viewer._preview, undefined);
  viewer.limits.max_memory_bytes = 32 * 1024 * 1024;
  object.view = { row: 2, column: 1, zoom: 1.25 };
  object.attach(viewer);
  const scene = object.sceneData();
  assert.equal(scene.placement, undefined);
  assert.equal(scene.view.row, 2);
  assert.equal(scene.view.column, 1);
  assert.ok(Math.abs(scene.view.zoom - 1.25) < 1e-6);
  object.detach();
  assert.equal(viewer._preview, null);
});
