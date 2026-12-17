import Decimal from "decimal.js";
import { MAX_ZOOM } from "./math";

// Decimal strings are authoritative at deep scales. Numbers remain the
// public representation for ordinary views and the WebGL2 baseline.
const D = Decimal.clone({ precision: MAX_ZOOM + 52 });
const smallest = new D(10).pow(-MAX_ZOOM);
export function decimal(value) {
  const str = String(value).trim();
  if (
    str.length > MAX_ZOOM + 55 ||
    !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(str)
  )
    return null;
  const v = new D(str);
  return v.isFinite() ? v : null;
}
export function cameraState(s) {
  return (
    s.exact ?? {
      x: String(s.zoomCenter[0]),
      y: String(s.zoomCenter[1]),
      s: String(s.zoomSize),
    }
  );
}
export function setScale(s, size) {
  if (size.lt(smallest) || size.gt("1e30")) {
    s.inputMessage = "Zoom must be between 1e-30 and 1e1000.";
    return;
  }
  s.inputMessage = "";
  s.exact = { ...cameraState(s), s: size.toString() };
  s.zoomSize = size.toNumber();
  const inverse = new D(1).div(size).toSignificantDigits(MAX_ZOOM + 25);
  s.zoomSizeInverted = inverse.gte(1e14)
    ? inverse.toString()
    : inverse.toNumber();
  if (!s.customIterations) s.calcIterations();
}
export function step(s, delta) {
  if (s.zoomSize > 1e-7) {
    const next =
      delta > 0 ? s.zoomSize - s.zoomSize / 10 : s.zoomSize + s.zoomSize / 10;
    if (next > 1e30) return;
    s.zoomSize = next;
    if (s.exact) s.exact.s = String(next);
    s.syncZoomSizeInverted();
    if (!s.customIterations) s.calcIterations();
  } else {
    setScale(s, new D(cameraState(s).s).mul(delta > 0 ? ".9" : "1.1"));
    if (typeof s.zoomSizeInverted === "number") s.syncZoomSizeInverted();
  }
}
export function pan(s, dx, dy) {
  if (s.zoomSize > 1e-7) {
    s.zoomCenter[0] += (dx / s.clientWidth) * s.zoomSize;
    s.zoomCenter[1] += (dy / s.clientHeight) * s.zoomSize;
    if (s.exact)
      Object.assign(s.exact, {
        x: String(s.zoomCenter[0]),
        y: String(s.zoomCenter[1]),
      });
    return;
  }
  const a = cameraState(s);
  const x = new D(a.x).plus(new D(dx).div(s.clientWidth).mul(a.s));
  const y = new D(a.y).plus(new D(dy).div(s.clientHeight).mul(a.s));
  s.exact = { ...a, x: x.toString(), y: y.toString() };
  s.zoomCenter = [x.toNumber(), y.toNumber()];
}
export function logScale(size) {
  const d = new Decimal(size);
  return Math.log(d.div(new Decimal(10).pow(d.e)).toNumber()) + d.e * Math.LN10;
}
export function iterations(s) {
  const log =
    s.zoomSize >= 1e-300
      ? Math.log(1 / s.zoomSize)
      : -logScale(cameraState(s).s);
  return Math.max(100, Math.floor(log * 40));
}
export function deepExample(s) {
  const y = new D("0.131825904205330").mul(s.renderWidth).div(s.renderHeight);
  s.setZoomCenter(0, "-0.743643887037151");
  s.setZoomCenter(1, y.toSignificantDigits(60).toString());
  s.setZoomSizeInverted("1e9");
  s.setCustomIterations(1300);
  s.precision = "auto";
  s.setRendererBackend("webgpu");
}
