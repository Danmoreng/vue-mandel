import BaseDecimal from "decimal.js";
import { MAX_ZOOM } from "../../deepzoom/math";
const Decimal = BaseDecimal.clone({ precision: MAX_ZOOM + 52 });
// The displacement maps a destination pixel to the old top-down raster.
export function transform(a, b) {
  if (a.exact && b.exact) {
    const u = a.exact,
      v = b.exact;
    return [
      new Decimal(v.x).minus(u.x).mul(a.renderWidth).div(u.s).toNumber(),
      new Decimal(u.y).minus(v.y).mul(a.renderHeight).div(u.s).toNumber(),
      new Decimal(v.s).div(u.s).toNumber(),
    ];
  }
  return [
    ((b.zoomCenter[0] - a.zoomCenter[0]) * a.renderWidth) / a.zoomSize,
    (-(b.zoomCenter[1] - a.zoomCenter[1]) * a.renderHeight) / a.zoomSize,
    b.zoomSize / a.zoomSize,
  ];
}
export function shift(a, b) {
  if (
    !a ||
    a.renderWidth !== b.renderWidth ||
    a.renderHeight !== b.renderHeight ||
    a.zoomSize !== b.zoomSize ||
    a.mode !== b.mode ||
    a.ref !== b.ref ||
    a.algorithm !== b.algorithm
  )
    return null;
  if (a.exact || b.exact) {
    if (a.exact?.s !== b.exact?.s) return null;
  }
  const [dx, dy] = transform(a, b);
  if (
    !Number.isFinite(dx + dy) ||
    Math.abs(dx) >= a.renderWidth ||
    Math.abs(dy) >= a.renderHeight
  )
    return null;
  for (const [i, d] of [dx, dy].entries()) {
    if (!d) continue;
    if (Math.round(d) === 0) return null;
    const uncertainty = a.exact
      ? 1e-10
      : (4 *
          Number.EPSILON *
          (Math.abs(a.zoomCenter[i]) + Math.abs(b.zoomCenter[i]) + a.zoomSize) *
          (i ? a.renderHeight : a.renderWidth)) /
        a.zoomSize;
    if (uncertainty > 1e-4 || Math.abs(d - Math.round(d)) > uncertainty)
      return null;
  }
  return [Math.round(dx) || 0, Math.round(dy) || 0];
}

export function regions(w, h, delta) {
  if (!delta) return { dirty: [[0, 0, w, h]] };
  const [x, y] = delta;
  const left = Math.max(0, -x),
    top = Math.max(0, -y);
  const width = w - Math.abs(x),
    height = h - Math.abs(y);
  const dirty = [];
  if (x) dirty.push([x > 0 ? width : 0, 0, Math.abs(x), h]);
  if (y) dirty.push([left, y > 0 ? height : 0, width, Math.abs(y)]);
  return {
    dirty,
    copy: {
      source: { x: left + x, y: top + y },
      target: { x: left, y: top },
      size: [width, height],
    },
  };
}

export function* batches([left, top, w, h], tile, budget) {
  const width = Math.min(
    w,
    Math.max(tile, Math.floor(budget / tile / tile) * tile)
  );
  const height = Math.max(tile, Math.floor(budget / width / tile) * tile);
  for (let y = 0; y < h; y += height)
    for (let x = 0; x < w; x += width)
      yield [
        left + x,
        top + y,
        Math.min(w - x, width),
        Math.min(h - y, height),
      ];
}
