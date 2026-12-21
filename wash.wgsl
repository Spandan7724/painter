// Match the WebGL reference's four RGBA planes. The last two x components
// hold signed east/north flux, not pigment mass.
struct Cell {
  film: vec4f,
  paper: vec4f,
  heavy: vec4f,
  bed: vec4f,
}
struct Settings {
  size: vec2u,
  op: u32,
  grain: f32,
  line: vec4f,
  ink: vec3f,
  radius: f32,
  water: f32,
  amount: f32,
  tilt: vec2f,
  coarse: vec3f,
  travel: f32,
}
@group(0) @binding(0) var<uniform> u: Settings;
@group(0) @binding(1) var<storage,read> src: array<Cell>;
@group(0) @binding(2) var<storage,read_write> dst: array<Cell>;
@group(0) @binding(3) var<storage,read_write> field: array<vec4f>;
@group(0) @binding(4) var<storage,read_write> wetFlag: atomic<u32>;

const dirs=array(vec2i(1,0),vec2i(0,1),vec2i(-1,0),vec2i(0,-1),
                 vec2i(1,1),vec2i(-1,1),vec2i(-1,-1),vec2i(1,-1));
fn bound(i:vec2i)->vec2i {return clamp(i,vec2i(0),vec2i(u.size)-1);}
fn index(i:vec2i)->u32 {return u32(i.y)*u.size.x+u32(i.x);}
fn fiber(p:vec2f)->f32 {
  var a=fract(p.xyx*vec3f(.1031,.1030,.0973));
  a+=vec3f(dot(a,a.yzx+33.33));
  return fract((a.x+a.y)*a.z);
}
fn noise(p:vec2f)->f32 {
  let i=floor(p);
  let t=smoothstep(vec2f(0),vec2f(1),fract(p));
  return mix(mix(fiber(i),fiber(i+vec2f(1,0)),t.x),
             mix(fiber(i+vec2f(0,1)),fiber(i+1.),t.x),t.y);
}

@compute @workgroup_size(8,8)
fn pressure(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=u.size)){return;}
  let i=vec2i(id.xy);
  let idx=index(i);
  let p=vec2f(i)+.5;
  let h=src[idx].film.x;
  var laplace=0.;
  for(var k=0;k<8;k++){
    laplace+=select(1.,4.,k<4)*(src[index(bound(i+dirs[k]))].film.x-h)/6.;
  }
  let warp=vec2f(noise(p*.046),noise(p*.055+19.))-.5;
  let q=p+11.*warp;
  let ridges=noise(vec2f(q.x+.29*q.y,q.y)*vec2f(.09,.28));
  let pores=noise(vec2f(q.x,q.y-.41*q.x)*vec2f(.27,.12));
  let relief=u.grain*(.45*(ridges-.5)+.35*(pores-.5)+.2*(fiber(p)-.5));
  let permeability=clamp(.68-u.grain*(.95*warp.x+.58*warp.y)-.62*relief,.12,1.);
  field[idx]=vec4f(h-.068*laplace+.037*relief,permeability,src[idx].paper.x,h);
}

fn profile(r:f32)->f32 {
  return select(1.-smoothstep(.59,1.02,r),1.-smoothstep(0.,1.,r),u.op==2);
}
fn pickup(p:vec2f,d:vec2f)->f32 {
  let t=clamp(dot(p-u.line.xy,d)/dot(d,d),0.,1.);
  return .32*(1.-smoothstep(.1,.84,length(p-u.line.xy-d*t)/u.radius))*min(1.,length(d)/u.radius);
}
fn brush(i:vec2i,cell:Cell)->Cell {
  var out=cell;
  let p=vec2f(i)+.5;
  let d=u.line.zw-u.line.xy;
  let t=clamp(dot(p-u.line.xy,d)/max(dot(d,d),.001),0.,1.);
  let r=length(p-u.line.xy-d*t)/u.radius;
  if(r>1.9){return out;}
  if(u.op==1 && length(d)>.5){
    let offset=vec2i(round(normalize(d)*min(length(d),.36*u.radius)));
    let j=i-offset;
    let outgoing=select(0.,pickup(p,d),all(bound(i+offset)==i+offset));
    out.film*=1.-outgoing;
    out.heavy=vec4f(cell.heavy.x,cell.heavy.yzw*(1.-outgoing));
    if(all(j==bound(j))){
      let share=pickup(vec2f(j)+.5,d);
      out.film+=src[index(j)].film*share;
      out.heavy+=vec4f(0,src[index(j)].heavy.yzw*share);
    }
  }
  if(r>1.05){return out;}
  var contact=profile(r);
  if(dot(d,d)>0.){contact=max(0.,contact-profile(length(p-u.line.xy)/u.radius));}
  if(u.op==3){
    let keep=1.-contact;
    return Cell(cell.film*keep,cell.paper*keep,cell.heavy*keep,cell.bed*keep);
  }
  let travel=u.travel+length(d)*t;
  let charge=u.water*exp(-travel/(400.+u.radius*24.));
  if(u.op==2){out.film.x+=contact*charge*3.6;return out;}
  var axis=vec2f(1,0);
  if(dot(d,d)>0.){axis=normalize(d);}
  let across=dot(p-u.line.xy-d*t,vec2f(-axis.y,axis.x));
  let lane=across/max(1.4,u.radius*.085);
  let flex=.28*sin(travel*.037+lane*.37)*(1.-charge);
  let tuft=fiber(vec2f(floor(lane+flex),7.));
  let strand=fiber(vec2f(floor(across*1.3+flex),13.));
  let tooth=clamp(.5+u.grain*(fiber(p)-.5),0.,1.);
  let coverage=smoothstep(.38,.67,.45*tuft+.25*strand+.30*tooth+.82*charge);
  out.film.x+=contact*charge*1.65*coverage;
  let paint=u.ink*u.amount*contact*coverage*exp(-travel/(280.+u.radius*18.));
  let fine=vec4f(0,paint*(1.-u.coarse));
  let large=vec4f(0,paint*u.coarse);
  if(out.film.x>0.){
    out.film+=fine;out.heavy+=large;
  }else{
    out.paper+=fine;out.bed+=large;
  }
  return out;
}

fn flux(a:vec4f,b:vec4f,old:f32,direction:vec2f)->f32 {
  let perm=min(a.y,b.y);
  let damp=min(a.z,b.z);
  let wet=smoothstep(0.,.32-.19*perm,min(a.w,b.w)+(.05+.24*perm)*damp);
  let front=(1.-smoothstep(.12,.85,min(a.w,b.w)))*smoothstep(.02,.25,damp);
  let channel=smoothstep(.27,.86,perm);
  let mobility=mix(.32,1.,wet)*(.24+.76*perm)*mix(1.,.38+1.32*channel,front);
  let depth=.5*(a.w+b.w);
  let gravity=dot(u.tilt,direction)*depth*smoothstep(.01,.35,depth);
  let drive=(a.x-b.x+gravity)*.13*mobility;
  let drag=mix(.48,.79+.19*smoothstep(.19,.83,perm),wet);
  let q=old*drag*(1.-.48*front*(1.-channel))+drive;
  let barrier=(1.-wet)*(.001+.019*(1.-perm))*(1.-.8*damp)+.007*front*(1.-channel);
  return clamp(sign(q)*max(0.,abs(q)-barrier*length(direction)),-.157*b.w,.157*a.w);
}
fn dry(a:Cell)->Cell {
  return Cell(vec4f(0),vec4f(0,a.paper.yzw+a.film.yzw),vec4f(0),vec4f(0,a.bed.yzw+a.heavy.yzw));
}
fn flow(i:vec2i,a:Cell)->Cell {
  let here=field[index(i)];
  var out=a;
  out.heavy.x=0.;out.bed.x=0.;
  var edge=0.;var inflow=0.;
  for(var k=0;k<8;k++){
    let j=i+dirs[k];
    if(any(j!=bound(j))){continue;}
    let weight=select(.25,1.,k<4);
    let there=field[index(j)];
    out.paper.x+=.075*weight*min(here.y,there.y)*(there.z-a.paper.x);
    if(a.film.x+there.w==0.){continue;}
    let b=src[index(j)];
    var old=0.;
    switch k {
      case 0:{old=a.heavy.x;}
      case 1:{old=a.bed.x;}
      case 2:{old=-b.heavy.x;}
      case 3:{old=-b.bed.x;}
      default:{old=.5*dot(vec2f(a.heavy.x+b.heavy.x,a.bed.x+b.bed.x),vec2f(dirs[k]));}
    }
    let q=weight*flux(here,there,old,vec2f(dirs[k]));
    if(k==0){out.heavy.x=q;}
    if(k==1){out.bed.x=q;}
    out.film.x-=q;
    inflow+=max(0.,-q);
    if(there.w<.01){edge+=weight;}
    // With four diagonal neighbours, 4*(1+.25)*(.157+.02) must stay below one.
    let exchange=.02*weight*min(a.film.x,b.film.x);
    let incoming=max(0.,-q);
    let outgoing=max(0.,q);
    let ha=max(a.film.x,1e-12);
    let hb=max(b.film.x,1e-12);
    out.film+=vec4f(0,b.film.yzw/hb*(incoming+exchange)-a.film.yzw/ha*(outgoing+exchange));
    let entrained=mix(.38,.83,smoothstep(.04,1.2,min(a.film.x,b.film.x)));
    out.heavy+=vec4f(0,entrained*(b.heavy.yzw/hb*(incoming+.18*exchange)-a.heavy.yzw/ha*(outgoing+.18*exchange)));
  }
  let soak=min(out.film.x,(.005+.006*here.y)*max(0.,1.-out.paper.x));
  out.paper.x=max(0.,out.paper.x+soak-.002);
  out.film.x=max(0.,out.film.x-soak-.005-.002*edge);
  if(out.film.x==0.){
    out.paper+=vec4f(0,out.film.yzw);out.bed+=vec4f(0,out.heavy.yzw);
    out.film=vec4f(0);out.heavy=vec4f(out.heavy.x,0,0,0);return out;
  }
  let wet=smoothstep(.01,.55,out.film.x);
  let release=wet*min(.34,.042*min(2.,out.film.x)+inflow*.48)*mix(.64,1.,smoothstep(0.,.38,out.paper.x));
  let capture=(.0014+.33*soak)/(out.film.x+.065);
  let fine=vec4f(0,out.film.yzw*min(.65,capture)-a.paper.yzw*release);
  let large=vec4f(0,out.heavy.yzw*min(.8,capture*(1.+7.*here.y*here.y))-a.bed.yzw*min(.75,1.4*release));
  out.film-=fine;out.paper+=fine;out.heavy-=large;out.bed+=large;
  return out;
}
@compute @workgroup_size(8,8)
fn simulate(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=u.size)){return;}
  let i=vec2i(id.xy);
  let idx=index(i);
  let cell=src[idx];
  switch u.op {
    case 0u:{dst[idx]=flow(i,cell);}
    case 4u:{dst[idx]=dry(cell);}
    default:{dst[idx]=brush(i,cell);}
  }
}
@compute @workgroup_size(8,8)
fn wetTest(@builtin(global_invocation_id) id:vec3u){
  if(any(id.xy>=u.size)){return;}
  let cell=src[index(vec2i(id.xy))];
  if(cell.film.x+cell.paper.x>0.){atomicStore(&wetFlag,1u);}
}

@vertex fn vertex(@builtin(vertex_index) id:u32)->@builtin(position) vec4f {
  return vec4f(select(-1.,3.,id==1),select(-1.,3.,id==2),0,1);
}
@fragment fn display(@builtin(position) pos:vec4f)->@location(0) vec4f {
  // Keep the simulation in bottom-left coordinates to match brush inputs and WebGL.
  let p=vec2f(pos.x,f32(u.size.y)-pos.y);
  let a=src[index(vec2i(p))];
  let tooth=u.grain*(fiber(p)*.06+fiber(floor(p/3.))*.024-.042);
  let base=vec3f(.994,.988,.967)+tooth;
  var density=a.film.yzw+a.heavy.yzw;
  if(u.op!=3){density+=a.paper.yzw+a.bed.yzw;}
  var rgb=base*exp(-density*max(.35,1.-3.*tooth));
  let wet=1.-exp(-1.5*a.film.x);
  let slope=dpdx(wet)+dpdy(wet);
  if(u.op==0){
    rgb*=1.-.09*smoothstep(.02,.16,-slope);
    rgb=mix(rgb,vec3f(1),.28*smoothstep(.02,.16,slope));
  }
  if(u.op==1||u.op==2){
    let depth=select(a.paper.x,a.film.x,u.op==1);
    rgb=mix(base,vec3f(.06,.41,.64),1.-exp(-3.*depth));
  }
  if(u.op==4){
    let velocity=vec2f(a.heavy.x,a.bed.x);
    rgb=mix(base,vec3f(.5+.5*tanh(15.*velocity),.46),smoothstep(0.,.008,length(velocity)));
  }
  return vec4f(rgb,1);
}
