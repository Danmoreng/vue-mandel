@group(0) @binding(4) var<storage,read> orbit:array<vec2f>;
struct Faults { count:atomic<u32>, indices:array<u32> }
@group(0) @binding(5) var<storage,read_write> faults:Faults;
override scaled:bool=false;

fn mul(a:vec2f,b:vec2f)->vec2f{
  return vec2f(a.x*b.x-a.y*b.y, a.x*b.y+a.y*b.x);
}

// Discard contributions below the representable range without changing
// the stored difference or its exponent.
fn scaleFactor(e:f32)->f32{
  return select(0.0,exp2(max(e,-126.0)),e>=-126.0);
}
fn magnitude(v:vec2f)->f32{return max(abs(v.x),abs(v.y));}

fn perturb(uv:vec2f, initial:State, slot:u32)->State{
  let dc=p.offset+uv*vec2f(1,p.size.y/p.size.x)*p.zoom;
  // At the left tip adding even a scaled displacement to -2 can round
  // back to -2. Compare in local units before the first bailout instead.
  let tip=p.tip+dc;
  if(tip.x<0 || (tip.x==0 && tip.y!=0)){return State(vec2f(0),0u,1u);}
  let realAxis=p.tip.y==0 && p.offset.y==0 && uv.y==0;
  if(realAxis && tip.x>=0 && p.center.x<=0 && (p.power<0 || p.zoom<0.01)){
    return State(vec2f(0),0u,BOUNDED);
  }
  var d=initial.z;
  var j=initial.index;
  var first=u32(p.start);
  var e=p.power;
  if(scaled && first>0u){e=exponents[slot];}
  if(first==0u && p.series.z>0){
    j=u32(p.series.z);
    first=j;
    d=mul(dc,p.series.xy);
  }
  for(var i=first;i<u32(p.end);i++){
    if(j+1u>=u32(p.orbitLength)){return State(d,j,REPAIR);}
    var actual=d;
    var c=dc;
    if(scaled){
      actual=d*scaleFactor(e);
      c=dc*scaleFactor(p.power-e);
    }
    d=mul(2.0*orbit[j]+actual,d)+c;
    j++;
    actual=d;
    if(scaled){
      // d * 2^e is the physical difference. Renormalize before products overflow.
      if(max(abs(d.x),abs(d.y))>65536.0 && e<0){
        let bump=min(-e,16.0);
        d*=exp2(-bump);
        e+=bump;
      }
      actual=d*scaleFactor(e);
    }
    let z=orbit[j]+actual;
    let norm=dot(z,z);
    if(!(norm>=0.0)){return State(d,j,REPAIR);}
    if(norm>4.0){return State(d,j,i+1u);}
    let exhausted=j+1u>=u32(p.orbitLength);
    if(scaled && e < -48){
      // Only a comparably small reference can cancel the difference.
      // Compare in units of d, without squaring subnormal components.
      if(magnitude(orbit[j])<=2.0*magnitude(actual)){
        if(e < -126 && magnitude(orbit[j])>0){return State(d,j,REPAIR);}
        let relative=orbit[j]*exp2(min(-e,126.0))+d;
        let size=magnitude(d);
        if(magnitude(relative)<1e-5*size){return State(d,j,REPAIR);}
        if(magnitude(relative)<size || exhausted){d=relative;j=0u;}
      }else if(exhausted && i+1u<u32(p.limit)){
        return State(d,j,REPAIR);
      }
    }else{
      let distance=dot(actual,actual);
      if(norm<1e-10*distance){return State(d,j,REPAIR);}
      if(norm<distance || exhausted){d=z;e=0.0;j=0u;}
    }
  }
  if(scaled && p.end<p.limit){exponents[slot]=e;}
  return State(d,j,0u);
}
