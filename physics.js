import {common,pressure,simulate} from './wash.js';

const display=common+`
uniform int view;
out vec4 color;
void main(){
  vec2 p=gl_FragCoord.xy;
  ivec2 i=ivec2(p);
  vec4 a=texelFetch(film,i,0),b=texelFetch(paper,i,0);
  vec4 c=texelFetch(heavy,i,0),e=texelFetch(sediment,i,0);
  float tooth=grain*(fiber(p)*.06+fiber(floor(p/3.))*.024-.042);
  vec3 base=vec3(.994,.988,.967)+tooth;
  vec3 density=a.yzw+c.yzw;
  if(view!=3)density+=b.yzw+e.yzw;
  vec3 rgb=base*exp(-density*max(.35,1.-3.*tooth));
  if(view==0){
    float filmWet=1.-exp(-1.5*a.x);
    float slope=dFdx(filmWet)-dFdy(filmWet);
    rgb*=1.-.09*smoothstep(.02,.16,-slope);
    rgb=mix(rgb,vec3(1.),.28*smoothstep(.02,.16,slope));
  }
  if(view==1||view==2)rgb=mix(base,vec3(.06,.41,.64),1.-exp(-3.*(view==1?a.x:b.x)));
  if(view==4)rgb=mix(base,vec3(.5+.5*tanh(15.*vec2(c.x,e.x)),.46),smoothstep(0.,.008,length(vec2(c.x,e.x))));
  color=vec4(rgb,1.);
}`;

export function engine(canvas,initial){
  const gl=canvas.getContext('webgl2',{preserveDrawingBuffer:true,antialias:false});
  if(!gl?.getExtension('EXT_color_buffer_float'))throw Error('Enable WebGL 2 with floating-point render targets to paint.');
  const {width:w,height:h}=canvas;
  function program(fragment){
    const prog=gl.createProgram();
    function attach(type,src){
      const shader=gl.createShader(type);gl.shaderSource(shader,src);gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(prog,shader);gl.deleteShader(shader);
    }
    attach(gl.VERTEX_SHADER,`#version 300 es
    void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}`);
    attach(gl.FRAGMENT_SHADER,fragment);gl.linkProgram(prog);
    if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    const loc=name=>gl.getUniformLocation(prog,name);
    ['film','paper','heavy','sediment','field'].forEach((key,i)=>gl.uniform1i(loc(key),i));
    return uniforms=>{
      gl.useProgram(prog);
      for(const [key,v] of Object.entries(uniforms)){
        if(key==='op'||key==='view')gl.uniform1i(loc(key),v);
        else if(typeof v==='number')gl.uniform1f(loc(key),v);
        else gl[`uniform${v.length}fv`](loc(key),v);
      }
    };
  }
  const prepare=program(pressure),update=program(simulate),render=program(display);
  const wetTest=program(common+`
    out vec4 result;
    void main(){
      ivec2 p=ivec2(gl_FragCoord.xy);
      if(texelFetch(film,p,0).x+texelFetch(paper,p,0).x==0.) discard;
      result=vec4(0.);
    }`);
  let query=null;
  const targets=Array.from({length:4},(_,i)=>gl.COLOR_ATTACHMENT0+i);
  function grid(attachments=targets){
    const fb=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
    const textures=attachments.map(target=>{
      const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA32F,w,h);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,target,gl.TEXTURE_2D,tex,0);return tex;
    });
    gl.drawBuffers(attachments);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('GPU grid allocation failed');
    return {textures,fb};
  }
  const scratch=grid([targets[0]]);
  let current=grid(),next=grid();
  function draw(destination){
    gl.bindFramebuffer(gl.FRAMEBUFFER,destination);
    current.textures.forEach((tex,i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,tex)});
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D,destination===scratch.fb?null:scratch.textures[0]);
    gl.drawArrays(gl.TRIANGLES,0,3);
  }
  function step(op=0,grain=1,settings={}){
    if(op===0){prepare({grain});draw(scratch.fb)}
    const coarse=settings.coarse??0;
    update({op,grain,travel:0,tilt:[0,0],...settings,coarse:typeof coarse==='number'?[coarse,coarse,coarse]:coarse});
    draw(next.fb);[current,next]=[next,current];
  }
  gl.bindTexture(gl.TEXTURE_2D,current.textures[0]);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
  gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.FLOAT,initial);
  step(5);
  return {
    step,
    show(view,grain){render({view,grain});draw(null)},
    clear(){gl.bindFramebuffer(gl.FRAMEBUFFER,current.fb);gl.clear(gl.COLOR_BUFFER_BIT)},
    snapshot(){
      gl.bindFramebuffer(gl.FRAMEBUFFER,current.fb);
      return targets.map(target=>{
        const data=new Float32Array(w*h*4);gl.readBuffer(target);gl.readPixels(0,0,w,h,gl.RGBA,gl.FLOAT,data);return data;
      });
    },
    save(recycled){
      const copy=recycled??grid();
      gl.bindFramebuffer(gl.FRAMEBUFFER,current.fb);
      copy.textures.forEach((tex,i)=>{
        gl.readBuffer(targets[i]);gl.bindTexture(gl.TEXTURE_2D,tex);
        gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,w,h);
      });
      return copy;
    },
    swap(saved){const old=current;current=saved;return old},
    resetTest(){if(query)gl.deleteQuery(query);query=null},
    stillWet(){
      if(!query){
        query=gl.createQuery();wetTest({});
        gl.beginQuery(gl.ANY_SAMPLES_PASSED,query);draw(scratch.fb);gl.endQuery(gl.ANY_SAMPLES_PASSED);
      }else if(gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE)){
        const wet=gl.getQueryParameter(query,gl.QUERY_RESULT);this.resetTest();return wet;
      }
      return true;
    }
  };
}
