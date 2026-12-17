#version 300 es
precision highp float;
precision highp int;
uniform highp usampler2D u_field;
uniform ivec2 u_size;
layout(location=0) out uint mask;

// Summarize 32 samples per word. Only read the mask if the occlusion
// query reports at least one unstable pixel.
void main() {
    ivec2 base=ivec2(gl_FragCoord.xy)*ivec2(8,4);
    uint bits=0u;
    for(int i=0;i<32;++i) {
        ivec2 p=base+ivec2(i&7,i>>3);
        if(all(lessThan(p,u_size)) && texelFetch(u_field,p,0).r==0xffffffffu)
            bits |= 1u<<uint(i);
    }
    if(bits==0u) discard;
    mask=bits;
}
