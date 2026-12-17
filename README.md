# vue-mandel

Explore the Mandelbrot set in Vue 3 with deep zoom on both WebGL2 and WebGPU.

[Open the viewer](https://danmoreng.github.io/vue-mandel/) · [Try the 10⁹× demo](https://danmoreng.github.io/vue-mandel/?demo)

Inspired by:
* https://gpfault.net/posts/mandelbrot-webgl.txt.html

Double Precision code from:
* https://gist.github.com/LMLB/4242936fe79fb9de803c20d1196db8f3

Color Maps from:
* https://observablehq.com/@flimsyhat/webgl-color-maps

## Exploring deep zoom

Run `npm ci` and `npm run dev`. Open the local URL and choose **Explore at 10⁹×**. Append `?demo` to open that view directly. The button keeps the selected renderer and uses 1,300 iterations. The direct demo link prefers WebGPU when available. Use `?demo&renderer=webgl2` to test WebGL2 explicitly. Reset returns to the original centered view. To enter an exact location, use decimal strings or scientific notation. The stored Y coordinate is the imaginary coordinate times the backing width divided by the backing height.

WebGL2 remains the default. WebGPU requires a compatible browser on localhost or HTTPS. On both backends Auto selects FP32, perturbation with a 53-bit reference or a multiprecision reference. Open the timing disclosure for memory and worker statistics. FP32 and Perturbation overrides are for comparison. Deep views can still have local errors and expensive frames. The controls accept zoom factors up to 1e1000 and 262,144 iterations on either backend. Accuracy depends on location, scale and iteration count.

WebGL2 uploads the shared WASM worker’s orbit as an RG32F texture. It recalculates the entire view, including on palette changes, without caching pixels or tiles across frames. During interaction, it can reuse the reference orbit and temporarily reduce resolution. The final image uses the full backing size. If the high-precision path fails, a warning identifies the original FP32 fallback with its 10,000-step limit.

The compiled worker kernel is included. For Rust edits, install the stable Rust toolchain with the wasm32-unknown-unknown target and run `npm run wasm` before testing. Run `npm run build` then `npm run preview` to test the release under /vue-mandel/. See the [implementation plan](plans/deep-zoom-plan.md) and [validation report](bench/README.md).
