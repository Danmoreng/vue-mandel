import { logScale } from "./navigation";
import { camera, prefix } from "./math";

export function kernel(api) {
  let cached = null,
    live = null,
    id = 0;
  const input = new TextEncoder();
  function reset(r, D) {
    const { x, y, bits } = r;
    let n = 0;
    if (bits) {
      const k = new D(2).pow(bits);
      const bytes = input.encode(
        [x, y].map((v) => v.mul(k).round().toFixed(0)).join(",")
      );
      n = bytes.length;
      if (n > 4096) throw Error("Reference exceeds fixed-point input capacity");
      new Uint8Array(api.memory.buffer, api.input(), n).set(bytes);
    }
    api.reset(x.toNumber(), y.toNumber(), bits, n);
    live = r;
  }
  async function build(x, y, bits, limit, D, yieldWork, old) {
    const r = old || {
      x,
      y,
      bits,
      id: ++id,
      steps: 0,
      escaped: false,
      data: new Float64Array(2 * (limit + 1)),
    };
    if (r.steps >= limit || r.escaped) return r;
    if (r.data.length < 2 * (limit + 1)) {
      const data = new Float64Array(2 * (limit + 1));
      data.set(r.data);
      r.data = data;
    }
    if (live !== r) {
      reset(r, D);
      r.steps = 0;
    }
    let sinceYield = 0;
    while (r.steps < limit && !r.escaped) {
      const n = api.advance(Math.min(512, limit - r.steps));
      const count = Math.abs(n);
      r.data.set(
        new Float64Array(api.memory.buffer, api.output(), 2 * count),
        2 * r.steps + 2
      );
      r.steps += count;
      r.escaped = n < 0;
      sinceYield += count;
      if (sinceYield >= 4096) {
        await yieldWork();
        sinceYield = 0;
      }
    }
    return r;
  }
  async function orbit(s, yieldWork) {
    const { x, y, D, bits, scale, w, h } = camera(s);
    const depth = s.mode === "Multi" ? bits : 0;
    const nearby =
      !s.local &&
      cached &&
      cached.bits >= depth &&
      cached.x.minus(x).abs().lte(scale) &&
      cached.y.minus(y).abs().lte(scale.mul(h).div(w));
    const focus = s.local ?? [0, 0];
    let r = await build(
      x.plus(scale.mul(focus[0])),
      y.plus(scale.mul(focus[1])),
      depth,
      s.maxIterations,
      D,
      yieldWork,
      nearby ? cached : null
    );
    if (!s.local && !nearby && r.escaped && r.steps > 8) {
      for (const [a, b] of [
        [0.25, 0.25],
        [-0.25, -0.25],
        [0.25, -0.25],
        [-0.25, 0.25],
      ]) {
        const test = await build(
          x.plus(scale.mul(a)),
          y.plus(scale.mul(b).mul(h).div(w)),
          depth,
          s.maxIterations,
          D,
          yieldWork
        );
        if (test.steps > r.steps) r = test;
        if (!r.escaped) break;
      }
    }
    if (!s.local) cached = r;
    const power = scale.lt("1e-14")
      ? Math.floor(logScale(scale.toString()) / Math.LN2)
      : 0;
    const factor = new D(2).pow(power);
    const offset = [
      x.minus(r.x).div(factor).toNumber(),
      y.minus(r.y).div(factor).toNumber(),
    ];
    const size = scale.div(factor).toNumber();
    const data = r.data.subarray(
      0,
      2 * (Math.min(s.maxIterations, r.steps) + 1)
    );
    let packingError = 0;
    const packed = Float32Array.from(data);
    for (let i = 0; i < data.length; i++)
      packingError = Math.max(packingError, Math.abs(data[i] - packed[i]));
    if (!(packingError < 1e-5))
      throw Error("Reference is outside the FP32 packing range");
    const series =
      s.skip && power === 0
        ? prefix(data, Math.hypot(...offset) + size * Math.hypot(1, h / w))
        : [0, 0, 0];
    const tip = r.x.plus(2).div(factor).toNumber();
    const axis = r.y.div(factor).toNumber();
    return {
      tip: [tip, axis].map((v) => Math.max(-1e30, Math.min(1e30, v))),
      data: packed,
      offset,
      power,
      size,
      series,
      bits: r.bits || 53,
      ref: r.id,
      hit: !!nearby,
      packingError,
      escaped: r.escaped,
    };
  }
  async function repair(s, indices, yieldWork) {
    const { x, y, scale, w, h, bits, D } = camera(s, 24 + (s.guard ?? 0));
    const results = [];
    for (const i of indices) {
      const cx = x.plus(scale.mul(2 * (i % w) + 1 - w).div(2 * w));
      const cy = y.plus(scale.mul(h - 2 * Math.floor(i / w) - 1).div(2 * w));
      const r = await build(
        cx,
        cy,
        bits + 48 + (s.guard ?? 0),
        s.maxIterations,
        D,
        yieldWork
      );
      results.push(r.escaped ? r.steps : 0xfffffffe);
      if (results.length % 8 === 0) await yieldWork();
    }
    return results;
  }
  return { orbit, repair };
}
