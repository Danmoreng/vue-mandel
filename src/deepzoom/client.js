export function referenceWorker() {
  let worker,
    id = 0,
    pending;
  function cancel() {
    if (pending) {
      pending.resolve(null);
      pending = null;
      worker.postMessage({ id: ++id });
    }
  }
  function request(state, indices) {
    cancel();
    if (!worker) {
      worker = new Worker(new URL("./worker.js", import.meta.url), {
        type: "module",
      });
      worker.onmessage = ({ data }) => {
        if (!pending || data.id !== id) return;
        if (data.error) pending.reject(Error(data.error));
        else pending.resolve(data);
        pending = null;
      };
      worker.onerror = (e) => {
        pending?.reject(Error(e.message || "Reference worker failed"));
        pending = null;
        worker.terminate();
        worker = null;
      };
    }
    return new Promise((resolve, reject) => {
      pending = { resolve, reject };
      worker.postMessage({ id: ++id, state, indices });
    });
  }
  return {
    request,
    cancel,
    dispose() {
      cancel();
      worker?.terminate();
    },
  };
}
