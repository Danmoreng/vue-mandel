struct Params {
  size:vec2f, center:vec2f,
  zoom:f32, limit:f32, start:f32, end:f32,
  origin:vec2f, extent:vec2f,
  shift:vec2f, extend:f32, interior:f32,
  offset:vec2f, orbitLength:f32, power:f32,
  series:vec4f, tip:vec2f, border:f32, retain:f32,
}
struct State { z:vec2f, index:u32, result:u32 }
@group(0) @binding(0) var<uniform> p: Params;
@group(0) @binding(1) var prev: texture_2d<u32>;
@group(0) @binding(2) var dest: texture_storage_2d<r32uint,write>;
@group(0) @binding(3) var<storage,read_write> states:array<State>;
@group(0) @binding(6) var<storage,read_write> exponents:array<f32>;
const BOUNDED=0xfffffffeu;
const REPAIR=0xffffffffu;

fn inside(c:vec2f)->bool {
  let a=c-vec2f(0.25,0);
  let q=dot(a,a);
  let b=c+vec2f(1,0);
  return q*(q+a.x)<0.25*a.y*a.y-0.000002 || dot(b,b)<0.062498;
}

fn direct(uv:vec2f, initial:State)->State{
  var c=p.center+(uv*4.0-vec2f(2.0))*(p.zoom/4.0);
  c.y=c.y*p.size.y/p.size.x;
  if(p.interior>0 && inside(c)){return State(vec2f(0),0u,BOUNDED);}
  var z=initial.z;
  for(var i=u32(p.start);i<u32(p.end);i++){
    z=vec2f(z.x*z.x-z.y*z.y,2.0*z.x*z.y)+c;
    if(dot(z,z)>4.0){return State(z,0u,i+1u);}
  }
  return State(z,0u,0u);
}

@compute @workgroup_size(8,8)
fn compute(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=vec2u(p.extent))){return;}
  let pixel=vec2u(p.origin)+id.xy;
  let slot=id.y*u32(p.extent.x)+id.x;
  var state=State(vec2f(0),0u,0u);
  if(p.start>0){state=states[slot];}
  else if(p.extend>0){
    let old=textureLoad(prev,pixel,0).r;
    if(old>0u && old<BOUNDED){state.result=old;}
  }
  if(state.result==0u){
    let coord=(vec2f(pixel)+0.5+p.shift)/select(vec2f(textureDimensions(dest)),p.size,p.border>0);
    let uv=vec2f(coord.x,1.0-coord.y);
    if(p.orbitLength>0){
      let extent=vec2f(textureDimensions(dest));
      let local=(vec2f(pixel)+0.5+p.shift-extent*0.5)/extent;
      state=perturb(local*vec2f(1,-1),state,slot);
    }else{state=direct(uv,state);}
  }
  if(p.end<p.limit || p.retain>0){states[slot]=state;}
  if(p.end>=p.limit){
    if(state.result==REPAIR){
      let n=atomicAdd(&faults.count,1u);
      if(n<arrayLength(&faults.indices)){faults.indices[n]=pixel.y*u32(p.size.x)+pixel.x;}
    }
    textureStore(dest,pixel,vec4u(select(state.result,BOUNDED,state.result==0u)));
  }
}
