export const common = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D film, paper, heavy, sediment, field;
uniform float grain;
float fiber(vec2 p){
  vec3 a = fract(p.xyx*vec3(.1031,.1030,.0973));
  a+=dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
ivec2 bound(ivec2 i){return clamp(i,ivec2(0),textureSize(film,0)-1);}
const ivec2 dirs[8]=ivec2[8](ivec2(1,0),ivec2(0,1),ivec2(-1,0),ivec2(0,-1),
  ivec2(1,1),ivec2(-1,1),ivec2(-1,-1),ivec2(1,-1));
`;

export const pressure = common + `
out vec4 result;
float noise(vec2 p){
  vec2 i=floor(p),t=smoothstep(vec2(0),vec2(1),fract(p));
  return mix(mix(fiber(i),fiber(i+vec2(1,0)),t.x),
             mix(fiber(i+vec2(0,1)),fiber(i+1.),t.x),t.y);
}
void main(){
  vec2 p=gl_FragCoord.xy;
  ivec2 i=ivec2(p);
  float h=texelFetch(film,i,0).x;
  float moisture=texelFetch(paper,i,0).x;
  float laplace=-4.*h;
  for(int k=0;k<4;k++)laplace+=texelFetch(film,bound(i+dirs[k]),0).x;
  // Vary fibre direction across the sheet; a regular weave creates a grid in the wash.
  vec2 warp=vec2(noise(p*.046),noise(p*.055+19.))-.5;
  vec2 q=p+11.*warp;
  float ridges=noise(vec2(q.x+.29*q.y,q.y)*vec2(.09,.28));
  float pores=noise(vec2(q.x,q.y-.41*q.x)*vec2(.27,.12));
  float relief=grain*(.45*(ridges-.5)+.35*(pores-.5)+.2*(fiber(p)-.5));
  float permeability=clamp(.68-grain*(.95*warp.x+.58*warp.y)-.62*relief,.12,1.);
  // Linearized capillary pressure opposes sharp curvature of the free surface.
  result=vec4(h-.068*laplace+.037*relief,permeability,moisture,h);
}`;

export const simulate = common + `
// The two pigment populations each have loose and deposited RGB optical loads.
// Their spare components carry signed east and north water fluxes.
layout(location=0) out vec4 f;
layout(location=1) out vec4 s;
layout(location=2) out vec4 g;
layout(location=3) out vec4 bed;
uniform int op;
uniform vec4 line;
uniform vec3 ink;
uniform float radius,load,amount,coarse,travel;
float profile(float r){
  return op==2?1.-smoothstep(.0,1.,r):1.-smoothstep(.59,1.02,r);
}
// A tuft picks up a fraction of loose paint and releases it downstream on this pass.
float pickup(vec2 p,vec2 d){
  float t=clamp(dot(p-line.xy,d)/dot(d,d),0.,1.);
  return .32*(1.-smoothstep(.1,.84,length(p-line.xy-d*t)/radius))*min(1.,length(d)/radius);
}
void dragPaint(vec2 p,vec2 d){
  ivec2 i=ivec2(p),offset=ivec2(round(normalize(d)*min(length(d),.36*radius)));
  ivec2 j=i-offset;
  float outShare=all(equal(bound(i+offset),i+offset))?pickup(p,d):0.;
  f*=1.-outShare;g.yzw*=1.-outShare;
  if(all(equal(j,bound(j)))){
    float inShare=pickup(vec2(j)+.5,d);
    f+=texelFetch(film,j,0)*inShare;
    g.yzw+=texelFetch(heavy,j,0).yzw*inShare;
  }
}
void brush(vec2 p){
  vec2 d=line.zw-line.xy;
  float t=clamp(dot(p-line.xy,d)/max(dot(d,d),.001),0.,1.);
  vec2 delta=p-line.xy-d*t;
  float r=length(delta)/radius;
  if(r>1.9)return;
  if(op==1&&length(d)>.5)dragPaint(p,d);
  if(r>1.05)return;
  float contact=profile(r);
  if(dot(d,d)>0.)contact=max(0.,contact-profile(length(p-line.xy)/radius));
  if(op==3){
    f*=1.-contact;s*=1.-contact;g*=1.-contact;bed*=1.-contact;
    return;
  }
  float distanceDrawn=travel+length(d)*t;
  float charge=load*exp(-distanceDrawn/(400.+radius*24.));
  float wet=contact*charge;
  f.x+=wet*(op==2?3.6:1.65);
  if(op==2)return;
  vec2 axis=dot(d,d)>0.?normalize(d):vec2(1,0);
  float strands=fiber(vec2(floor(dot(p,vec2(-axis.y,axis.x))*.8),1.));
  float tooth=clamp(.5+grain*(fiber(p)-.5),0.,1.);
  float coverage=smoothstep(.18,.65,.55*strands+.45*tooth+charge*.65);
  vec3 paint=ink*amount*contact*coverage*exp(-distanceDrawn/(280.+radius*18.));
  if(f.x>0.){f.yzw+=paint*(1.-coarse);g.yzw+=paint*coarse;}
  else{s.yzw+=paint*(1.-coarse);bed.yzw+=paint*coarse;}
}
// This face is evaluated from both sides. Sign reversal must be the only difference.
float flux(vec4 a,vec4 b,float old){
  float perm=min(a.y,b.y);
  float damp=min(a.z,b.z);
  float wet=smoothstep(.0,.32-.19*perm,min(a.w,b.w)+(.05+.24*perm)*damp);
  float mobility=mix(.32,1.,wet)*(.24+.76*perm);
  float drive=(a.x-b.x)*.13*mobility;
  float q=old*mix(.48,.79+.19*smoothstep(.19,.83,perm),wet)+drive;
  // Pin shallow films on unsaturated fibres until pressure overcomes the entry barrier.
  float barrier=(1.-wet)*(.001+.019*(1.-perm))*(1.-.8*damp);
  q=sign(q)*max(0.,abs(q)-barrier);
  return clamp(q,-.157*b.w,.157*a.w);
}
void main(){
  ivec2 i=ivec2(gl_FragCoord.xy);
  vec4 a=texelFetch(film,i,0),b=texelFetch(paper,i,0);
  vec4 c=texelFetch(heavy,i,0),e=texelFetch(sediment,i,0);
  f=a;s=b;g=c;bed=e;
  if(op==5){
    f=g=bed=vec4(0);s=vec4(0,-log(max(vec3(.015),a.rgb)));return;
  }
  if(op==4){
    s=vec4(0,a.yzw+b.yzw);bed=vec4(0,c.yzw+e.yzw);f=g=vec4(0);return;
  }
  if(op>0){brush(gl_FragCoord.xy);return;}
  vec4 here=texelFetch(field,i,0);
  float edge=0.,inflow=0.;
  g.x=bed.x=0.;
  for(int k=0;k<8;k++){
    ivec2 j=i+dirs[k];
    if(any(notEqual(j,bound(j))))continue;
    float weight=k<4?1.:.4;
    vec4 there=texelFetch(field,j,0);
    float permeability=min(here.y,there.y);
    s.x+=.075*weight*permeability*(there.z-b.x);
    if(a.x+there.w==0.)continue;
    vec4 n=texelFetch(film,j,0),m=texelFetch(heavy,j,0);
    float north=texelFetch(sediment,j,0).x;
    float old=k==0?c.x:k==1?e.x:k==2?-m.x:-north;
    // Both endpoints reconstruct the same diagonal flow with opposite signs.
    if(k>=4)old=.5*dot(vec2(c.x+m.x,e.x+north),vec2(dirs[k]));
    float q=weight*flux(here,there,old);
    if(k==0)g.x=q;
    if(k==1)bed.x=q;
    f.x-=q;
    inflow+=max(0.,-q);
    edge+=weight*float(there.w<.01);
    // Combined worst-case outflow: 4*(1+.4)*(.157+.02) < 1.
    float exchange=.02*weight*min(a.x,n.x);
    float outWater=max(0.,q),inWater=max(0.,-q);
    vec3 fineIn=n.yzw/max(n.x,1e-12),fineOut=a.yzw/max(a.x,1e-12);
    f.yzw+=fineIn*(inWater+exchange)-fineOut*(outWater+exchange);
    vec3 grainIn=m.yzw/max(n.x,1e-12),grainOut=c.yzw/max(a.x,1e-12);
    g.yzw+=.78*(grainIn*(inWater+.18*exchange)-grainOut*(outWater+.18*exchange));
  }
  float soak=min(f.x,(.005+.006*here.y)*max(0.,1.-s.x));
  s.x=max(0.,s.x+soak-.002);
  f.x=max(0.,f.x-soak-.005-.002*edge);
  if(f.x==0.){
    s.yzw+=f.yzw;bed.yzw+=g.yzw;f.yzw=g.yzw=vec3(0);return;
  }
  // A wet film and renewed through-flow release deposits. Fine stains bind more tightly.
  float wet=smoothstep(.01,.55,f.x);
  float release=wet*min(.34,.042*min(2.,f.x)+inflow*.48)*mix(.64,1.,smoothstep(.0,.38,s.x));
  float capture=(.0014+.33*soak)/(f.x+.065);
  vec3 fine=f.yzw*min(.65,capture)-b.yzw*release;
  vec3 large=g.yzw*min(.8,capture*(1.+7.*here.y*here.y))-e.yzw*min(.75,1.4*release);
  f.yzw-=fine;s.yzw+=fine;g.yzw-=large;bed.yzw+=large;
}`;
