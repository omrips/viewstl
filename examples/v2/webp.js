import { ViewerSession } from "../../build/viewstl.js";
import {
  exportWebPPreview,
  prepareWebPPreview,
} from "../../build/webp-preview.js";

const el = (id) => document.getElementById(id);
const report = (text) => {
  el("status").textContent = text;
};
let preview, incoming, error;
const session = new ViewerSession(el("viewer"), {
  prepare_preview: prepareWebPPreview,
  on_event(event) {
    if (event.type === "error") error = event.message;
    if (event.type === "preview-loaded" || event.type === "scene-loaded") {
      if (event.preview) incoming = event.preview;
    }
  },
});
const viewer = await session.ready();

async function run(task) {
  el("controls").disabled = true;
  error = incoming = undefined;
  try {
    await task();
    if (incoming) {
      incoming.attach(viewer, { overlap: true });
      preview = incoming;
    }
    report(
      error ||
        `${session.getModels().length} model(s) · ${preview ? "1 preview" : "No preview"}`,
    );
  } catch (e) {
    report(e.message);
  } finally {
    const empty = !session.getModels().length;
    el("controls").disabled = false;
    el("export").disabled = empty;
    el("rotate").disabled = !preview;
    el("vsb").disabled = el("vsj").disabled = empty && !preview;
  }
}
el("files").onchange = () => {
  const files = Array.from(el("files").files);
  el("files").value = "";
  run(() => session.openFiles(files));
};
el("export").onclick = () =>
  run(async () => {
    const { blob, filename } = await exportWebPPreview(
      viewer,
      session.getModels()[0].id,
      {
        filename: "preview.webp",
        on_progress: ({ loaded, total }) =>
          report(`Rendering ${loaded} of ${total}`),
      },
    );
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  });
el("rotate").onclick = () => {
  const { rotation } = preview.getState();
  session.setRotation(preview.id, { ...rotation, z: rotation.z + 15 });
};
for (const format of ["vsb", "vsj"]) {
  el(format).onclick = () =>
    run(() =>
      viewer.download_scene({
        format,
        filename: "scene",
        force_basename: true,
      }),
    );
}
el("clear").onclick = () =>
  run(() => {
    preview?.detach();
    preview = undefined;
    session.clear();
  });
addEventListener("pagehide", (e) => {
  if (!e.persisted) session.dispose();
});
