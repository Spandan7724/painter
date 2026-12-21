export async function gpuEngine(canvas,initial,buffered=false){
  const adapter=await navigator.gpu?.requestAdapter();
  if(!adapter||adapter.info?.isFallbackAdapter)throw Error('No hardware WebGPU adapter');
  const device=await adapter.requestDevice();
  try{
    const response=await fetch(new URL('./wash.wgsl',import.meta.url));
    if(!response.ok)throw Error(`Shader download failed: ${response.status}`);
    const module=device.createShaderModule({code:await response.text()});
    const format=buffered?'rgba8unorm':navigator.gpu.getPreferredCanvasFormat();
    const compute=entryPoint=>device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}});
    const [pressure,simulate,wetTest,display]=await Promise.all([
      compute('pressure'),compute('simulate'),compute('wetTest'),
      device.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:'vertex'},
        fragment:{module,entryPoint:'display',targets:[{format}]}})
    ]);
    device.pushErrorScope('validation');
    device.pushErrorScope('out-of-memory');
    device.pushErrorScope('internal');
    const sim=setup(canvas,initial,device,format,pressure,simulate,wetTest,display,buffered);
    // Some hybrid drivers create a device but fail on the first swapchain image.
    await sim.show(0,1);
    const probe=device.createBuffer({size:4,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    const encoder=device.createCommandEncoder();encoder.clearBuffer(probe);
    device.queue.submit([encoder.finish()]);
    await probe.mapAsync(GPUMapMode.READ);probe.destroy();
    const internal=await device.popErrorScope();
    const memoryError=await device.popErrorScope();
    const error=await device.popErrorScope();
    if(internal||memoryError||error)throw Error((internal||memoryError||error).message);
    return sim;
  }catch(error){
    device.destroy();
    if(!buffered&&canvas.getContext('webgpu')){
      console.warn('Direct GPU presentation failed:',error.message);
      const fresh=canvas.cloneNode();canvas.replaceWith(fresh);
      return gpuEngine(fresh,initial,true);
    }
    throw error;
  }
}

function setup(canvas,initial,device,format,pressure,simulate,wetTest,display,buffered){
  const {width:w,height:h}=canvas;
  const {queue}=device;
  const bytes=w*h*64;
  if(bytes>device.limits.maxStorageBufferBindingSize)throw Error('Sheet exceeds GPU storage limit');
  const {STORAGE,COPY_DST,COPY_SRC,UNIFORM,MAP_READ}=GPUBufferUsage;
  const buffer=(size,usage,mappedAtCreation=false)=>device.createBuffer({size,usage,mappedAtCreation});
  const grid=(mapped=false)=>buffer(bytes,STORAGE|COPY_SRC|COPY_DST,mapped);
  let current=grid(true),next=grid();
  const pixels=initial.getContext('2d').getImageData(0,0,w,h).data;
  const cells=new Float32Array(current.getMappedRange());
  const density=Float32Array.from({length:256},(_,v)=>-Math.log(Math.max(.015,v/255)));
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const src=((h-1-y)*w+x)*4,dst=(y*w+x)*16+5;
    for(let k=0;k<3;k++)cells[dst+k]=density[pixels[src+k]];
  }
  current.unmap();
  const uniform=buffer(80,UNIFORM|COPY_DST);
  const field=buffer(w*h*16,STORAGE);
  const flag=buffer(4,STORAGE|COPY_SRC|COPY_DST);
  const context=canvas.getContext(buffered?'2d':'webgpu');
  if(!context)throw Error('No canvas context');
  const stride=Math.ceil(w/64)*256;
  const texture=buffered?device.createTexture({size:[w,h],format,
    usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC}):null;
  if(!buffered)context.configure({device,format,alphaMode:'opaque'});
  const spare=[];
  async function present(read){
    await read.mapAsync(GPUMapMode.READ);
    const data=new Uint8ClampedArray(read.getMappedRange());
    context.putImageData(new ImageData(data,stride/4,h),0,0);
    read.unmap();spare.push(read);
  }

  // Match Settings in wash.wgsl: three unsigned words followed by floats.
  const params=new Float32Array(20),words=new Uint32Array(params.buffer);
  words[0]=w;words[1]=h;
  function configure(op,grain,settings){
    words[2]=op;params[3]=grain;
    params[14]=settings?.tilt?.[0]??0;params[15]=settings?.tilt?.[1]??0;
    if(settings?.line){
      params.set(settings.line,4);params.set(settings.ink,8);
      params[11]=settings.radius;params[12]=settings.load;params[13]=settings.amount;
      const coarse=settings.coarse??0;
      if(typeof coarse==='number')params.fill(coarse,16,19);
      else params.set(coarse,16);
      params[19]=settings.travel??0;
    }
    queue.writeBuffer(uniform,0,params);
  }
  const groups=new WeakMap();
  function bind(pass,pipeline){
    // Undo swaps the source buffer, so a bind group must identify both grids.
    if(!groups.has(current))groups.set(current,new Map());
    const pipelines=groups.get(current);
    let cached=pipelines.get(pipeline);
    if(!cached||cached.dst!==next){
      const buffers=[uniform,current,next,field,flag];
      const slots=pipeline===simulate?[0,1,2,3]:pipeline===pressure?[0,1,3]:pipeline===wetTest?[0,1,4]:[0,1];
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
        entries:slots.map(binding=>({binding,resource:{buffer:buffers[binding]}}))});
      cached={dst:next,group};pipelines.set(pipeline,cached);
    }
    pass.setPipeline(pipeline);pass.setBindGroup(0,cached.group);
  }
  function dispatch(encoder,pipeline){
    const pass=encoder.beginComputePass();bind(pass,pipeline);
    pass.dispatchWorkgroups(Math.ceil(w/8),Math.ceil(h/8));pass.end();
  }
  function submit(record){
    const encoder=device.createCommandEncoder();record(encoder);queue.submit([encoder.finish()]);
  }
  function step(op=0,grain=1,settings){
    configure(op,grain,settings);
    submit(encoder=>{
      if(op===0)dispatch(encoder,pressure);
      dispatch(encoder,simulate);
    });
    [current,next]=[next,current];
  }
  function show(view,grain){
    configure(view,grain);
    const read=buffered?(spare.pop()??buffer(stride*h,MAP_READ|COPY_DST)):null;
    submit(encoder=>{
      const pass=encoder.beginRenderPass({colorAttachments:[{view:(texture??context.getCurrentTexture()).createView(),
        loadOp:'clear',storeOp:'store',clearValue:[1,1,1,1]}]});
      bind(pass,display);pass.draw(3);pass.end();
      if(read)encoder.copyTextureToBuffer({texture},{buffer:read,bytesPerRow:stride},[w,h]);
    });
    if(read)return present(read);
  }
  let pending=null;
  function stillWet(){
    if(pending){
      if(pending.result===undefined)return true;
      const wet=pending.result;pending=null;return wet;
    }
    const check={};pending=check;
    const read=buffer(4,MAP_READ|COPY_DST);
    submit(encoder=>{
      encoder.clearBuffer(flag);dispatch(encoder,wetTest);encoder.copyBufferToBuffer(flag,0,read,0,4);
    });
    read.mapAsync(GPUMapMode.READ).then(()=>{
      check.result=!!new Uint32Array(read.getMappedRange())[0];
    }).catch(()=>{check.result=false}).finally(()=>read.destroy());
    return true;
  }
  configure(0,1);
  return {
    canvas,buffered,step,show,stillWet,resetTest(){pending=null},
    clear(){submit(encoder=>encoder.clearBuffer(current))},
    save(copy=grid()){
      submit(encoder=>encoder.copyBufferToBuffer(current,0,copy,0,bytes));return copy;
    },
    swap(saved){const old=current;current=saved;return old},
    done:()=>queue.onSubmittedWorkDone(),
    lost:device.lost,
    // Diagnostics only: deinterleave to the same four planes as the WebGL reference.
    async snapshot(){
      const read=buffer(bytes,MAP_READ|COPY_DST);
      submit(encoder=>encoder.copyBufferToBuffer(current,0,read,0,bytes));
      try{
        await read.mapAsync(GPUMapMode.READ);
        const raw=new Float32Array(read.getMappedRange());
        return Array.from({length:4},(_,k)=>{
          const plane=new Float32Array(w*h*4);
          for(let i=0;i<plane.length;i++)plane[i]=raw[16*(i>>2)+4*k+(i&3)];
          return plane;
        });
      }finally{read.destroy()}
    }
  };
}
