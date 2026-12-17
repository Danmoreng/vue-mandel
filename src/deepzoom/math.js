import Decimal from "decimal.js";

export const MAX_STEPS = 262144;
export const MAX_ZOOM = 1000;
export function camera(s, extra = 0) {
  const size = s.exact?.s ?? s.zoomSize;
  const digits = Math.max(0, -new Decimal(size).e);
  const D = Decimal.clone({ precision: digits + 60 + extra });
  const w = s.renderWidth,
    h = s.renderHeight;
  const x = new D(s.exact?.x ?? s.zoomCenter[0]);
  const y = new D(s.exact?.y ?? s.zoomCenter[1]).mul(h).div(w);
  const scale = new D(size);
  const bits =
    Math.ceil((digits + Math.log10(w)) * Math.LOG2E * Math.LN10) + 80;
  return { x, y, scale, D, bits, w, h };
}
export function precision(s, previous) {
  if (s.precision === "direct") return "FP32";
  // Entirely outside the escape disk. The first step suffices even
  // for a subnormal view size, so there is no reference to pack.
  if (
    Math.abs(s.zoomCenter[0]) - s.zoomSize / 2 > 2.01 ||
    ((Math.abs(s.zoomCenter[1]) - s.zoomSize / 2) * s.renderHeight) /
      s.renderWidth >
      2.01
  )
    return "FP32";
  const pitch = s.zoomSize / s.renderWidth;
  const spacing = Math.max(
    Math.abs(s.zoomCenter[0]),
    Math.abs((s.zoomCenter[1] * s.renderHeight) / s.renderWidth),
    0.01
  );
  if (
    s.precision !== "deep" &&
    pitch > spacing * 2 ** -23 * (previous === "FP32" ? 8 : 16)
  )
    return "FP32";
  return pitch > spacing * 2 ** -39 ? "FP64" : "Multi";
}

// A conservative first-order series at the reference. E bounds all omitted
// terms for |delta c| <= radius. Never skip a possible bailout.
export function prefix(data, radius) {
  let a = 0,
    b = 0,
    error = 0,
    skip = 0;
  for (let i = 0; i < data.length / 2 - 2 && i < 4095; i++) {
    const x = data[i * 2],
      y = data[i * 2 + 1];
    const bound = Math.hypot(a, b) * radius + error;
    const next = 2 * Math.hypot(x, y) * error + bound * bound;
    const u = 2 * (x * a - y * b) + 1,
      v = 2 * (x * b + y * a);
    const growth = Math.hypot(u, v);
    if (
      !Number.isFinite(growth) ||
      growth > 1e18 ||
      next > 1e-10 * growth * radius ||
      Math.hypot(data[i * 2 + 2], data[i * 2 + 3]) + growth * radius + next >=
        1.99
    )
      break;
    a = u;
    b = v;
    error = next;
    skip++;
  }
  return skip >= 16 ? [a, b, skip] : [0, 0, 0];
}
