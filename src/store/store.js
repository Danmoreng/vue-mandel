import { defineStore } from "pinia";

import {
  cameraState,
  decimal,
  iterations,
  setScale,
  step,
} from "../deepzoom/navigation";
import { MAX_STEPS } from "../deepzoom/math";
export const useStore = defineStore("store", {
  state: () => ({
    clientWidth: 200,
    clientHeight: 200,
    renderWidth: 200,
    renderHeight: 200,
    capabilitiesChecked: false,
    unsupportedBrowser: false,
    rendererBackend: "webgl2",
    capabilities: {
      webgl2: false,
      webgpu: false,
    },
    rendererError: "",
    usedGPU: "",
    showControls: true,
    colorMap: 0,
    invertColorMap: false,
    zoomCenter: [0, 0],
    zoomSize: 5.0,
    zoomSizeInverted: 1 / 5.0,
    maxIterations: 100,
    customIterations: 0,
    exact: null,
    precision: "auto",
    inputMessage: "",
    metrics: null,
  }),
  actions: {
    calcIterations() {
      this.maxIterations = iterations(this);
    },
    syncZoomSizeInverted() {
      this.zoomSizeInverted = Math.floor((1 / this.zoomSize) * 100) / 100;
    },
    resetView() {
      this.exact = null;
      this.inputMessage = "";
      this.zoomCenter[0] = 0;
      this.zoomCenter[1] = 0;
      this.zoomSize = 5.0;
      this.syncZoomSizeInverted();
      this.setCustomIterations(0);
    },
    setZoomCenter(index, value) {
      const n = decimal(value);
      if (!n || n.abs().gt("1e30")) {
        this.inputMessage = "Enter a finite decimal coordinate within ±1e30.";
        return;
      }
      this.inputMessage = "";
      this.exact = { ...cameraState(this), [index ? "y" : "x"]: n.toString() };
      this.zoomCenter[index] = n.toNumber();
    },
    setZoomSizeInverted(value) {
      const n = decimal(value);
      if (!n?.isPositive() || n.isZero()) {
        this.inputMessage = "Enter a positive zoom.";
        return;
      }
      setScale(this, n.pow(-1));
    },
    updateZoom(delta) {
      step(this, delta);
    },
    setCustomIterations(value) {
      let parsed = Number(value);
      if (value === "" || !Number.isFinite(parsed) || parsed < 0) {
        parsed = 0;
      }
      parsed = Math.floor(parsed);
      this.inputMessage =
        parsed > MAX_STEPS ? "Iteration limit is " + MAX_STEPS + "." : "";
      parsed = Math.min(parsed, MAX_STEPS);

      if (parsed === 0) {
        this.calcIterations();
      } else {
        this.maxIterations = parsed;
      }
      this.customIterations = parsed;
    },
    setCapabilities(value) {
      this.capabilities = value;
      this.capabilitiesChecked = true;
      this.unsupportedBrowser = !value.webgl2;
    },
    setRendererBackend(value) {
      this.rendererBackend = value;
    },
    setRendererError(value) {
      this.rendererError = value;
    },
    setUnsupportedBrowser(value) {
      this.unsupportedBrowser = value;
    },
  },
});
