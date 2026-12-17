export function snapshot(s) {
  return {
    renderWidth: s.renderWidth,
    renderHeight: s.renderHeight,
    zoomCenter: [...s.zoomCenter],
    zoomSize: s.zoomSize,
    maxIterations: s.maxIterations,
    colorMap: s.colorMap,
    invertColorMap: s.invertColorMap,
    precision: s.precision,
    exact: s.exact && { ...s.exact },
  };
}

export function scheduler(draw) {
  let pending = null;
  return {
    request() {
      if (pending === null)
        pending = requestAnimationFrame(() => {
          pending = null;
          draw();
        });
    },
    cancel() {
      if (pending !== null) cancelAnimationFrame(pending);
      pending = null;
    },
  };
}

export function point(s, x, y) {
  const {
    renderWidth: w,
    renderHeight: h,
    zoomCenter: [a, b],
    zoomSize: z,
  } = s;
  return [
    a + ((x + 0.5) / w - 0.5) * z,
    ((b + (0.5 - (y + 0.5) / h) * z) * h) / w,
  ];
}
