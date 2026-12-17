@group(0) @binding(1) var field: texture_2d<u32>;

@fragment
fn display(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // The display pass reuses the direct shader's uniform layout for a UV transform.
  let uv = (pos.xy / uniforms.size - 0.5) * uniforms.zoom_size + 0.5 + uniforms.zoom_center;
  let dims = vec2i(textureDimensions(field));
  let step = textureLoad(field,clamp(vec2i(uv * vec2f(dims)),vec2i(0),dims-1),0).r;
  if(step==0u || step==0xffffffffu){return vec4f(0.055,0.055,0.055,1);}
  // Old shader retained the zero-based index of the last non-escaping step.
  let i = min(max(step,2u)-2u,u32(uniforms.max_iterations)-1u);
  return vec4f(colorMap(1.0-f32(i)/uniforms.max_iterations,i32(uniforms.color_map)),1);
}
