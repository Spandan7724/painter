const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
(async()=>{
  const gpu=process.env.BACKEND==='webgpu';
  const args=gpu?['--enable-features=Vulkan','--enable-gpu','--use-angle=gl']:['--enable-unsafe-swiftshader'];
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM,args});
  try {
    const p=await browser.newPage({viewport:{width:1920,height:1080}});
    p.on('pageerror',e=>console.error(e));p.on('console',m=>console.log(m.text()));
    await p.goto('http://127.0.0.1:8080');
    await p.waitForSelector('canvas[data-backend]');
    assert.equal(await p.locator('canvas').getAttribute('data-backend'),gpu?'WebGPU':'WebGL 2');
    await p.waitForFunction(()=>document.querySelector('canvas').width>1400);
    await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const screenshot=await p.locator('canvas').screenshot();
    const margins=await p.evaluate(async png=>{
      const img=new Image();img.src='data:image/png;base64,'+png;await img.decode();
      const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
      const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(img,0,0);
      return [10,img.width-42].map(x=>{
        const pixels=ctx.getImageData(x,10,32,img.height-20).data;
        return pixels.reduce((n,v,i)=>n+Number(i%4===0&&v>220),0)/(pixels.length/4);
      });
    },screenshot.toString('base64'));
    assert(margins.every(fraction=>fraction>.98),`Missing paper at edges: ${margins}`);
    if(process.env.PREVIEW)await p.screenshot({path:process.env.PREVIEW});
    if(process.env.WASH_PREVIEW){
      await p.evaluate(async()=>{
        const {engine}=await import('/physics.js');
        const c=document.createElement('canvas');c.width=320;c.height=300;
        const sim=engine(c,c.cloneNode());sim.clear();
        const strip=document.createElement('div');strip.id='strip';strip.style.cssText='display:flex;position:fixed;inset:0 auto auto 0;z-index:10';
        document.body.append(strip);
        const wash={line:[85,150,235,150],radius:122,ink:[1.6,1.2,.49],load:.72,amount:.7,coarse:.86};
        sim.step(1,1,{...wash,line:[85,150,85,150]});sim.step(1,1,wash);
        for(let i=0;i<200;i++){
          if(i===68)sim.step(2,1,{...wash,line:[160,150,160,150],load:.85,radius:43});
          sim.step();
          if([65,109,199].includes(i)){
            await sim.show(0,1);const dst=c.cloneNode();dst.style.width='320px';strip.append(dst);
            dst.getContext('2d').drawImage(c,0,0);
          }
        }
      });
      await p.locator('#strip').screenshot({path:process.env.WASH_PREVIEW});
      await p.locator('#strip').evaluate(el=>el.remove());
    }
    const results=await p.evaluate(async gpu=>{
      const {engine}=await import('/physics.js');
      const c=document.createElement('canvas');c.width=c.height=64;
      const sim=gpu?await (await import('/webgpu.js')).gpuEngine(c,c.cloneNode(),true):engine(c,c.cloneNode());sim.clear();
      sim.step(1,1,{line:[32,32,32,32],radius:9,ink:[1,.2,.5],amount:.9,load:.8});
      async function totals(){
        let water=0,pigment=0;
        for(const [slot,t] of (await sim.snapshot()).entries())t.forEach((x,i)=>{
          if(!isFinite(x))throw Error('invalid '+x);
          if(slot>=2&&i%4===0)return;
          if(x<0)throw Error('negative material '+x);
          if(i%4)pigment+=x;else water+=x;
        });
        return {water,pigment};
      }
      const a=await totals();for(let i=0;i<100;i++)sim.step();const d=await totals();sim.step(4);
      const dry=await totals();
      const water={line:[32,32,32,32],radius:26,ink:[0,0,0],amount:0,load:.85};
      sim.step(2,1,water);
      const center=4*(32*64+32)+1;
      for(let i=0;i<8;i++)sim.step();
      const [loose,deposit]=(await sim.snapshot());
      if(!(loose[center]>.12*(loose[center]+deposit[center])))throw Error('Water did not loosen dry paint');
      for(let i=0;i<40;i++)sim.step();
      const [spread]=(await sim.snapshot());
      if(!(spread[center+4*11]>.01))throw Error('No pigment beyond the original mark');
      const rewetted=await totals();
      sim.clear();
      sim.step(1,1,{...water,radius:100,ink:[1,.2,.5],amount:1,load:1});
      sim.step(4);
      const wash=await totals();
      sim.step(2,1,water);
      if((await sim.snapshot())[1][center]!==1)throw Error('Drop moved dry paint without flow');
      for(let i=0;i<65;i++)sim.step();
      sim.step(4);
      const [,after]=(await sim.snapshot());
      const radial=Array.from({length:32},(_,r)=>after[center+4*r]);
      console.log('Wash density: '+radial.map(x=>x.toFixed(2)).join(' '));
      if(after[center]>.75||Math.max(...radial.slice(12))<1.05)throw Error('No visible center-to-rim displacement');
      if(Math.abs((await totals()).pigment/wash.pigment-1)>1e-5)throw Error('Wash lost pigment');
      sim.clear();
      sim.step(1,1,{...water,radius:100,ink:[1,0,.5],amount:1,load:.65,coarse:.5});
      const mixed=await totals();
      for(let i=0;i<60;i++)sim.step();
      const [surface,stain,,grains]=(await sim.snapshot());
      if(!(surface[center-1]>0&&surface[center-1]<1))throw Error('Expected a partly dry wash');
      const sum=t=>t.reduce((v,x,i)=>i%4===1?v+x:v,0);
      if(!(sum(grains)>sum(stain)))throw Error('Coarse pigment did not settle faster');
      const partiallyDry=sim.save();
      async function finish(drop){
        if(drop)sim.step(2,1,{...water,radius:16});
        for(let i=0;i<44;i++)sim.step();
        sim.step(4);
        if(Math.abs((await totals()).pigment/mixed.pigment-1)>1e-5)throw Error('Mixed pigment loss');
        const [,fine,,heavy]=(await sim.snapshot());
        return fine.map((x,i)=>x+heavy[i]);
      }
      const control=await finish(false);sim.swap(partiallyDry);const bloom=await finish(true);
      let inside=0,rim=0;
      for(let y=0;y<64;y++)for(let x=0;x<64;x++){
        const i=4*(64*y+x)+1,r=Math.hypot(x-32,y-32);
        if(r<6)inside+=control[i]-bloom[i];
        if(r>12&&r<30)rim+=bloom[i]-control[i];
      }
      console.log('Damp wash: center loss / outer gain',inside,rim);
      if(inside<5||rim<5)throw Error('No outward transport on a damp wash');
      sim.clear();
      sim.step(1,1,{...water,radius:5,coarse:.5,ink:[1,.2,.4],amount:1});
      const beforeDrag=await totals();
      sim.step(1,1,{...water,line:[20,32,50,32],radius:14,load:0,amount:0});
      if(Math.abs((await totals()).pigment-beforeDrag.pigment)>.001||(await sim.snapshot())[0][center+24]===0)throw Error('Brush pickup failed');
      // A dry stroke should have more missed contacts than a charged brush.
      async function gaps(load){
        sim.clear();
        sim.step(1,1,{...water,line:[2,32,60,32],radius:14,ink:[1,0,0],amount:1,load});
        const [film,deposit]=await sim.snapshot();
        let missed=0;
        for(let y=25;y<39;y++)for(let x=20;x<50;x++){
          const i=4*(y*64+x)+1;
          if(film[i]+deposit[i]<.05)missed++;
        }
        return missed;
      }
      const dryGaps=await gaps(0),wetGaps=await gaps(1);
      if(dryGaps<wetGaps+30||dryGaps>380)throw Error('Unexpected dry brush coverage');
      // Load a fine red absorption channel and a coarse blue one into the same stroke.
      sim.clear();
      sim.step(1,1,{...water,radius:10,ink:[1,0,1],coarse:[0,0,1],amount:1});
      const startMass=await totals();
      for(let i=0;i<40;i++)sim.step(0,1,{tilt:[.5,0]});
      sim.step(4);
      const [,fineBed,,coarseBed]=await sim.snapshot();
      let separation=0;
      for(let i=1;i<fineBed.length;i+=4){
        if(fineBed[i+2]!==0||coarseBed[i]!==0)throw Error('Mixed pigments changed populations');
        separation+=Math.abs(fineBed[i]-coarseBed[i+2]);
      }
      console.log('Dry / wet gaps and relative separation',dryGaps,wetGaps,separation/startMass.pigment);
      if(separation<.05*startMass.pigment||Math.abs((await totals()).pigment/startMass.pigment-1)>1e-5)throw Error('Pigment separation failed');
      async function tiltTrial(x){
        sim.clear();
        sim.step(1,1,{...water,radius:10,coarse:.4,ink:[1,.5,.25],amount:.9});
        const initial=await totals();
        for(let i=0;i<48;i++)sim.step(0,1,{tilt:[x,0]});
        if(Math.abs((await totals()).pigment/initial.pigment-1)>1e-5)throw Error('Tilt lost pigment');
        sim.step(4);
        const [,stain,,bed]=await sim.snapshot();
        let mass=0,moment=0;
        for(let i=1;i<stain.length;i+=4){
          const m=stain[i]+bed[i];mass+=m;moment+=m*((i>>2)%64+.5);
        }
        sim.step(0,1,{tilt:[-x,0]});
        const [,dryStain,,dryBed]=await sim.snapshot();
        if(stain.some((v,i)=>v!==dryStain[i]||bed[i]!==dryBed[i]))throw Error('Tilt moved dry paint');
        return moment/mass;
      }
      const left=await tiltTrial(-.65),flat=await tiltTrial(0),right=await tiltTrial(.65);
      console.log('Pigment center, left / flat / right',left,flat,right);
      if(!(left<flat-3&&right>flat+3))throw Error('Wet pigment did not run downhill');
      sim.clear();await sim.show(0,1);const blank=c.toDataURL();
      sim.step(2,1,water);await sim.show(0,1);
      if(c.toDataURL()===blank)throw Error('Water edge is invisible');
      const copy=c.cloneNode().getContext('2d');copy.drawImage(c,0,0);
      const pixel=copy.getImageData(32,32,1,1).data;
      if(pixel[2]>pixel[0])throw Error('Water tinted paper blue');
      await sim.show(5,1);
      if(c.toDataURL()!==blank)throw Error('Water tinted export');
      sim.step(4);await sim.show(0,1);
      if(c.toDataURL()!==blank)throw Error('Water stained blank paper');
      const deadline=performance.now()+4000;
      while(sim.stillWet()){
        if(performance.now()>deadline)throw Error('Dry paper did not idle');
        await new Promise(requestAnimationFrame);
      }
      if(!gpu&&c.getContext('webgl2').getError())throw Error('WebGL error');
      return [a,d,dry,rewetted];
    },gpu);
    console.log(results);
    const [start,later,dry]=results;
    assert(start.water>later.water&&dry.water===0&&start.pigment>0);
    for(const r of results)assert(Math.abs(r.pigment/start.pigment-1)<1e-5);
    await p.click('#mix');await p.click('[title="Permanent rose"]');
    assert.equal(await p.innerText('#name'),'Ultramarine + Permanent rose');
    assert.equal(await p.locator('#colors [aria-pressed=true]').count(),2);
    await p.click('#mix');assert.equal(await p.innerText('#name'),'Ultramarine');
    await p.click('#tiltPanel summary');
    await p.selectOption('#direction','45');await p.fill('#tilt','30');
    assert.equal(await p.innerText('#angle'),'30°');
    assert.equal(await p.innerText('#tiltArrow'),'↘');
    await p.click('#level');assert.equal(await p.inputValue('#tilt'),'0');
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('#tilt').isVisible(),false);
    await p.click('#pause',{timeout:3000});
    const image=()=>p.evaluate(async()=>{
      await new Promise(requestAnimationFrame);
      await new Promise(resolve=>setTimeout(resolve,100));
      return document.querySelector('canvas').toDataURL();
    });
    const flowers=await image();
    const box=await p.locator('canvas').boundingBox();
    await p.click('#water');
    await p.mouse.move(box.x+box.width*.25,box.y+box.height*.42);
    await p.mouse.down();await p.mouse.move(box.x+box.width*.47,box.y+box.height*.42,{steps:8});await p.mouse.up();
    await p.click('#pause');await p.waitForTimeout(500);await p.click('#pause');
    await p.click('#dry');assert((await image())!==flowers,'Water left the flowers unchanged');
    await p.click('#brush');await p.click('#clear');
    const blank=await image();
    await p.mouse.move(550,360);await p.mouse.down();await p.mouse.move(750,500,{steps:4});await p.mouse.up();
    const mark=await image();assert(mark!==blank);
    const sheet=await p.locator('canvas').evaluate(c=>[c.width,c.height]);
    assert(sheet[0]*sheet[1]>1200*900);
    await p.setViewportSize({width:390,height:844});
    const resized=await p.locator('canvas').boundingBox();
    assert(Math.abs(resized.width/resized.height-sheet[0]/sheet[1])<.001);
    assert.equal(await image()===mark,true,'Resizing changed the painting');
    await p.setViewportSize({width:1280,height:850});
    await p.click('#undo');assert((await image())===blank);
    await p.click('#redo');assert((await image())===mark);
    await p.click('#clear');
    await p.fill('#load','0');await p.click('#water');
    assert.equal(await p.inputValue('#load'),'85');
    await p.mouse.click(600,450);assert((await image())!==blank);
    await p.click('#dry');assert((await image())===blank);
    assert.equal(await p.locator('#colors button').count(),36);
    console.log('Stroke, undo/redo, palette and water checks passed');
  } finally {await browser.close()}
})();