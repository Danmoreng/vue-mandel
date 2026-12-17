// Optional experiment. Each atlas slot holds one complete tile on an anchored grid.
export function history(device, texture, size) {
  const side = 4096,
    cols = side / size;
  const atlas = texture(side, side),
    scratch = texture(size, size);
  const entries = new Map();
  const key = (x, y) => x + "," + y;
  function store(encoder, src, origin, x, y) {
    const k = key(x, y);
    if (entries.has(k)) return;
    let index = entries.size;
    if (index === cols * cols) {
      const oldest = entries.keys().next().value;
      index = entries.get(oldest);
      entries.delete(oldest);
    }
    entries.set(k, index);
    encoder.copyTextureToTexture(
      { texture: src, origin },
      {
        texture: atlas,
        origin: [(index % cols) * size, Math.floor(index / cols) * size],
      },
      [size, size]
    );
  }
  function* cells([ox, oy], w, h, border) {
    for (
      let y = Math.ceil((oy - border) / size) * size;
      y + size <= oy + h + border;
      y += size
    )
      for (
        let x = Math.ceil((ox - border) / size) * size;
        x + size <= ox + w + border;
        x += size
      )
        if (!entries.has(key(x, y))) yield [x, y];
  }
  function capture(src, offset) {
    const enc = device.createCommandEncoder();
    for (const [x, y] of cells(offset, src.width, src.height, 0))
      store(enc, src, [x - offset[0], y - offset[1]], x, y);
    device.queue.submit([enc.finish()]);
  }
  async function prefetch(src, offset, current, draw) {
    for (const [x, y] of cells(offset, src.width, src.height, 256)) {
      if (!current()) return;
      await draw(scratch, [x, y]);
      if (!current()) return;
      const enc = device.createCommandEncoder();
      store(enc, scratch, [0, 0], x, y);
      device.queue.submit([enc.finish()]);
    }
  }
  function restore(enc, dst, [ox, oy], rects, stats) {
    const gaps = [];
    for (const [l, t, w, h] of rects) {
      // Keep contiguous missing runs together.
      for (let y = t; y < t + h; ) {
        const ty = Math.floor((y + oy) / size) * size;
        const bh = Math.min(t + h - y, ty + size - y - oy);
        let run = null;
        for (let x = l; x < l + w; ) {
          const tx = Math.floor((x + ox) / size) * size;
          const bw = Math.min(l + w - x, tx + size - x - ox);
          const slot = entries.get(key(tx, ty));
          if (slot === undefined) {
            if (!run) {
              run = [x, y, 0, bh];
              gaps.push(run);
            }
            run[2] += bw;
          } else {
            run = null;
            enc.copyTextureToTexture(
              {
                texture: atlas,
                origin: [
                  (slot % cols) * size + x + ox - tx,
                  Math.floor(slot / cols) * size + y + oy - ty,
                ],
              },
              { texture: dst, origin: [x, y] },
              [bw, bh]
            );
            stats.reused += bw * bh;
          }
          x += bw;
        }
        y += bh;
      }
    }
    return gaps;
  }
  return {
    capture,
    restore,
    prefetch,
    clear: () => entries.clear(),
    destroy() {
      atlas.destroy();
      scratch.destroy();
    },
  };
}
