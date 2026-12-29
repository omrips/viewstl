// ViewSTL WebP v1. The standard ANMF row plays in image viewers. The VSTL
// directory and extra VFRM rows are optional application-specific RIFF chunks.
// Use independent VP8 (optionally ALPH + VP8) keyframes, never pending/delta frames or URLs.
import { previewLimit as maxBytes } from "./scene-preview.js";
const sources = new WeakMap();
export function previewSource(preview) {
  return sources.get(preview);
}
const maxFrames = 360;
// One bounded, fixed-stride depth directory. Each map uses the same
// coarse proxy, never the source model's per-pixel depth buffer.
export const depthSide = 40;
export const depthCells = 32;
function checkDepth(data, meta) {
  requireValid(
    data.length ===
      8 + meta.columns * meta.elevations.length * depthSide ** 2 &&
      data[0] === 1 &&
      data[1] === depthSide &&
      data[2] === depthCells &&
      data[3] === 16,
  );
  const aspect = new DataView(data.buffer, data.byteOffset, 8).getFloat32(
    4,
    true,
  );
  requireValid(
    aspect > 0 && aspect <= 1 && data.subarray(8).every((v) => v <= 16),
  );
  return { aspect, maps: data.subarray(8) };
}
const encoder = new TextEncoder();
const invalid = () => {
  throw new Error("Invalid or incomplete ViewSTL WebP preview.");
};
const requireValid = (ok) => {
  if (!ok) invalid();
};
const u24 = (a, i) => a[i] | (a[i + 1] << 8) | (a[i + 2] << 16);
const put24 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255];
const tag = (a, i) => String.fromCharCode(...a.subarray(i, i + 4));
function header(id, n) {
  const bytes = new Uint8Array(8);
  bytes.set(encoder.encode(id));
  new DataView(bytes.buffer).setUint32(4, n, true);
  return bytes;
}
function chunk(id, data) {
  return new Blob([header(id, data.size), data, new Uint8Array(data.size & 1)]);
}
function webp(parts) {
  const body = new Blob(["WEBP", ...parts]);
  if (body.size + 8 > maxBytes) throw new Error("WebP preview exceeds 32 MiB.");
  return new Blob([header("RIFF", body.size), body], { type: "image/webp" });
}
function* chunks(a, start = 0) {
  const view = new DataView(a.buffer, a.byteOffset, a.length);
  for (let i = start, n = 0; i < a.length; n++) {
    requireValid(i + 8 <= a.length && n < maxFrames + 16);
    const size = view.getUint32(i + 4, true),
      end = i + 8 + size;
    requireValid(end + (size & 1) <= a.length);
    yield { id: tag(a, i), data: a.subarray(i + 8, end) };
    i = end + (size & 1);
  }
}
function riff(a) {
  requireValid(
    a.length >= 12 &&
      tag(a, 0) === "RIFF" &&
      tag(a, 8) === "WEBP" &&
      new DataView(a.buffer, a.byteOffset).getUint32(4, true) === a.length - 8,
  );
  return chunks(a, 12);
}
function checkFrame(bytes, width, height) {
  // Enforce coded dimensions before handing any user input to the image decoder.
  const [first, second, third] = chunks(bytes);
  const alpha = first?.id === "ALPH";
  if (alpha) {
    const data = first.data;
    requireValid(
      data.length > 1 &&
        (data[0] & 0xc0) === 0 &&
        (data[0] & 0x30) <= 16 &&
        ((data[0] & 3) === 1 ||
          ((data[0] & 3) === 0 && data.length === width * height + 1)),
    );
  }
  const image = alpha ? second : first;
  requireValid(image?.id === "VP8 " && !(alpha ? third : second));
  const a = image.data;
  requireValid(
    a.length >= 10 &&
      !(a[0] & 1) &&
      u24(a, 3) === 0x2a019d &&
      (a[6] | (a[7] << 8)) === width &&
      (a[8] | (a[9] << 8)) === height,
  );
  return bytes;
}
function extended(width, height, flags) {
  return chunk(
    "VP8X",
    new Blob([
      Uint8Array.of(flags, 0, 0, 0, ...put24(width - 1), ...put24(height - 1)),
    ]),
  );
}
function layout(meta) {
  if (meta?.version !== 1) throw new Error("Unsupported ViewSTL WebP version.");
  const { columns, elevations, defaultRow, startAngle } = meta;
  requireValid(
    Number.isInteger(columns) &&
      columns >= 2 &&
      columns <= 120 &&
      Array.isArray(elevations) &&
      elevations.length >= 1 &&
      elevations.length <= 15 &&
      elevations.every(
        (v, i) =>
          Number.isFinite(v) &&
          Math.abs(v) <= 90 &&
          (!i || v > elevations[i - 1]),
      ) &&
      Number.isInteger(defaultRow) &&
      defaultRow >= 0 &&
      defaultRow < elevations.length &&
      Number.isFinite(startAngle) &&
      startAngle >= 0 &&
      startAngle < 360 &&
      columns * elevations.length <= maxFrames,
  );
  return {
    version: 1,
    columns,
    elevations: Object.freeze([...elevations]),
    defaultRow,
    startAngle,
  };
}

export async function readWebPPreview(file, { signal } = {}) {
  signal?.throwIfAborted();
  if (
    !file?.arrayBuffer ||
    !Number.isSafeInteger(file.size) ||
    file.size > maxBytes
  )
    throw new Error("Choose a local ViewSTL WebP preview up to 32 MiB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  signal?.throwIfAborted();
  const frames = [],
    extra = [];
  let meta,
    depth,
    width,
    height,
    animation = "none";
  for (const { id, data } of riff(bytes)) {
    if (id === "VP8X") {
      requireValid(!width && data.length === 10);
      width = u24(data, 4) + 1;
      height = u24(data, 7) + 1;
      requireValid(width <= 2048 && height <= 2048);
      if (data[0] & 2) animation = "header";
    } else if (id === "ANIM") {
      requireValid(animation === "header" && data.length === 6);
      animation = "ready";
    } else if (id === "ANMF") {
      requireValid(animation === "ready" && !meta && frames.length < 120);
      frames.push(data);
    } else if (id === "VSTL") {
      requireValid(!meta && frames.length && data.length <= 4096);
      let json;
      try {
        json = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(data),
        );
      } catch {
        invalid();
      }
      meta = layout(json);
    } else if (id === "VSDP") {
      requireValid(meta && !depth);
      depth = checkDepth(data, meta);
    } else if (id === "VFRM") {
      requireValid(meta && extra.length < maxFrames);
      extra.push(data);
    }
  }
  if (!meta)
    throw new Error(
      "This WebP has no ViewSTL preview data. Choose a WebP saved with the interactive preview option.",
    );
  const { columns, elevations, defaultRow } = meta;
  requireValid(
    frames.length === columns &&
      extra.length === columns * (elevations.length - 1),
  );
  // Standard row uses full-canvas replacement without alpha blending.
  const images = frames.map((frame) => {
    requireValid(
      frame.length >= 16 &&
        !u24(frame, 0) &&
        !u24(frame, 3) &&
        u24(frame, 6) + 1 === width &&
        u24(frame, 9) + 1 === height &&
        frame[15] === 2,
    );
    return checkFrame(frame.subarray(16), width, height);
  });
  for (const frame of extra) checkFrame(frame, width, height);
  const all = [...extra];
  all.splice(defaultRow * columns, 0, ...images);
  const stillHeader = extended(width, height, 0x10);
  const hasAlpha = all.map((data) => tag(data, 0) === "ALPH");
  const preview = Object.freeze({
    ...meta,
    width,
    height,
    depth: depth || null,
    transparent: hasAlpha.every(Boolean),
    frame(row, column) {
      requireValid(
        Number.isInteger(row) &&
          row >= 0 &&
          row < elevations.length &&
          Number.isInteger(column) &&
          column >= 0 &&
          column < columns,
      );
      const i = row * columns + column;
      return webp(hasAlpha[i] ? [stillHeader, all[i]] : [all[i]]);
    },
  });
  const name = file.name;
  sources.set(preview, {
    bytes,
    name:
      typeof name === "string" &&
      name.length <= 1024 &&
      /\.webp$/i.test(name) &&
      !/[\\/\x00-\x1f\x7f]/.test(name)
        ? name
        : "preview.webp",
  });
  return preview;
}

// Keep only encoded frame bytes as we go. No file names, source data,
// camera distances or model measurements are written to the preview.
export function previewWriter(settings, width, height) {
  const meta = layout(settings);
  requireValid(
    [width, height].every((n) => Number.isInteger(n) && n >= 1 && n <= 2048),
  );
  const canvas = [...put24(width - 1), ...put24(height - 1)];
  const { columns, elevations, defaultRow } = meta;
  const base = [];
  let animatedAlpha = false;
  const extra = [chunk("VSTL", new Blob([JSON.stringify(meta)]))];
  let count = 0,
    size = 0;
  return {
    async append(blob) {
      if (blob?.type !== "image/webp")
        throw new Error("This browser cannot encode WebP. Try Chrome or Edge.");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const parts = [...riff(bytes)];
      const image = parts.find((c) => c.id === "VP8 ");
      const alpha = parts.find((c) => c.id === "ALPH");
      if (!image)
        throw new Error("The browser must support lossy WebP encoding.");
      const color = chunk("VP8 ", new Blob([image.data]));
      const payload = alpha
        ? new Blob([chunk("ALPH", new Blob([alpha.data])), color])
        : color;
      checkFrame(new Uint8Array(await payload.arrayBuffer()), width, height);
      const main = Math.floor(count / columns) === defaultRow;
      if (main && alpha) animatedAlpha = true;
      const part = main
        ? chunk(
            "ANMF",
            new Blob([
              Uint8Array.of(0, 0, 0, 0, 0, 0, ...canvas, ...put24(100), 2),
              payload,
            ]),
          )
        : chunk("VFRM", payload);
      if ((size += part.size) > maxBytes)
        throw new Error("WebP preview exceeds 32 MiB.");
      (main ? base : extra).push(part);
      count++;
    },
    finish(depth) {
      requireValid(count === columns * elevations.length);
      const parts = [
        extended(width, height, animatedAlpha ? 0x12 : 2),
        chunk("ANIM", new Blob([new Uint8Array(6)])),
        ...base,
        ...extra,
      ];
      if (depth) {
        const bytes = new Uint8Array(8 + depth.maps.length);
        bytes.set([1, depthSide, depthCells, 16]);
        new DataView(bytes.buffer).setFloat32(4, depth.aspect, true);
        bytes.set(depth.maps, 8);
        checkDepth(bytes, meta);
        parts.push(chunk("VSDP", new Blob([bytes])));
      }
      return webp(parts);
    },
  };
}
