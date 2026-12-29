import { validatePreview } from "./scene-preview.js";
import { depthSide as D, previewSource } from "./webp-container.js";
import {
  add,
  mul,
  sub,
  cross,
  dot,
  norm,
  rotation,
  transform,
} from "./math.js";
import { PreviewPass } from "./webp-pass.js";

const rad = Math.PI / 180,
  axes = ["x", "y", "z"];
const xyz = (v) => Object.fromEntries(axes.map((a, i) => [a, v[i]]));
export function closestFrame(meta, [x, y, z]) {
  const horizontal = Math.hypot(x, y);
  const yaw = horizontal > 1e-9 ? Math.atan2(x, -y) / rad : 0;
  const pitch = Math.atan2(z, horizontal) / rad;
  const { columns, elevations, startAngle } = meta;
  const column =
    Math.round((((yaw - startAngle + 720) % 360) * columns) / 360) % columns;
  const row = elevations.reduce(
    (best, value, i) =>
      Math.abs(value - pitch) < Math.abs(elevations[best] - pitch) ? i : best,
    0,
  );
  return { row, column };
}

// Translate the camera into preview-local coordinates before choosing a view.
// Translation affects perspective, while rotation about the viewing axis
// turns the image itself without switching to a different photograph.
export function placement(object, camera, vp) {
  const meta = object.preview;
  const position = [object.x, object.y, object.z];
  const eye = sub(camera.position, position);
  const back = norm(sub(camera.position, camera.target));
  const distance = dot(eye, back);
  if (distance <= 0) return null;
  const r = rotation(object.rotationx, object.rotationy, object.rotationz);
  const localEye = [0, 4, 8].map((i) => dot(eye, r.subarray(i, i + 3)));
  const { row, column } = closestFrame(meta, norm(localEye));
  const yaw = (meta.startAngle + (column * 360) / meta.columns) * rad;
  const pitch = meta.elevations[row] * rad;
  const sourceBack = transform(
    r,
    [
      Math.sin(yaw) * Math.cos(pitch),
      -Math.cos(yaw) * Math.cos(pitch),
      Math.sin(pitch),
    ],
    0,
  );
  const sourceRight = transform(r, [Math.cos(yaw), Math.sin(yaw), 0], 0);
  // Align the recorded view with the screen using the shortest rotation.
  const turn = cross(sourceBack, back);
  const delta = cross(turn, sourceRight);
  const right = norm(
    add(
      add(sourceRight, delta),
      mul(cross(turn, delta), 1 / Math.max(1e-8, 1 + dot(sourceBack, back))),
    ),
  );
  const up = cross(back, right);
  const sx = [vp[0], vp[4], vp[8]],
    sy = [vp[1], vp[5], vp[9]];
  const radius = object.scaleVector[0];
  const half =
    radius *
    Math.hypot(1.055, Math.tan(Math.PI / 8) * (meta.depth?.aspect ?? 1));
  return {
    row,
    column,
    eye,
    back,
    right,
    up,
    half,
    radius,
    distance,
    center: transform(vp, position).slice(0, 2),
    extent: [
      (Math.hypot(...sx) * half) / distance,
      (Math.hypot(...sy) * half) / distance,
    ],
    roll: [dot(right, norm(sx)), dot(right, norm(sy))],
  };
}

// A zero in a coarse grid means that the depth is unknown. Fill small gaps
// from neighbors, leaving larger gaps at the center plane. Never use these
// values to trim the image, including thin wires and transparent holes.
export function depthTexture(maps, id) {
  const values = new Uint8Array(D * D).fill(128);
  if (!maps) return values;
  const grid = maps.subarray(id * D * D, (id + 1) * D * D);
  for (let i = 0; i < values.length; i++) {
    let level = grid[i];
    if (!level) {
      let best = 6;
      const x = i % D,
        y = Math.floor(i / D);
      for (let j = Math.max(0, y - 2); j <= Math.min(D - 1, y + 2); j++)
        for (let k = Math.max(0, x - 2); k <= Math.min(D - 1, x + 2); k++) {
          const d = (x - k) ** 2 + (y - j) ** 2;
          if (d < best && grid[j * D + k]) {
            best = d;
            level = grid[j * D + k];
          }
        }
    }
    if (level) values[i] = level * 16 - 8;
  }
  // Filter the coarse depths, not the color or alpha. This reduces
  // stair-stepping where a strand crosses another object's surface.
  const result = values.slice();
  for (let y = 1; y < D - 1; y++)
    for (let x = 1; x < D - 1; x++) {
      const p = x + y * D;
      if (grid[p])
        result[p] = Math.round(
          (values[p] * 4 +
            values[p - 1] +
            values[p + 1] +
            values[p - D] +
            values[p + D]) /
            8,
        );
    }
  return result;
}
function depthAt(data, u, v) {
  const x = Math.max(0, Math.min(D - 1, u * D - 0.5)),
    y = Math.max(0, Math.min(D - 1, v * D - 0.5));
  const x0 = Math.floor(x),
    x1 = Math.ceil(x),
    y0 = Math.floor(y),
    y1 = Math.ceil(y);
  const at = (row) =>
    data[row * D + x0] * (1 - x + x0) + data[row * D + x1] * (x - x0);
  return (at(y0) * (1 - y + y0) + at(y1) * (y - y0) - 128) / 128;
}

export function hitPreview(frame, pose, direction, camera) {
  if (!pose || !frame) return Infinity;
  const cos = -dot(direction, pose.back);
  if (cos <= 0) return Infinity;
  const point = add(pose.eye, mul(direction, pose.distance / cos));
  const u = 0.5 + dot(point, pose.right) / (2 * pose.half);
  const v = 0.5 - dot(point, pose.up) / (2 * pose.half);
  if (u < 0 || v < 0 || u >= 1 || v >= 1) return Infinity;
  const { data, width, height } = frame.image;
  if (
    data[4 * (Math.floor(v * height) * width + Math.floor(u * width)) + 3] < 16
  )
    return Infinity;
  const z = pose.distance - depthAt(frame.depth, u, v) * pose.radius;
  return z > camera.near && z < camera.far ? z / cos : Infinity;
}

// Earlier ViewSTL files were composited over a solid background.
// This compatibility path never runs for alpha-enabled exports.
function removeBackdrop(data) {
  const [r, g, b] = data;
  for (let i = 0; i < data.length; i += 4) {
    const d = Math.max(
      Math.abs(data[i] - r),
      Math.abs(data[i + 1] - g),
      Math.abs(data[i + 2] - b),
    );
    data[i + 3] = (d - 9) * 16;
  }
}
async function decode(document, preview, id) {
  const { columns, width, height } = preview;
  const bitmap = await createImageBitmap(
    preview.frame(Math.floor(id / columns), id % columns),
  );
  try {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const image = ctx.getImageData(0, 0, width, height);
    canvas.width = canvas.height = 1;
    if (!preview.transparent && image.data[3] === 255)
      removeBackdrop(image.data);
    return { id, image, depth: depthTexture(preview.depth?.maps, id) };
  } finally {
    bitmap.close();
  }
}

export async function prepareWebPObject(
  document,
  preview,
  { signal, scene } = {},
) {
  signal?.throwIfAborted();
  const saved = scene ? validatePreview(scene) : null;
  const view = saved?.view || { row: preview.defaultRow, column: 0, zoom: 1 };
  if (view.row >= preview.elevations.length || view.column >= preview.columns)
    throw new Error("Saved WebP angle is unavailable in this preview.");
  const first = await decode(
    document,
    preview,
    view.row * preview.columns + view.column,
  );
  signal?.throwIfAborted();
  const object = new PreviewObject(document, preview, first);
  object.view = { ...view };
  object.savedPlacement = saved?.placement;
  return object;
}
class PreviewObject {
  constructor(document, preview, first) {
    this.document = document;
    this.preview = preview;
    this.id = -2;
    this.opacity = 1;
    this.baseScale = 1;
    this.initial = { x: 0, y: 0, z: 0 };
    this.center = [0, 0, 0];
    this.scaleVector = [1, 1, 1];
    this.reset();
    // Only a nominal placement box for Fit and the selection handles.
    // There is no surface, vertex buffer, or geometry to export.
    const r = 1 / Math.sqrt(3);
    this.geometry = { bounds: { min: [-r, -r, -r], max: [r, r, r] } };
    this.frame = first;
    this.cache = new Map([[first.id, first]]);
    this.limit = Math.min(
      7,
      Math.max(1, Math.floor((12 * 1024 * 1024) / first.image.data.length)),
    );
    this.failed = new Set();
  }
  // Keep the compressed file and a small, bounded set of decoded views.
  // Fast pointer motion coalesces requests instead of queuing 108 decodes.
  request() {
    if (!this.owner || this.pending) return;
    const n = this.preview.columns;
    const base = this.wanted - (this.wanted % n);
    const choices = [this.wanted];
    if (this.limit >= 3)
      for (const step of [-1, 1])
        choices.push(base + ((this.wanted + n + step) % n));
    const id = choices.find((i) => !this.cache.has(i) && !this.failed.has(i));
    if (id === undefined) return;
    const token = (this.pending = {});
    decode(this.document, this.preview, id)
      .then((frame) => {
        if (this.pending !== token) return;
        this.cache.set(id, frame);
        while (this.cache.size > this.limit) {
          const oldest = [...this.cache.keys()].find(
            (i) => i !== this.wanted && !choices.includes(i),
          );
          this.cache.delete(oldest ?? this.cache.keys().next().value);
        }
        if (id === this.wanted) this.owner._invalidate();
      })
      .catch(() => {
        if (this.pending === token) this.failed.add(id);
      })
      .finally(() => {
        if (this.pending === token) {
          this.pending = null;
          this.request();
        }
      });
  }
  drawPreview(renderer, camera, vp) {
    const pose = (this.pose = placement(this, camera, vp));
    if (!pose) return;
    this.wanted = pose.row * this.preview.columns + pose.column;
    const frame = this.cache.get(this.wanted);
    if (frame) this.frame = frame;
    this.request();
    if (this.pass?.parent !== renderer.program)
      this.pass = new PreviewPass(renderer);
    this.pass.draw(this.frame, pose, camera, this.opacity);
  }
  hit(direction, camera) {
    return hitPreview(this.frame, this.pose, direction, camera);
  }
  get sourceSize() {
    return previewSource(this.preview).bytes.byteLength;
  }
  get memoryBytes() {
    return (
      this.sourceSize +
      (this.preview.depth?.maps.byteLength || 0) +
      this.limit * (this.frame.image.data.byteLength + D * D)
    );
  }
  sourceBytes() {
    return previewSource(this.preview).bytes.slice().buffer;
  }
  sceneData() {
    const saved = {
      version: 1,
      filename: previewSource(this.preview).name,
      view: { ...this.view },
    };
    // Standalone scenes use the image view so a non-WebGL host can reopen them.
    if (this.owner && !this.owner._bounds(false)) {
      const eye = sub(this.owner.camera.position, [this.x, this.y, this.z]);
      const rot = rotation(this.rotationx, this.rotationy, this.rotationz);
      const local = [0, 4, 8].map((i) => dot(eye, rot.subarray(i, i + 3)));
      const zoom = this.fitDistance
        ? (this.fitDistance * this.percent) /
          100 /
          Math.max(1e-12, Math.hypot(...eye))
        : this.view.zoom;
      saved.view = {
        ...closestFrame(this.preview, local),
        zoom: Math.max(0.25, Math.min(4, zoom)),
      };
    } else if (this.owner) {
      const { position, rotation, scale, opacity, originalPosition } =
        this.getState();
      saved.placement = {
        position,
        rotation,
        scale,
        opacity,
        originalPosition,
        baseRadius: this.baseScale,
      };
    }
    return validatePreview(saved);
  }
  attach(viewer, { overlap = false } = {}) {
    if (this.owner === viewer) return;
    const bounds = viewer._bounds(false);
    if (viewer.killsign) throw new Error("Viewer disposed");
    const occupied =
      viewer._occupiedMemory() - (viewer._preview?.memoryBytes || 0);
    if (occupied + this.memoryBytes > viewer.limits.max_memory_bytes)
      throw new Error("Insufficient memory for this WebP preview.");
    this.detach();
    viewer._preview?.detach();
    this.owner = viewer;
    viewer._preview = this;
    this.fitDistance = null;
    if (!bounds) {
      // A standalone image has no physical units. Frame a unit sphere using
      // the saved direction, including exports from the website's 2D controls.
      this.baseScale = 1;
      this.initial = { x: 0, y: 0, z: 0 };
      this.reset();
      const { row, column, zoom } = this.view;
      const pitch = this.preview.elevations[row] * rad;
      const yaw =
        (this.preview.startAngle + (column * 360) / this.preview.columns) * rad;
      const back = [
        Math.cos(pitch) * Math.sin(yaw),
        -Math.cos(pitch) * Math.cos(yaw),
        Math.sin(pitch),
      ];
      const up = cross(back, [Math.cos(yaw), Math.sin(yaw), 0]);
      viewer.set_auto_zoom();
      this.fitDistance = Math.hypot(...viewer.camera.position);
      viewer.set_camera_state({
        position: xyz(mul(back, this.fitDistance / zoom)),
        up: xyz(up),
        target: this.initial,
      });
      return;
    }
    // Restore in scene coordinates. An automatic fit here would overwrite
    // the camera and rescale a preview when importing into a larger scene.
    if (this.savedPlacement) {
      const p = this.savedPlacement;
      this.savedPlacement = null;
      this.initial = { ...p.originalPosition };
      this.baseScale = p.baseRadius;
      this.setTransform("position", p.position);
      this.setTransform("rotation", p.rotation);
      this.setAppearance(p.scale, p.opacity);
      return;
    }
    // No units are stored. Fit relative to the existing models. Give the
    // sample a partial overlap so users can see occlusion on first load.
    this.baseScale = bounds.radius * 0.96;
    const cam = viewer.camera,
      back = norm(sub(cam.position, cam.target));
    const right = norm(cross(cam.up, back));
    const pos = bounds.center.map(
      (v, k) => v + right[k] * bounds.radius * (overlap ? 0.78 : 1.45),
    );
    this.initial = xyz(pos);
    this.reset();
    viewer.set_auto_zoom();
  }
  detach() {
    const viewer = this.owner;
    if (!viewer) return;
    if (viewer.renderer?.selection === this) viewer.renderer.setSelection(null);
    this.pending = null;
    this.pose = null;
    if (
      this.pass?.parent === viewer.renderer?.program &&
      !viewer.renderer?.lost
    )
      this.pass?.dispose();
    this.pass = null;
    this.cache.clear();
    this.cache.set(this.frame.id, this.frame);
    if (viewer._preview === this) viewer._preview = null;
    this.owner = null;
    viewer._invalidate();
  }
  setTransform(kind, value) {
    if (
      !["position", "rotation"].includes(kind) ||
      !value ||
      !axes.every(
        (a) =>
          Number.isFinite(value[a]) &&
          Math.abs(value[a]) <= (kind === "rotation" ? 360000 : 1e12),
      )
    )
      return false;
    for (const a of axes)
      if (kind === "position") this[a] = value[a];
      else this["rotation" + a] = value[a] * rad;
    this.owner?._invalidate();
    return true;
  }
  setAppearance(percent, opacity) {
    if (
      !Number.isFinite(percent) ||
      percent < 1 ||
      percent > 1000 ||
      !Number.isFinite(opacity) ||
      opacity < 0.05 ||
      opacity > 1
    )
      return;
    this.percent = percent;
    this.opacity = opacity;
    this.scaleVector.fill((this.baseScale * percent) / 100);
    this.owner?._invalidate();
  }
  reset() {
    this.setTransform("position", this.initial);
    this.setTransform("rotation", { x: 0, y: 0, z: 0 });
    this.setAppearance(100, 1);
  }
  getState() {
    const position = xyz([this.x, this.y, this.z]);
    return {
      id: this.id,
      position,
      center: { ...position },
      radius: this.scaleVector[0],
      originalPosition: { ...this.initial },
      rotation: xyz(axes.map((a) => this["rotation" + a] / rad)),
      originalRotation: { x: 0, y: 0, z: 0 },
      animationPivot: true,
      scale: this.percent,
      opacity: this.opacity,
    };
  }
}
