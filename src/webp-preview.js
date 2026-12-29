import { modelMatrix, transform } from "./math.js";
import { exportFilename } from "./export-options.js";
import { previewWriter } from "./webp-container.js";
import { cameraDirections } from "./model-tools.js";
import { closestFrame } from "./webp-image.js";
import { depthCapture } from "./webp-depth.js";
import { prepareWebPObject } from "./webp-image.js";
import { readWebPPreview } from "./webp-container.js";
export { prepareWebPObject, readWebPPreview };

// Can be used directly as the session/import_scene prepare_preview hook.
// Decode before committing any visible change. The host attaches the result.
export async function prepareWebPPreview(file, scene, signal) {
  const preview = await readWebPPreview(file, { signal });
  return prepareWebPObject(document, preview, { signal, scene });
}

const settings = {
  version: 1,
  columns: 36,
  elevations: [-35, 20, 65],
  defaultRow: 1,
  startAngle: 30,
};
const radians = Math.PI / 180;
const side = 640;

// Map a Z-up viewing direction to the closest recorded image. Ignore
// distance, roll and translation. WebP v1 provides no object-space scale.
export function nearestWebPView(preview, camera) {
  let direction;
  if (typeof camera === "string") {
    if (!Object.hasOwn(cameraDirections, camera))
      throw new Error("Unknown camera view");
    direction = cameraDirections[camera][0];
  } else {
    direction = ["x", "y", "z"].map(
      (axis) => camera.position[axis] - camera.target[axis],
    );
  }
  return closestFrame(preview, direction);
}

function snapshot(viewer, model, camera, context, capture, index) {
  const { renderer, canvas } = viewer;
  const { width, height } = canvas;
  if (renderer.lost || !width || !height)
    throw new Error("The 3D view is unavailable.");
  const crop = Math.min(width, height);
  // Use the original GPU buffers. Capture and restore synchronously within
  // one task, so the actual viewer camera, playback and selection never change.
  const originalGrid = renderer.grid;
  try {
    renderer.grid = null;
    renderer.draw([model], camera, "transparent", false);
    if (capture) {
      capture.sample(
        index,
        canvas,
        (width - crop) / 2,
        (height - crop) / 2,
        crop,
      );
    }
    context.clearRect(0, 0, side, side);
    context.drawImage(
      canvas,
      (width - crop) / 2,
      (height - crop) / 2,
      crop,
      crop,
      0,
      0,
      side,
      side,
    );
  } finally {
    renderer.grid = originalGrid;
    renderer.draw(viewer._sceneObjects(), viewer.camera, viewer.bg_color);
  }
}

export async function exportWebPPreview(
  viewer,
  id,
  { filename = "preview", signal, on_progress, simplifiedDepth = true } = {},
) {
  signal?.throwIfAborted();
  await viewer.when_idle();
  signal?.throwIfAborted();
  const source = viewer._models.get(id);
  if (
    !source?.geometry ||
    source._sceneImportPending ||
    source.color === "transparent" ||
    source.opacity <= 0
  )
    throw new Error("Select a visible model to create a preview.");
  // Freeze a single pose, even when the original is spinning.
  const model = {
    ...source,
    scaleVector: [...source.scaleVector],
    center: [...source.center],
    section: source.section ? { ...source.section } : null,
  };
  const { min, max } = model.geometry.bounds;
  const target = transform(
    modelMatrix(model),
    min.map((v, i) => (v + max[i]) / 2),
  );
  const radius = Math.max(
    1e-6,
    Math.hypot(...min.map((v, i) => (max[i] - v) * model.scaleVector[i])) / 2,
  );
  const output = viewer.canvas.ownerDocument.createElement("canvas");
  output.width = output.height = side;
  const context = output.getContext("2d", { alpha: true });
  if (!context) throw new Error("Could not prepare the preview canvas.");
  context.imageSmoothingQuality = "high";
  const writer = previewWriter(settings, side, side);
  const initialAspect = Math.fround(
    Math.min(1, viewer.canvas.width / viewer.canvas.height),
  );
  const capture = simplifiedDepth
    ? depthCapture(output.ownerDocument, settings, initialAspect)
    : null;
  const { columns, elevations, startAngle } = settings;
  const total = columns * elevations.length;
  let loaded = 0;
  try {
    for (const degrees of elevations) {
      const pitch = degrees * radians;
      for (let col = 0; col < columns; col++) {
        signal?.throwIfAborted();
        if (
          viewer.killsign ||
          viewer._models.get(id) !== source ||
          viewer.renderer.lost
        )
          throw new Error("The source model is no longer available.");
        // Fit the same bounding sphere at every angle and for either viewport orientation.
        const aspect = Math.min(1, viewer.canvas.width / viewer.canvas.height);
        if (capture && Math.abs(aspect - initialAspect) > 0.001)
          throw new Error("The viewport changed during export. Try again.");
        const distance =
          radius * Math.hypot(1, 1.055 / (Math.tan(Math.PI / 8) * aspect));
        const yaw = (startAngle + (col * 360) / columns) * radians;
        const direction = [
          Math.cos(pitch) * Math.sin(yaw),
          -Math.cos(pitch) * Math.cos(yaw),
          Math.sin(pitch),
        ];
        const camera = {
          target,
          position: target.map((v, k) => v + distance * direction[k]),
          up: [0, 0, 1],
          near: distance - radius * 1.1,
          far: distance + radius * 1.1,
        };
        snapshot(viewer, model, camera, context, capture, loaded);
        const frame = await new Promise((resolve) =>
          output.toBlob(resolve, "image/webp", 0.86),
        );
        signal?.throwIfAborted();
        await writer.append(frame);
        on_progress?.({ loaded: ++loaded, total, phase: "rendering" });
      }
    }
    signal?.throwIfAborted();
    return {
      blob: writer.finish(capture?.finish()),
      filename: exportFilename(filename.replace(/\.webp$/i, ""), "webp"),
    };
  } finally {
    viewer.renderer?.remove(model);
    output.width = output.height = 1;
  }
}
