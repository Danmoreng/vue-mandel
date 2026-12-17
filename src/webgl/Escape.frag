#version 300 es
precision highp float;
precision highp int;

uniform highp sampler2D u_orbit;
uniform highp usampler2D u_previous;
uniform vec2 u_size, u_raster, u_center, u_offset, u_tip;
uniform vec3 u_series;
uniform float u_zoom, u_power;
uniform int u_length, u_start, u_end, u_limit, u_row;
uniform bool u_final;
layout(location=0) out uvec4 outputState;

const uint BOUNDED = 0xfffffffeu;
const uint REPAIR = 0xffffffffu;
const uint INDEX_MASK = (1u << 19u) - 1u;

vec2 reference(int i) {
    return texelFetch(u_orbit, ivec2(i & 1023, i >> 10), 0).xy;
}

vec2 mul(vec2 a, vec2 b) {
    return vec2(a.x*b.x-a.y*b.y, a.x*b.y+a.y*b.x);
}

float scaleFactor(float e) {
    return e < -126.0 ? 0.0 : exp2(e);
}

float magnitude(vec2 v) { return max(abs(v.x), abs(v.y)); }

uint direct(vec2 pixel, inout vec2 z) {
    vec2 uv = pixel / u_raster;
    vec2 c = u_center + (uv*4.0 - vec2(2.0)) * (u_zoom/4.0);
    c.y *= u_size.y/u_size.x;
    vec2 a = c - vec2(0.25, 0.0);
    vec2 b = c + vec2(1.0, 0.0);
    float q = dot(a,a);
    if (q*(q+a.x) < 0.25*a.y*a.y-0.000002 || dot(b,b) < 0.062498) return BOUNDED;
    for (int i=u_start; i<u_end; ++i) {
        z = vec2(z.x*z.x-z.y*z.y, 2.0*z.x*z.y)+c;
        if (dot(z,z)>4.0) return uint(i+1);
    }
    return 0u;
}

uint perturb(vec2 pixel, inout vec2 d, inout int j, inout float e) {
    vec2 uv = (pixel-u_raster*0.5)/u_raster;
    vec2 dc = u_offset + uv * vec2(1.0, u_size.y/u_size.x) * u_zoom;
    vec2 tip = u_tip + dc;
    if (tip.x<0.0 || (tip.x==0.0 && tip.y!=0.0)) return 1u;
    bool realAxis = u_tip.y==0.0 && u_offset.y==0.0 && uv.y==0.0;
    if (realAxis && tip.x>=0.0 && u_center.x<=0.0 && (u_power<0.0 || u_zoom<0.01)) return BOUNDED;

    int first = u_start;
    if (first==0 && u_series.z>0.0) {
        j = int(u_series.z);
        first = j;
        d = mul(dc,u_series.xy);
    }
    vec2 orbit = reference(j);
    for (int i=first; i<u_end; ++i) {
        if (j+1>=u_length) return REPAIR;
        vec2 actual = d;
        vec2 c = dc;
        if (u_power<0.0) {
            actual *= scaleFactor(e);
            c *= scaleFactor(u_power-e);
        }
        d = mul(2.0*orbit+actual,d)+c;
        orbit = reference(++j);
        if (e<0.0 && magnitude(d)>65536.0) {
            float bump = min(-e,16.0);
            d *= exp2(-bump);
            e += bump;
        }
        actual = e<0.0 ? d*scaleFactor(e) : d;
        vec2 z = orbit+actual;
        float norm = dot(z,z);
        if (isnan(norm) || isinf(norm)) return REPAIR;
        if (norm>4.0) return uint(i+1);

        // Rebase without resetting the global escape count. Compare in
        // normalized units when squaring the physical difference can underflow.
        bool exhausted = j+1>=u_length;
        if (e < -48.0) {
            if (magnitude(orbit)<=2.0*magnitude(actual)) {
                if (e < -126.0 && magnitude(orbit)>0.0) return REPAIR;
                vec2 relative = orbit*exp2(min(-e,126.0))+d;
                if (magnitude(relative)<1e-5*magnitude(d)) return REPAIR;
                if (magnitude(relative)<magnitude(d) || exhausted) {
                    d=relative; j=0; orbit=vec2(0.0);
                }
            } else if (exhausted && i+1<u_limit) return REPAIR;
        } else {
            float distance2=dot(actual,actual);
            if (norm<1e-10*distance2) return REPAIR;
            if (norm<distance2 || exhausted) {
                d=z; e=0.0; j=0; orbit=vec2(0.0);
            }
        }
    }
    return 0u;
}

void main() {
    // Intermediate passes use a small strip at y=0. The final pass writes
    // directly into the corresponding rows of the full escape texture.
    vec2 row = vec2(0.0,float(u_row));
    vec2 pixel = u_final ? gl_FragCoord.xy : gl_FragCoord.xy+row;
    uint result = 0u;
    vec2 d = vec2(0.0);
    int j = 0;
    float e = u_power;
    if (u_start>0) {
        uvec4 state = texelFetch(u_previous,ivec2(pixel-row),0);
        result = state.x;
        d = uintBitsToFloat(state.yz);
        j = int(state.w & INDEX_MASK);
        e = -float(state.w >> 19u);
    }
    if (result==0u) {
        if (u_length>0) result = perturb(pixel,d,j,e);
        else result = direct(pixel,d);
    }
    if (u_final && result==0u) result=BOUNDED;
    outputState=uvec4(result,floatBitsToUint(d),uint(j) | (uint(-e)<<19u));
}
