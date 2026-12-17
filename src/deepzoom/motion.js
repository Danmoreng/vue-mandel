import BaseDecimal from "decimal.js";
import { MAX_ZOOM } from "./math";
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

// A nearby live camera can use the uploaded orbit until the gesture settles.
export function liveReference(view, s) {
  if (
    !s.motion ||
    !view ||
    view.mode !== s.mode ||
    view.renderWidth !== s.renderWidth ||
    view.renderHeight !== s.renderHeight ||
    view.maxIterations < s.maxIterations
  )
    return null;
  const [x, y, k] = transform(view, s);
  const { renderWidth: w, renderHeight: h } = s;
  if (!(k >= 0.5 && k <= 2 && Math.abs(x) < w && Math.abs(y) < h)) return null;
  const prev = view.orbit;
  return {
    ...prev,
    hit: true,
    workerMs: 0,
    series: [0, 0, 0],
    size: prev.size * k,
    offset: [
      prev.offset[0] + (x / w) * prev.size,
      prev.offset[1] - (y / w) * prev.size,
    ],
  };
}
export function initialMotionScale(s) {
  const samples = s.renderWidth * s.renderHeight;
  return samples * Math.min(4096, s.maxIterations) > 5e9
    ? 4
    : samples > 1500000 || s.maxIterations > 350
    ? 2
    : 1;
}
