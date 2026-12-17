#version 300 es
precision highp float;

uniform vec2 u_zoomCenter;
uniform float u_zoomSize;
uniform int u_maxIterations;
uniform int u_colorMap;
uniform float u_width;
uniform float u_height;

out vec4 outColor;

vec2 f(vec2 x, vec2 c) {
    return vec2(x.x * x.x - x.y * x.y, 2.0 * x.x * x.y) + c;
}

// PALETTES

void main() {
    vec2 uv = gl_FragCoord.xy / vec2(u_width, u_height);
    vec2 c = u_zoomCenter + (uv * 4.0 - vec2(2.0)) * (u_zoomSize / 4.0);
    c.y *= u_height / u_width;

    vec2 x = vec2(0.0);
    int iterations = 0;

    for (int i = 0; i < 10000; i++) {
        if (i >= u_maxIterations) break;
        x = f(x, c);
        if (dot(x, x) > 4.0) break;
        iterations = i;
    }
    float val = 1.0 - float(iterations)/float(u_maxIterations);
    outColor = vec4(color_map(val, u_colorMap), 1.0);
}
