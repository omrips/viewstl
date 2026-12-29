// A preview is a separate scene attachment, never a mesh or a model ID.
// Only a local basename is allowed. VSB always uses a fixed archive member.
export const previewMember = "preview.webp";
export const previewLimit = 32 * 1024 * 1024;
const invalid = () => {
  throw new Error("Invalid WebP preview in scene");
};
function number(value, min, max) {
  if (!Number.isFinite(value) || value < min || value > max) invalid();
  return value;
}
function point(value, limit) {
  return Object.fromEntries(
    ["x", "y", "z"].map((a) => [a, number(value?.[a], -limit, limit)]),
  );
}
export function validatePreview(input) {
  if (
    input?.version !== 1 ||
    typeof input.filename !== "string" ||
    input.filename.length > 1024 ||
    !/\.webp$/i.test(input.filename) ||
    /[\\/\x00-\x1f\x7f]/.test(input.filename)
  )
    invalid();
  const { row, column, zoom } = input.view || {};
  if (!Number.isInteger(row) || !Number.isInteger(column)) invalid();
  const result = {
    version: 1,
    filename: input.filename,
    view: {
      row: number(row, 0, 14),
      column: number(column, 0, 119),
      zoom: number(zoom, 0.25, 4),
    },
  };
  const p = input.placement;
  if (p !== undefined)
    result.placement = {
      position: point(p.position, 1e12),
      rotation: point(p.rotation, 360000),
      originalPosition: point(p.originalPosition, 1e12),
      baseRadius: number(p.baseRadius, 1e-12, 1e12),
      scale: number(p.scale, 1, 1000),
      opacity: number(p.opacity, 0.05, 1),
    };
  return result;
}
