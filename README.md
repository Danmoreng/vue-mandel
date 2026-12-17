# vue-mandel

Explore the Mandelbrot set in Vue 3 with WebGL2 and optional WebGPU deep zoom.

[Open the viewer](https://danmoreng.github.io/vue-mandel/) · [Try the 10⁹× WebGPU demo](https://danmoreng.github.io/vue-mandel/?demo)

Inspired by:
* https://gpfault.net/posts/mandelbrot-webgl.txt.html

Double Precision code from:
* https://gist.github.com/LMLB/4242936fe79fb9de803c20d1196db8f3

Color Maps from:
* https://observablehq.com/@flimsyhat/webgl-color-maps

## Exploring deep zoom

Run `npm ci` and `npm run dev`. Open the local URL and choose **Explore at 10⁹×**. Append `?demo` to open that view directly. The example uses WebGPU and 1,300 iterations. Reset returns to the original centered view. To enter an exact location, use decimal strings or scientific notation. The stored Y coordinate is the imaginary coordinate times the backing width divided by the backing height.

WebGL2 remains the default. WebGPU requires a compatible browser on localhost or HTTPS. Its Auto mode selects FP32, perturbation with a 53-bit reference or a multiprecision reference. Open the timing disclosure for cache and worker statistics. FP32 and Perturbation overrides are for comparison. Deep views can still have local errors and expensive frames. The controls accept zoom factors up to 1e1000 and 262,144 iterations on WebGPU. These are resource limits, not accuracy guarantees. WebGL2 still stops at 10,000 steps.

The compiled worker kernel is included. For Rust edits, install the stable Rust toolchain with the wasm32-unknown-unknown target and run `npm run wasm` before testing. Run `npm run build` then `npm run preview` to test the release under /vue-mandel/. See the [implementation plan](plans/deep-zoom-plan.md) and [validation report](bench/README.md).
