import { depthSide as D, depthCells as N } from "./webp-container.js";
import { cross, dot } from "./math.js";

// All views share one low-resolution visual hull. A denser sequence of
// photos cannot leak more depth detail than this fixed 32^3 occupancy grid.
const S = 64,
  rad = Math.PI / 180;
const index = (x, y, z) => x + N * (y + N * z);
const point = (x, y, z) => [x, y, z].map((v) => ((v + 0.5) * 2) / N - 1);
function views(meta, aspect) {
  const lens = Math.tan(Math.PI / 8) * aspect;
  const focal = Math.hypot(lens, 1.055);
  return meta.elevations.flatMap((e) =>
    Array.from({ length: meta.columns }, (_, c) => {
      const yaw = (meta.startAngle + (c * 360) / meta.columns) * rad,
        pitch = e * rad;
      const back = [
        Math.sin(yaw) * Math.cos(pitch),
        -Math.cos(yaw) * Math.cos(pitch),
        Math.sin(pitch),
      ];
      const right = [Math.cos(yaw), Math.sin(yaw), 0],
        up = cross(back, right);
      return {
        back,
        // Cover the projected area of each coarse cell. A single point per
        // voxel leaves cracks where a more distant surface shows through.
        rasterize(v, maps, offset) {
          const z = dot(v, back);
          const k = (0.5 * D) / (focal - lens * z);
          const x = D * 0.5 + dot(v, right) * k - 0.5;
          const y = D * 0.5 - dot(v, up) * k - 0.5;
          const reach = Math.max(0.8, (Math.SQRT2 * k) / N);
          const depth = Math.min(16, Math.max(1, 1 + Math.floor((z + 1) * 8)));
          for (
            let j = Math.max(0, Math.ceil(y - reach));
            j <= Math.min(D - 1, y + reach);
            j++
          )
            for (
              let i = Math.max(0, Math.ceil(x - reach));
              i <= Math.min(D - 1, x + reach);
              i++
            ) {
              if ((x - i) ** 2 + (y - j) ** 2 > reach * reach) continue;
              const at = offset + j * D + i;
              maps[at] = Math.max(maps[at], depth);
            }
        },
        project(v, n) {
          const z = dot(v, back),
            k = (0.5 * n) / (focal - lens * z);
          const u = Math.floor(n * 0.5 + dot(v, right) * k);
          const y = Math.floor(n * 0.5 - dot(v, up) * k);
          return u < 0 || u >= n || y < 0 || y >= n ? -1 : u + y * n;
        },
      };
    }),
  );
}
export function sampleViews(meta) {
  const step = Math.max(1, Math.ceil(meta.columns / 12));
  const rows = new Set([0, meta.defaultRow, meta.elevations.length - 1]);
  return [...rows].flatMap((row) =>
    Array.from(
      { length: Math.ceil(meta.columns / step) },
      (_, i) => row * meta.columns + i * step,
    ),
  );
}
function cells(fn) {
  for (let z = 1; z < N - 1; z++)
    for (let y = 1; y < N - 1; y++)
      for (let x = 1; x < N - 1; x++) {
        const v = point(x, y, z);
        if (dot(v, v) < 1.01) fn(index(x, y, z), v);
      }
}
function visualHull(cameras, masks) {
  const grid = new Uint8Array(N ** 3);
  // Tolerate rasterization differences and fill narrow holes. Only the
  // silhouettes participate. Internal surfaces and measurements are absent.
  cells((i, v) => {
    let missed = 0;
    for (const [id, mask] of masks) {
      const p = cameras[id].project(v, S);
      if (p < 0 || !mask[p])
        if (++missed > Math.floor(masks.size * 0.08)) return;
    }
    grid[i] = 1;
  });
  if (!grid.includes(1))
    throw new Error(
      "This preview is too thin for simplified depth. Try a solid view.",
    );
  return grid;
}
function dilate(mask) {
  const out = new Uint8Array(S * S);
  for (let y = 1; y < S - 1; y++)
    for (let x = 1; x < S - 1; x++) {
      const i = y * S + x;
      out[i] =
        mask[i] || mask[i - 1] || mask[i + 1] || mask[i - S] || mask[i + S];
    }
  return out;
}
export function depthCapture(document, meta, aspect) {
  const selected = new Set(sampleViews(meta)),
    masks = new Map();
  const scratch = document.createElement("canvas");
  scratch.width = scratch.height = S;
  const ctx = scratch.getContext("2d", { willReadFrequently: true });
  return {
    sample(i, canvas, x, y, side) {
      if (!selected.has(i)) return;
      ctx.clearRect(0, 0, S, S);
      ctx.drawImage(canvas, x, y, side, side, 0, 0, S, S);
      const pixels = ctx.getImageData(0, 0, S, S).data;
      masks.set(
        i,
        dilate(
          Uint8Array.from(
            { length: S * S },
            (_, k) => +(pixels[4 * k + 3] > 28),
          ),
        ),
      );
    },
    finish() {
      return simplifyDepth(meta, aspect, masks);
    },
  };
}
export function simplifyDepth(meta, aspect, masks) {
  const cameras = views(meta, (aspect = Math.fround(aspect)));
  const grid = visualHull(cameras, masks),
    maps = new Uint8Array(D * D * cameras.length);
  cells((i, v) => {
    if (!grid[i]) return;
    for (let j = 0; j < cameras.length; j++)
      cameras[j].rasterize(v, maps, j * D * D);
  });
  return { aspect, maps };
}
