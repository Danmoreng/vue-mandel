<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  createRenderer,
  detectRendererCapabilities,
  getPreferredRendererBackend,
} from "@/renderers";
import { useCanvasInteractions } from "@/composables/useCanvasInteractions";
import { useStore } from "@/store/store";

import { deepExample } from "@/deepzoom/navigation";
import { scheduler, snapshot } from "@/renderers/frame";
const store = useStore();
const myCanvas = ref(null);
const canvasKey = ref(0);
let renderer = null;
let activation = 0;
const frames = scheduler(renderFrame);
let settling = null;
function onMotion() {
  // Queue before the reactive flush so the next input cannot overtake the draw.
  frames.request();
  clearTimeout(settling);
  settling = setTimeout(() => {
    settling = null;
    frames.request();
  }, 140);
}
watch(() => snapshot(store), frames.request);
let isMounted = false;
let suppressBackendWatcher = false;
let canvasHasContext = false;
const {
  handleWheel,
  handleMouseDown,
  handleMouseMove,
  handleMouseUp,
  handleTouchStart,
  handleTouchMove,
  handleTouchEnd,
  resetInteractionState,
} = useCanvasInteractions(store, onMotion);

onMounted(() => {
  isMounted = true;

  if (getViewportSize().width < 500) {
    store.showControls = false;
  }

  window.addEventListener("resize", resize);

  void initializeRendererCapabilities();
});

onBeforeUnmount(() => {
  isMounted = false;

  activation++;
  frames.cancel();
  clearTimeout(settling);
  window.removeEventListener("resize", resize);
  resetInteractionState();
  disposeRenderer();
});

watch(
  () => store.rendererBackend,
  (backend, previousBackend) => {
    if (!isMounted || suppressBackendWatcher || backend === previousBackend) {
      return;
    }

    void activateRenderer(backend);
  },
  { flush: "sync" }
);

function getViewportSize() {
  return {
    width: window.visualViewport?.width ?? window.innerWidth,
    height: window.visualViewport?.height ?? window.innerHeight,
  };
}

async function initializeRendererCapabilities() {
  const capabilities = await detectRendererCapabilities();
  if (!isMounted) {
    return;
  }

  store.setCapabilities(capabilities);
  const preferredBackend = getPreferredRendererBackend(
    capabilities,
    store.rendererBackend
  );

  if (!preferredBackend) {
    store.usedGPU = "";
    store.setUnsupportedBrowser(true);
    store.setRendererError(
      "This browser does not support the WebGL2 baseline."
    );
    return;
  }

  await activateRenderer(preferredBackend);
  const query = new URLSearchParams(window.location.search);
  if (isMounted && renderer && query.has("demo")) {
    if (capabilities.webgpu && query.get("renderer") !== "webgl2")
      store.setRendererBackend("webgpu");
    deepExample(store);
    store.showControls = false;
  }
}

async function activateRenderer(requestedBackend) {
  const id = ++activation;
  const preferredBackend = getPreferredRendererBackend(
    store.capabilities,
    requestedBackend
  );

  if (!preferredBackend) {
    disposeRenderer();
    store.usedGPU = "";
    store.setUnsupportedBrowser(true);
    store.setRendererError(
      "This browser does not support the WebGL2 baseline."
    );
    return;
  }

  disposeRenderer();
  store.metrics = null;
  if (canvasHasContext) {
    await recreateCanvas();
  }

  if (id !== activation || !myCanvas.value) {
    return;
  }

  store.setRendererError("");
  store.setUnsupportedBrowser(false);

  let nextRenderer = null;
  try {
    nextRenderer = createRenderer(preferredBackend);
    canvasHasContext = true;
    const rendererInfo = await nextRenderer.init(
      myCanvas.value,
      (error, restored) => {
        if (restored && id === activation) {
          void activateRenderer(preferredBackend);
          return;
        }
        fail(id, error, preferredBackend);
      }
    );
    if (id !== activation) {
      nextRenderer.dispose();
      return;
    }

    renderer = nextRenderer;
    setRendererBackendSilently(preferredBackend);
    store.usedGPU = rendererInfo.gpuName;
    resize();
  } catch (error) {
    if (id !== activation) {
      nextRenderer?.dispose();
      return;
    }
    console.error(error);
    nextRenderer?.dispose();
    disposeRenderer();

    if (preferredBackend !== "webgl2" && store.capabilities.webgl2) {
      await activateRenderer("webgl2");
      if (activation === id + 1 && renderer)
        store.setRendererError("WebGPU initialization failed. Using WebGL2.");
      return;
    }

    store.usedGPU = "";
    store.setRendererError(
      error instanceof Error ? error.message : "Renderer initialization failed."
    );
  }
}

function disposeRenderer() {
  if (renderer) {
    renderer.dispose();
    renderer = null;
  }
}

async function recreateCanvas() {
  canvasKey.value += 1;
  await nextTick();
}

function setRendererBackendSilently(value) {
  suppressBackendWatcher = true;
  store.setRendererBackend(value);
  suppressBackendWatcher = false;
}

function resize() {
  if (!myCanvas.value || !renderer) {
    return;
  }

  const viewport = getViewportSize();
  if (
    viewport.width * devicePixelRatio < 1 ||
    viewport.height * devicePixelRatio < 1
  )
    return;

  // Fix Canvas CSS size to fit screen
  myCanvas.value.style.width = viewport.width + "px";
  myCanvas.value.style.height = viewport.height + "px";
  // Store client width and height for zoom & pan interactions
  store.clientWidth = viewport.width;
  store.clientHeight = viewport.height;
  // Scale Cavas Render Size to match devicePixelRatio
  store.renderWidth = Math.floor(viewport.width * devicePixelRatio);
  store.renderHeight = Math.floor(viewport.height * devicePixelRatio);
  renderer.resize(store);

  frames.request();
}

function fail(id, error, backend = store.rendererBackend) {
  if (id !== activation) return;
  const message = error.message || String(error);
  if (backend === "webgpu" && store.capabilities.webgl2) {
    void activateRenderer("webgl2").then(() => {
      if (activation === id + 1) store.setRendererError(message);
    });
  } else store.setRendererError(message);
}
async function renderFrame() {
  if (!renderer) return;
  const id = activation;
  try {
    const state = snapshot(store);
    if (state.renderWidth < 1 || state.renderHeight < 1) return;
    state.motion = settling !== null;
    const info = await renderer.render(state);
    if (info && activation === id) store.metrics = info;
  } catch (error) {
    fail(id, error);
  }
}
</script>

<template>
  <canvas
    :key="canvasKey"
    ref="myCanvas"
    :width="store.renderWidth"
    :height="store.renderHeight"
    @mousedown="handleMouseDown"
    @mousemove="handleMouseMove"
    @mouseup="handleMouseUp"
    @mouseleave="handleMouseUp"
    @touchend="handleTouchEnd"
    @touchcancel="handleTouchEnd"
    @touchmove.prevent="handleTouchMove"
    @touchstart="handleTouchStart"
    @wheel="handleWheel"
  ></canvas>
</template>

<style scoped>
canvas {
  margin: 0;
  padding: 0;
  top: 0;
  left: 0;
}
</style>
