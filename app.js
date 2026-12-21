import {engine} from './physics.js';
import {study} from './study.js';

const $ = id => document.getElementById(id);
const paths = {
  download:'M12 3V15M7 10L12 15L17 10M4 15V21H20V15',
  brush:'M9 13L18 3Q21 1 22 4L12 16M9 13Q5 12 5 17Q5 20 2 21Q12 22 12 16Z',
  drop:'M12 2Q4 11 4 14A8 8 0 0 0 20 14Q20 11 12 2ZM8 14Q8 17 11 18',
  lift:'M3 15L15 3L22 10L11 21H9ZM8 10L15 17M10 21H22',
  undo:'M4 11H15Q21 11 21 17V20M10 5L4 11L10 17',redo:'M20 11H9Q3 11 3 17V20M14 5L20 11L14 17',
  trash:'M3 6H21M9 6V3H15V6M5 6L7 21H17L19 6M10 10V17M14 10V17',
  pause:'M8 5V19M16 5V19',play:'M6 4L20 12L6 20Z',wind:'M3 8H12A3 3 0 1 0 9 5M2 12H19A3 3 0 1 0 16 9M4 16H13A3 3 0 1 1 10 19'
};
const icon = name => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[name]}"/></svg>`;
for(const button of document.querySelectorAll('[data-icon]')) button.insertAdjacentHTML('afterbegin',icon(button.dataset.icon));
let canvas=document.querySelector('canvas');
const initial=study();
let sim;
if(navigator.gpu&&new URLSearchParams(location.search).get('backend')!=='webgl'){
  try{
    const {gpuEngine}=await import('./webgpu.js');
    sim=await gpuEngine(canvas,initial);
    canvas=sim.canvas;
  }catch(error){
    console.warn('WebGPU unavailable; using WebGL 2:',error.message);
    // A failed configuration can still leave the canvas locked to the WebGPU context type.
    canvas=$('sheet').querySelector('canvas');
    const fresh=canvas.cloneNode();canvas.replaceWith(fresh);canvas=fresh;
  }
}
const backend=sim?'WebGPU':'WebGL 2';
try{sim??=engine(canvas,initial)}catch(error){$('sheet').textContent=error.message;throw error}
canvas.dataset.backend=backend;
$('state').textContent=`Live · ${backend}`;
sim.lost?.then(()=>{
  $('state').textContent='GPU disconnected · reload to restart';
  canvas.style.pointerEvents='none';
  document.querySelectorAll('button').forEach(b=>b.disabled=true);
  paused=true;dirty=false;
});
let tool=1, ink, coarse, travelDistance=0, paused=false, dirty=true, pointer=null, previous;
const tools=['brush','water','lift'];
const loads=[72,85,0];
function select(i){
  loads[tool-1]=$('load').value;
  tool=i+1;
  $('load').min=tool===2?1:0;
  $('load').value=loads[i];
  $('load').dispatchEvent(new Event('input'));
  $('settings').textContent=$(tools[i]).textContent+' settings';
  tools.forEach((id,j)=>{
    $(id).classList.toggle('active',i===j);
    $(id).setAttribute('aria-pressed',i===j);
  });
  $('strength').disabled=i!==0; $('load').disabled=i===2;
}
tools.forEach((id,i)=>$(id).onclick=()=>select(i));
const palette=[
  ['Naples yellow','f2d993'],['Lemon yellow','f2ce40'],['Indian yellow','f1ac1d'],['Yellow ochre','d79a36'],['Cadmium orange','f47d28'],['Vermilion','ed5033'],
  ['Shell pink','f5aa98'],['Coral','f36a66'],['Scarlet','d92d31'],['Permanent rose','cc3054'],['Alizarin crimson','90233f'],['Perylene maroon','601f36'],
  ['Opera pink','ee589d'],['Quinacridone magenta','aa2777'],['Mauve','af83b6'],['Dioxazine violet','71498a'],['Mineral violet','493577'],['Indigo','29294b'],
  ['Sky blue','8ac9e7'],['Cerulean blue','3284af'],['Cobalt blue','2860c1'],['Ultramarine','324a9c'],['Prussian blue','173954'],['Phthalo turquoise','147777'],
  ['Cobalt teal','52bfae'],['Viridian','297956'],['Hooker’s green','174f41'],['Sap green','72873d'],['Olive green','656127'],['Green gold','b7af39'],
  ['Raw sienna','cb884f'],['Burnt sienna','b34d31'],['Raw umber','846043'],['Burnt umber','62392b'],['Payne’s gray','40505c'],['Ivory black','25272a']
];
// Relative granulating fractions are starting presets, not measured pigment data.
const granulation=new Map([
  ['Ultramarine',.86],['Cerulean blue',.74],['Cobalt blue',.62],['Cobalt teal',.73],
  ['Raw sienna',.55],['Burnt sienna',.51],['Yellow ochre',.58],['Raw umber',.64],
  ['Viridian',.66],['Ivory black',.47],['Mineral violet',.68],['Phthalo turquoise',.02],
  ['Permanent rose',.03],['Quinacridone magenta',.03]
]);
for(const [name,hex] of palette){
  const b=document.createElement('button'); b.title=name;b.setAttribute('aria-label',name);
  b.style.setProperty('--c','#'+hex);$('colors').append(b);
  b.onclick=()=>{
    document.querySelector('#colors .active')?.classList.remove('active');b.classList.add('active');
    $('name').textContent=name;$('sample').style.setProperty('--c','#'+hex);
    coarse=granulation.get(name)??.18;
    ink=hex.match(/../g).map(x=>-Math.log(parseInt(x,16)/255));select(0);
  };
  if(name==='Ultramarine')b.click();
}
for(const input of document.querySelectorAll('input')){
  input.oninput=()=>{
    input.previousElementSibling.value=input.value+(input.id==='size'?' px':'%');
    input.style.setProperty('--p',100*(input.value-input.min)/(input.max-input.min)+'%');
  };input.oninput();
}
const back=[],forward=[],spare=[];
let active=false,steps=0;
function wake(){active=true;steps=0;sim.resetTest()}
function controls(){ $('undo').disabled=!back.length;$('redo').disabled=!forward.length;dirty=true }
function checkpoint(){
  spare.push(...forward.splice(0));
  if(back.length>=4)spare.push(back.shift());
  back.push(sim.save(spare.pop()));controls();
}
function travel(from,to){
  if(pointer!==null||!from.length)return;
  to.push(sim.swap(from.pop()));wake();controls();
}
$('undo').onclick=()=>travel(back,forward);$('redo').onclick=()=>travel(forward,back);
window.onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();$(e.shiftKey?'redo':'undo').click()}};
const grain=()=>Number($('texture').value);
$('clear').onclick=()=>{checkpoint();sim.clear();active=false};
$('dry').onclick=()=>{checkpoint();sim.step(4);active=false};
$('view').onchange=$('texture').onchange=()=>dirty=true;
$('pause').onclick=()=>{
  paused=!paused;
  $('pause').innerHTML=paused?icon('play')+'Resume':icon('pause')+'Pause';
  $('state').textContent=`${paused?'Paused':'Live'} · ${backend}`;
  $('state').parentElement.classList.toggle('paused',paused);
};
$('save').onclick=async()=>{
  await sim.show(5,grain());dirty=true;
  const link=document.createElement('a');link.download='painting.png';link.href=canvas.toDataURL();link.click();
};
function move(e){
  if(pointer!==null&&e.pointerId!==pointer)return;
  const r=canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
  const scale=canvas.width/r.width,point=[x*scale,canvas.height-y*scale];
  const pressure=e.pointerType==='pen'?.22+.78*e.pressure:1;
  const radius=Number($('size').value)*pressure/2;
  const cursor=$('cursor');cursor.classList.toggle('show',e.pointerType!=='touch');
  Object.assign(cursor.style,{left:x+'px',top:y+'px',width:radius*2/scale+'px',height:radius*2/scale+'px'});
  if(pointer===null)return;
  if(previous&&previous[0]===point[0]&&previous[1]===point[1])return;
  sim.step(tool,grain(),{
    line:[...(previous??point),...point],ink,radius,coarse,travel:travelDistance,
    load:$('load').value/100,amount:$('strength').value/100*pressure
  });
  if(previous)travelDistance+=Math.hypot(point[0]-previous[0],point[1]-previous[1]);
  previous=point;dirty=true;wake();
}
canvas.onpointerdown=e=>{
  if(pointer!==null||e.button!==0)return;
  canvas.setPointerCapture(e.pointerId);pointer=e.pointerId;checkpoint();previous=null;travelDistance=0;move(e);
};
canvas.onpointermove=move;
canvas.onlostpointercapture=e=>{if(pointer===e.pointerId)pointer=null};
canvas.onpointerleave=()=>$('cursor').classList.remove('show');
let last=0,elapsed=0;
function frame(t){
  if(!paused&&active)elapsed+=Math.min(67,t-last);
  last=t;
  while(elapsed>=1000/30){
    sim.step(0,grain());elapsed-=1000/30;dirty=true;
    if(++steps%45===0)active=sim.stillWet();
  }
  if(dirty){sim.show($('view').selectedIndex,grain());dirty=false}
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
