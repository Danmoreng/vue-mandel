// Allocate transient framebuffer storage, never a cache of prior views.
export function texture(gl, format, width, height, bytesPerPixel) {
  const handle = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, handle);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
  const error = gl.getError();
  if (error !== gl.NO_ERROR) {
    gl.deleteTexture(handle);
    throw Error("WebGL2 texture allocation failed (" + error + ")");
  }
  return { handle, width, height, bytes: width * height * bytesPerPixel };
}

export function target(gl, width, height, continuation = false) {
  const image = texture(
    gl,
    continuation ? gl.RGBA32UI : gl.R32UI,
    width,
    height,
    continuation ? 16 : 4
  );
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    image.handle,
    0
  );
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    gl.deleteFramebuffer(fb);
    gl.deleteTexture(image.handle);
    throw Error("WebGL2 integer framebuffer unavailable");
  }
  return { ...image, fb };
}

export function release(gl, t) {
  if (t?.fb) gl.deleteFramebuffer(t.fb);
  if (t?.handle) gl.deleteTexture(t.handle);
}

export function readWords(gl, t) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
  const single =
    gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_FORMAT) === gl.RED_INTEGER;
  const result = new Uint32Array(t.width * t.height * (single ? 1 : 4));
  gl.readPixels(
    0,
    0,
    t.width,
    t.height,
    single ? gl.RED_INTEGER : gl.RGBA_INTEGER,
    gl.UNSIGNED_INT,
    result
  );
  if (gl.getError() !== gl.NO_ERROR)
    throw Error("WebGL2 integer readback failed");
  if (single) return result;
  for (let i = 0; i < t.width * t.height; i++) result[i] = result[4 * i];
  return result.subarray(0, t.width * t.height);
}

export function decodeFaults(words, width, height) {
  const indices = [];
  let count = 0;
  const stride = Math.ceil(width / 8);
  for (let i = 0; i < words.length; i++) {
    let bits = words[i];
    while (bits) {
      const bit = 31 - Math.clz32(bits);
      bits &= ~(1 << bit);
      const x = (i % stride) * 8 + (bit & 7),
        y = Math.floor(i / stride) * 4 + (bit >> 3);
      if (x < width && y < height) {
        count++;
        if (indices.length < 1024) indices.push((height - 1 - y) * width + x);
      }
    }
  }
  return { indices, count };
}

// Yield to the browser between polls so input can supersede an expensive draw.
export async function waitForGPU(gl, current) {
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!fence) throw Error("WebGL2 synchronization unavailable");
  gl.flush();
  const deadline = performance.now() + 10000;
  try {
    while (current()) {
      const status = gl.clientWaitSync(fence, 0, 0);
      if (performance.now() > deadline)
        throw Error("WebGL2 GPU wait timed out");
      if (status === gl.WAIT_FAILED) throw Error("WebGL2 GPU wait failed");
      if (status !== gl.TIMEOUT_EXPIRED) return true;
      await new Promise((done) => setTimeout(done, 1));
    }
    return false;
  } finally {
    gl.deleteSync(fence);
  }
}
