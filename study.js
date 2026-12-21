export function study() {
  const canvas = document.createElement('canvas');
  canvas.width = 1200; canvas.height = 900;
  const c = canvas.getContext('2d');
  let seed = 731;
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const jitter = n => (rand() - .5) * n;
  const tau = Math.PI * 2;
  c.fillStyle = 'white'; c.fillRect(0,0,1200,900);
  c.globalCompositeOperation = 'multiply';
  function spot(x,y,r,color,a) {
    c.fillStyle = color; c.globalAlpha = a; c.beginPath();
    c.ellipse(x,y,r,r*(.6+rand()*.6),rand()*tau,0,tau); c.fill();
  }
  function wash(points,color,opacity,rough) {
    function split(list,scale) {
      return list.flatMap(([x,y],i) => {
        const [u,v] = list[(i+1)%list.length];
        return [[x,y],[(x+u)/2+jitter(scale),(y+v)/2+jitter(scale)]];
      });
    }
    const base = split(split(points,rough),rough*.55);
    for(let k=0;k<14;k++) {
      let p = base.map(([x,y])=>[x+jitter(rough*.62),y+jitter(rough*.62)]);
      for(let s=1;s<5;s++) p=split(p,rough*.49/s);
      c.globalAlpha=opacity/14; c.fillStyle=color; c.beginPath();
      for(const [x,y] of p)c.lineTo(x,y);
      c.closePath();c.fill();
    }
  }
  const greens=['#427f79','#608c74','#20586a','#a0a457'];
  function stem(x,y,bend,end,width) {
    for(let i=0;i<7;i++) {
      c.beginPath(); c.moveTo(x+jitter(6),y); c.quadraticCurveTo(bend+jitter(12),590,end+jitter(7),925);
      c.strokeStyle=greens[i%4]; c.globalAlpha=.24; c.lineWidth=width*rand()+1;c.stroke();
    }
  }
  function leaf(x,y,angle,h,w,tone) {
    c.save();c.translate(x,y);c.rotate(angle);
    wash([[0,0],[-w,-h*.45],[-w*.6,-h*.8],[0,-h],[w,-h*.48]],greens[tone],1.35,10);
    wash([[0,0],[0,-h*.94],[w,-h*.5]],greens[tone],.78,7);c.restore();
  }
  for(const [x,y,r,color] of [[350,420,260,'#d95332'],[801,300,230,'#ea8436'],[668,664,270,'#296868']]) {
    for(let i=0;i<115;i++){
      const a=rand()*tau,d=rand()*r*1.34;
      spot(x+d*Math.cos(a),y+d*Math.sin(a),.6+rand()**5*6,color,.22+rand()*.55);
    }
  }
  stem(213,307,380,522,4);leaf(253,386,-.48,102,23,1);
  stem(980,403,809,711,4);leaf(950,440,.63,100,25,0);
  stem(775,272,665,625,7); stem(444,392,544,591,8);stem(832,559,760,679,5);
  for(const row of [[552,806,-1.16,311,42,0],[526,773,-.6,182,35,1],[620,876,.8,284,47,2],[657,644,-.41,176,26,0],[672,582,.76,157,34,3],[429,700,-1.34,198,37,3],[705,841,1.08,307,46,0],[511,905,-.92,235,46,2],[732,790,.33,141,22,1],[407,673,-.86,161,31,2]]) leaf(...row);
  function poppy(x,y,r,angle,colors) {
    c.save(); c.translate(x,y);c.rotate(angle);c.scale(r,r*.84);
    for(let i=0;i<7;i++) {
      c.rotate(tau/7+jitter(.23)); const h=.8+rand()*.32;
      const col=colors[i%colors.length];
      wash([[0,.03],[-.38,-.29],[-.55,-h*.78],[-.25,-h],[.24,-h],[.54,-h*.74],[.35,-.36]],col,1.48,.128);
      for(let k=0;k<5;k++) {
        let u=jitter(.64); wash([[0,0],[u,-.84*rand()-.1],[u*.6+.09,-.37]],col,.49,.052);
      }
      wash([[0,0],[-.18,-.36],[.16,-.57],[.19,-.21]],'#c11631',1,.08);
    }
    for(let i=0;i<96;i++) {
      c.rotate(rand()*tau);const h=.14+rand()*.16;
      c.beginPath();c.moveTo(0,0);c.lineTo(.03,h);c.lineWidth=.004;c.strokeStyle='#352135';c.globalAlpha=rand();c.stroke();
      spot(.03,h,rand()*.021+.005,'#191b35',rand()*.66+.34);
    }
    for(let i=0;i<42;i++)spot(jitter(.2),jitter(.2),rand()*.06,'#202e37',.64);
    c.restore();
  }
  poppy(768,265,187,.36,['#fd9523','#ffb832','#ff7523']);
  poppy(435,383,232,-.28,['#fa3728','#fa6041','#e71a35']);
  poppy(842,551,119,-.29,['#dc3150','#ff6343']);
  return canvas;
}
