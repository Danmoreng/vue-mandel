#version 300 es
precision highp float;
precision highp int;
uniform highp usampler2D u_field;
uniform vec2 u_size, u_raster;
uniform int u_limit, u_colorMap;
out vec4 outColor;

// PALETTES

void main() {
    ivec2 pos=ivec2(gl_FragCoord.xy*u_raster/u_size);
    uint stepIndex=texelFetch(u_field,min(pos,ivec2(u_raster)-1),0).r;
    uint i=min(max(stepIndex,2u)-2u,uint(u_limit-1));
    float value=1.0-float(i)/float(u_limit);
    outColor=vec4(color_map(value,u_colorMap),1.0);
}
