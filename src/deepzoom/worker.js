import url from "./mandel.wasm?url";
import { kernel } from "./kernel";
let instance,
  current = 0,
  queue = Promise.resolve();
async function work({ id, state, indices }) {
  if (current !== id || !state) return;
  const start = performance.now();
  const checkpoint = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (current !== id) throw Error("cancelled");
  };
  let compileMs = 0;
  try {
    if (!instance) {
      const response = await fetch(url);
      if (!response.ok) throw Error("Could not load WASM");
      const bytes = await response.arrayBuffer();
      const init = performance.now();
      instance = kernel(
        (await WebAssembly.instantiate(bytes)).instance.exports
      );
      compileMs = performance.now() - init;
    }
    const result = indices
      ? { results: await instance.repair(state, indices, checkpoint) }
      : await instance.orbit(state, checkpoint);
    if (id === current)
      self.postMessage(
        { ...result, id, compileMs, workerMs: performance.now() - start },
        result.data ? [result.data.buffer] : []
      );
  } catch (e) {
    if (id === current) self.postMessage({ id, error: e.message });
  }
}
self.onmessage = ({ data }) => {
  current = data.id;
  queue = queue.then(() => work(data));
};
