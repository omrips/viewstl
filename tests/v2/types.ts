import StlViewer, {
  ViewerSession,
  type SessionModel,
  type ModelInfo,
  type Scene,
  type ViewerOptions,
  type ExportResult,
} from "../../build/viewstl.js";
const options: ViewerOptions = {
  models: [{ id: 0, filename: "part.stl", opacity: 0 }],
  on_model_mouseclick: (id, event, distance, type) => {
    console.log(id, event.clientX, distance, type);
  },
  worker_factory: () => new Worker("/worker.js", { type: "module" }),
  animation_state_callback: (id, state, reason) =>
    console.log(id, state.status, state.elapsed_ms, reason),
  animation_complete_callback: (id, state) => console.log(id, state.status),
};
const viewer = new StlViewer(document.createElement("div"), options);
const info: ModelInfo | null = viewer.get_model_info(0);
const scene: Scene = viewer.get_vsj(true);
const text: string = viewer.get_vsj();
viewer.set_model_units(0, "inch", true);
viewer.set_view(0, { display: "mesh", smooth_shading: true });
viewer.set_smooth(0, false);
viewer.set_section(0, { axis: "z", position: 0.5, flip: true });
viewer.set_section(0, null);
viewer.set_selection(0);
viewer.set_selection(null);
const hit: { id: number; distance: number } | null = viewer.pick_model(
  100,
  100,
);
viewer.animate_model(0, {
  delta: { rotationy: Math.PI, msec: 1000, loop: true },
});
viewer.pause_model_animation(0);
viewer.resume_model_animation(0);
console.log(viewer.get_model_animation_state(0)?.tracks[0]?.progress);
void viewer.get_vsb_blob().then((blob) => blob.arrayBuffer());
void viewer
  .import_scene(new File([], "scene.vsj"), {
    files: [new File([], "part.stl")],
    signal: new AbortController().signal,
  })
  .then((result) => console.log(result.model_ids));
void viewer.get_image_blob();
void viewer
  .check_printability({
    model_ids: [0],
    level: "detailed",
    units_confirmed: true,
    profile: { technology: "fdm", min_wall_mm: 0.8, overhang_degrees: 45 },
    on_progress: (progress) => console.log(progress.phase),
  })
  .then((report) => {
    if (viewer.is_printability_current(report))
      viewer.show_printability(report, { issue: "boundary_edges" });
    viewer.clear_printability();
  });
const exportAbort = new AbortController();
const exported: Promise<ExportResult> = viewer.export_models({
  format: "stp",
  model_ids: "selected",
  units: "inch",
  apply_transforms: true,
  signal: exportAbort.signal,
  on_progress: ({ loaded, total, phase }) => console.log(loaded, total, phase),
});
void viewer.download_models({ format: "obj", model_ids: [0], colors: false });
void viewer
  .export_scene({ format: "vsj", force_basename: true })
  .then((result) => console.log(result.representation));
void viewer.download_scene({
  format: "vsb",
  signal: exportAbort.signal,
  on_progress: ({ loaded, total, phase }) => console.log(loaded, total, phase),
});
void exported.then((result) => console.log(result.blob, result.representation));
console.log(info, scene, text);
const session = new ViewerSession(document.createElement("div"), {
  on_event(event) {
    if (event.type === "error") console.log(event.code, event.message);
  },
});
const state: SessionModel[] = session.getModels();
void session.openFiles([new File([], "test.stl")]);
void session.openURL("https://example.com/scene.vsb", "vsb");
session.setPosition(0, { x: 1, y: 2, z: 3 });
session.setRotation(0, { x: 0, y: 0, z: 90 });
session.setArrangement("side-by-side");
session
  .bindManipulation({ getModelId: () => 0, getTool: () => "move" })
  .dispose();
session.cancelLoading();
session.clear();
session.remove(0);
session.dispose();
console.log(state, info?.bounds, info?.has_colors, info?.source_units);
viewer.resize_model(0, [2, 2, 2]);
viewer.set_file_units(0, "inch");
viewer.reset_model_size(0);
const modelSize = viewer.get_model_size(0);
const copyId: number = viewer.duplicate_model(0);
viewer.set_display_units("mm");
viewer.set_camera_view("isometric");
viewer.set_camera_bookmarks([
  { name: "Detail", camera: viewer.get_camera_state() },
]);
const bookmarks = viewer.get_camera_bookmarks();
void viewer
  .measure_model(copyId, {
    signal: exportAbort.signal,
    on_progress: (p) => console.log(p.phase),
  })
  .then((result) => console.log(result.area_mm2, result.volume_mm3));
console.log(
  modelSize,
  bookmarks,
  viewer.get_model_info(0, { measurements: false }),
);

import {
  prepareWebPPreview,
  exportWebPPreview,
  readWebPPreview,
  nearestWebPView,
  prepareWebPObject,
  type WebPSceneObject,
} from "../../build/webp-preview.js";
const previewSession = new ViewerSession(document.createElement("div"), {
  prepare_preview: prepareWebPPreview,
  on_event(event) {
    if (event.type === "preview-loaded" || event.type === "scene-loaded") {
      event.preview?.attach(viewer);
    }
  },
});
async function checkPreview(file: File) {
  const preview = await readWebPPreview(file);
  const object: WebPSceneObject = await prepareWebPObject(document, preview);
  object.view = {
    ...nearestWebPView(preview, viewer.get_camera_state()),
    zoom: 1,
  };
  previewSession.setRotation(object.id, object.getState().rotation);
  object.setAppearance(110, 0.75);
  await viewer.export_scene({ format: "vsb", preview: object });
  const loaded = await viewer.import_scene(file, {
    files: [file],
    prepare_preview: prepareWebPPreview,
  });
  loaded.preview?.attach(viewer, { overlap: true });
  loaded.scene.preview?.view.column;
  viewer.get_vsb().previewBytes?.byteLength;
  await exportWebPPreview(viewer, 0, { simplifiedDepth: false });
  object.detach();
}
