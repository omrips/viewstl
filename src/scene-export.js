import { exportSTL } from "./geometry.js";
import { zipScene } from "./archive.js";

// Keep the established VSB layout: json_data.vsj plus one colored binary STL per model and an optional WebP.
// Snapshot buffers belong to this worker; the live renderer retains its own buffers.
export function exportSceneArchive(
  scene,
  models,
  limits,
  progress,
  previewBytes,
) {
  const files = [];
  const total = models.length + Number(!!previewBytes);
  for (const model of models) {
    files.push({
      id: model.id,
      bin: exportSTL(model, model.scale, model.center),
    });
    progress({
      loaded: files.length,
      total,
      phase: "exporting",
    });
  }
  progress({ loaded: total, total, phase: "packaging" });
  const bytes = zipScene({ vsj: scene, files, previewBytes }, limits);
  progress({ loaded: total, total, phase: "complete" });
  // VSB is a binary scene, even though its compatible container is ZIP.
  // Advertising ZIP makes Android append .zip to the requested .vsb filename.
  return new Blob([bytes], { type: "application/octet-stream" });
}
