import { drawHorse } from "./winter-horse.js";
import { contacts, crossing, landing, stride } from "./winter-gait.js";

const tau=Math.PI*2, {sin,cos,min,max}=Math;
const wrap=(x,n)=>x-n*Math.floor(x/n);
function random(seed) {
  return ()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
}
function gradient(c,y1,y2,colors) {
  const g=c.createLinearGradient(0,y1,0,y2);
  colors.forEach(([stop,color])=>g.addColorStop(stop,color));
  return g;
}
function path(c,points,color,line=0) {
  c.beginPath();
  for(const [x,y] of points) c.lineTo(x,y);
  if (line) {c.strokeStyle=color; c.lineWidth=line; c.stroke();}
  else {c.fillStyle=color;c.fill();}
}
function dot(c,x,y,r,color) {
  c.beginPath(); c.arc(x,y,r,0,tau); c.fillStyle=color; c.fill();
}
function glow(c,x,y,r,color) {
  const g=c.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0,color); g.addColorStop(1,color.slice(0,7)+"00");
  dot(c,x,y,r,g);
}
// The sky and both bands of woodland are rasterized only on resize.
function backdrop(c,{w,h,moon}) {
  c.fillStyle=gradient(c,0,h,[[0,"#0d2d3d"],[.29,"#195163"],[.43,"#478594"],
    [.555,"#d9cea9"],[.64,"#f5d89e"],[.73,"#f6f4ec"],[1,"#d6e7e5"]]);
  c.fillRect(0,0,w,h);
  const rand=random(3291);
  for(let i=0;i<65;i++) {
    const x=w*rand(), y=h*(.01+.47*rand()), r=.3+.76*rand();
    if(i%11===0) {
      glow(c,x,y,7,"#fce0a23b");
      path(c,[[x,y-3],[x,y+3]],"#ffe5aeab",.74);
      path(c,[[x-2,y],[x+2,y]],"#ffe5aeab",.74);
    }
    dot(c,x,y,r,"#fff1cfbd");
  }
  const {x,y,r}=moon;
  glow(c,x,y,r*4.6,"#ffc26685");
  glow(c,x,y,r*2.3,"#ffd575ad");
  glow(c,x,y,r*1.35,"#ffdd87ca");
  dot(c,x,y,r,gradient(c,y-r,y+r,[[0,"#fffde2"],[1,"#ffe5a7"]]));
  for(let i=0;i<27;i++) {
    const a=rand()*tau, d=r*.82*Math.sqrt(rand());
    dot(c,x+cos(a)*d,y+sin(a)*d,(.023+.093*rand())*r,i%3?"#e4ae5b1c":"#fffff958");
  }
  // A pair of ridgelines with broken, warm facets above the tree line.
  for(const [level,color] of ["#879e9d","#52797f"].entries()) {
    const peaks=[];
    for(let i=0;i<=20;i++) {
      const px=w*i/20, py=h*(.58+.059*level+rand()*.067-.036*cos(i*.79+level));
      peaks.push([px,py]);
    }
    path(c,[...peaks,[w,h*.73],[0,h*.73]],color);
    for(let i=1;i<peaks.length-1;i++) {
      const [x,y]=peaks[i], [l,a]=peaks[i-1], [r,b]=peaks[i+1];
      if(a>y && b>y) path(c,[[l,a],[x,y],[r,b],[x+(r-x)*.38,y+(b-y)*.53],
        [x+(r-x)*.16,y+(b-y)*.32],[x,y+h*.009],[x-(x-l)*.22,y+(a-y)*.38]],
        level?"#d7e5d987":"#fae4bfcb");
    }
  }
  c.fillStyle=gradient(c,h*.61,h*.735,[[0,"#ffe2b000"],[1,"#ffe2b062"]]);
  c.fillRect(0,h*.61,w,h*.125);
}

function spruce(c,x,y,size,seed,near,lit=false) {
  const rand=random(seed);
  c.save(); c.translate(x,y); c.scale(size/100,size/100);
  c.fillStyle=near?"#2f5555":"#4a7274"; c.fillRect(-1.6,-32,3.2,32);
  const green=lit?"#1c4944":near?"#275454":"#40696d";
  const snow=lit?"#e4eee1":near?"#91b3aa":"#86a5a4";
  for(let j=0;j<10;j++) {
    const top=-100+8*j, end=top+14+j*.53, radius=(4+j*1.9)*(.89+rand()*.22);
    for(const side of [-1,1]) {
      const dx=radius*side*(.87+.2*rand());
      path(c,[[0,top],[dx*.55,end-6],[dx,end-1],[dx*.75,end-1],[dx*.92,end+2],
        [dx*.37,end],[dx*.44,end+3],[-side,end-1]],green);
      if(lit || rand()>.23) {
        path(c,[[0,top],[dx*.58,end-6],[dx,end-1],[dx*.56,end-3],[dx*.28,end-5],[0,top+6]],snow);
      }
    }
    if(lit && j%2===1) {
      for(let k=-j;k<=j;k+=3) {
        const dx=k*radius*.88/j, dy=end-4-4*(dx/radius)**2;
        glow(c,dx,dy,5,"#ffb347c9"); dot(c,dx,dy,.95,"#ffdf91");
      }
    }
  }
  if(lit) {
    glow(c,0,-100,12,"#ffca63a6");
    path(c,[[0,-105],[1,-101],[5,-100],[1,-99],[0,-95],[-1,-99],[-5,-100],[-1,-101]],"#fff2ba");
  }
  c.restore();
}

function cabin(c,x,y,s) {
  c.save(); c.translate(x,y); c.scale(s,s);
  c.fillStyle="#6d4840"; c.fillRect(9,-46,6,18);
  c.fillStyle="#feefce"; c.fillRect(8,-47,8,2.5);
  path(c,[[-41,-22],[-21,-39],[42,-22],[42,0],[-41,0]],"#6d3f32");
  path(c,[[-1,-22],[42,-22],[42,0],[-1,0]],"#4d3733");
  path(c,[[-45,-21],[-22,-41],[24,-41],[46,-21],[-1,-21],[-22,-36]],"#b6ccc6");
  path(c,[[-45,-21],[-22,-41],[24,-41],[46,-21],[-1,-21],[-22,-39]],"#fff4d7",3);
  c.fillStyle="#2e3533"; c.fillRect(-27,-16,11,16);
  for(const [cx,cy] of [[-22,-25],[10,-12],[29,-12]]) {
    glow(c,cx,cy,14,"#ffad45a1");
    c.fillStyle="#ffe39d"; c.fillRect(cx-4,cy-4,8,8);
    c.fillStyle="#915d39"; c.fillRect(cx-.5,cy-4,1,8); c.fillRect(cx-4,cy,8,.7);
  }
  c.restore();
}

// The edges share the same snow curve. Trees crossing the seam are painted
// on both ends of the strip, avoiding a jump when the camera wraps around.
function woodland({w,h,ratio,stacked},near) {
  const canvas=document.createElement("canvas");
  const top=.39*h, height=.40*h;
  const pixels=Math.round(w*ratio);
  canvas.width=pixels*2; canvas.height=Math.round(height*ratio);
  const c=canvas.getContext("2d");
  c.setTransform(pixels/w,0,0,canvas.height/height,0,-top*canvas.height/height);
  const rand=random(near?425:681);
  const base=x=>h*((near ? .738:.695)+.009*sin(tau*x/w)+.005*sin(3*tau*x/w));
  const size=min(w,h)*(near ? .15:.106);
  for(let x=0;x<w;x+=size*(.072+.16*rand())) {
    const tall=size*(.39+.73*rand())*(1+.22*cos(tau*x/w));
    for(const px of [x-w,x,x+w]) if(px>=-size*.4 && px<=w+size*.4) {
      spruce(c,px,base(x)+1,tall,x*317,near);
    }
  }
  const houseX=w*(stacked ? .845 : .755);
  const house={x:houseX,y:base(houseX),scale:min(w/680,h/515)};
  if(near) {
    cabin(c,house.x,house.y,house.scale);
    const treeX=w*(stacked ? .145 : .9);
    spruce(c,treeX,base(treeX)+1,min(h*.245,w*.2),913,true,true);
  }
  const crest=Array.from({length:101},(_,i)=>[w*i/100,base(w*i/100)]);
  // Hide the far strip's lower edge entirely beneath the near snowbank.
  const edge=(near ? .79 : .764)*h;
  path(c,[...crest,[w,edge],[0,edge]],near ?
    gradient(c,h*.73,h,[[0,"#f6f4ec"],[1,"#d6e7e5"]]) : "#a3bdb9");
  path(c,crest,near?"#fff9e7":"#d3e0d2",1.5);
  // One continuous source rectangle avoids a subpixel seam as the camera pans.
  c.resetTransform();
  c.clearRect(pixels,0,pixels,canvas.height);
  c.drawImage(canvas,0,0,pixels,canvas.height,pixels,0,pixels,canvas.height);
  return {canvas,top,height,house:near ? house : null,rate:near ? .041:.015};
}

function passWoodland(c,band,w,travel,time) {
  const {canvas,top,height,rate,house}=band;
  const shift=wrap(travel*rate,w);
  const pixels=canvas.width/2;
  c.drawImage(canvas,shift/w*pixels,0,pixels,canvas.height,0,top,w,height);
  if(!house) return;
  for(const x of [-shift,w-shift]) {
    c.save(); c.translate(x+house.x,house.y); c.scale(house.scale,house.scale);
    for(let i=0;i<9;i++) {
      const u=wrap(time*.24+i/9,1);
      c.globalAlpha=.18*sin(u*Math.PI);
      dot(c,12-17*u+2*sin(5*u+time),-47-31*u,1.7+4*u,"#fff5e3");
    }
    c.restore();
  }
}

// Local coordinates point along the line of flight. Only the legs, reins,
// hat tip and glints move independently of each figure on the team.
const deerBody=new Path2D("M-12-4Q-7-7 3-5Q8-6 11-14L15-14Q14-8 11-2Q10 3 4 3Q-3 5-10 3Q-16 1-12-4M10-15L8-20L14-17Q18-18 20-14L25-12Q25-9 21-9L15-11L11-10ZM-12-2Q-20-3-18-8L-11-5Z");
const antlers=new Path2D("M14-15Q15-19 9-21Q5-22 4-26M10-21L9-26M13-19L14-24M16-16Q20-20 18-25M18-20L22-23");
const sleighHull=new Path2D("M-36-12Q-26-14-23-7Q1-3 20-7L28-13Q33-15 33-10Q28-10 26-4L19 6H-22Q-30 4-30-4Z");
const runner=new Path2D("M-34 11H20Q32 11 34 2M-16 6L-22 11M11 6L16 11");
function reindeer(c,t,lead,glint) {
  c.save(); c.lineCap="round"; c.lineJoin="round";
  for(const side of [-1,1]) {
    for(const front of [-1,1]) {
      const swing=sin(t+side*1.3+front*.8), fold=cos(t+side*1.3+front*.8);
      const knee=front*9+4*swing, end=front*(9+5*fold)+9*swing;
      path(c,[[front*8,0],[knee,7-2*fold],[end,11+2*fold],[end+2,11+2*fold]],
        side<0?"#593f37":"#362c2c",side<0?1.9:2.3);
    }
  }
  c.fillStyle="#392e2e"; c.fill(deerBody);
  c.strokeStyle=glint?"#ffce69":"#51372f"; c.lineWidth=1.38; c.stroke(antlers);
  path(c,[[8,-9],[13,-6]],"#efc670",1.7);
  dot(c,17,-14,1,"#ffe9ab");
  if(lead) {
    glow(c,25,-11,6,"#ff744a85");
    dot(c,25,-11,2.2,"#fb5333");
  }
  c.restore();
}
function sleigh(c,t,glint) {
  c.save(); c.lineJoin="round"; c.lineCap="round";
  // Gift sack and the driver's coat, face, beard, cap and raised mitten.
  dot(c,-18,-12,10,"#87452f");
  path(c,[[-21,-19],[-24,-25],[-17,-23],[-13,-26],[-15,-18]],"#a35337");
  path(c,[[-9,-6],[-8,-17],[0,-21],[10,-14],[9,-5]],"#ba342c");
  dot(c,1,-21,6,"#ffc789");
  path(c,[[-4,-21],[3,-19],[8,-21],[7,-15],[3,-11],[-2,-15]],"#fff3d8");
  path(c,[[-6,-24],[-3,-30],[-8,-31],[-13,-28+sin(t)*1.5],[-10,-34],[-3,-34],[4,-31],[7,-24]],"#c9342c");
  dot(c,-13,-28+sin(t)*1.5,2.5,"#fff7e7");
  path(c,[[-6,-24],[6,-24]],"#fff4dc",2.6);
  dot(c,4,-22,.83,"#322830");
  path(c,[[2,-10],[10,-10],[16,-15]],"#d34931",5);
  dot(c,17,-16,2.5,"#442f2c");
  c.fillStyle="#8b2531"; c.fill(sleighHull);
  c.strokeStyle="#e9b854"; c.lineWidth=1.3; c.stroke(sleighHull);
  c.strokeStyle=glint?"#fff4a3":"#edbc62"; c.lineWidth=2.1; c.stroke(runner);
  c.restore();
}

function flight(c,{flightScale,moon,right,stacked},time) {
  const phase=wrap(time-1.7,18)/6;
  if(phase>1) return;
  const team=stacked ? 2 : 3, s=flightScale, span=75+team*57, t=time*7;
  const front=(right+s*span)*phase;
  const y=x=>moon.y+s*(4*sin((x-moon.x)/right*8)+1.8*sin(time*2+x/right*6));
  const light=x=>Math.abs(x-moon.x)<moon.r;
  const alpha=x=>max(0,min(1,(right-x)/(24*s)));
  c.save();
  // Fade each figure before it reaches the radiograph; nothing crosses its edge.
  c.beginPath(); c.rect(0,0,right,moon.y+45*s); c.clip();
  const tail=front-s*(team*57+33);
  c.globalAlpha=alpha(tail+37*s);
  for(let i=0;i<18;i++) {
    const u=wrap(time*.82+i*.089,1);
    const x=tail-s*(30+u*67);
    dot(c,x,y(x)+s*(8+sin(19*i)*u*12),s*(1-u)*1.45,"#ffde87");
  }
  let lastX=tail+17*s, lastY=y(tail)-16*s;
  for(let i=team-1;i>=0;i--) {
    const x=front-(26+i*57)*s, dy=y(x)+2*s*sin(t+i*1.9);
    c.globalAlpha=alpha(x+13*s);
    c.strokeStyle="#f6c26f"; c.lineWidth=max(.7,s*.85);
    c.beginPath(); c.moveTo(lastX,lastY);
    c.quadraticCurveTo((lastX+x)/2,dy+4*s,x+11*s,dy-7*s); c.stroke();
    lastX=x+11*s; lastY=dy-7*s;
    c.globalAlpha=alpha(x+26*s);
    c.save(); c.translate(x,dy); c.scale(s,s);
    reindeer(c,t+i*1.9,i===0,light(x+12*s)); c.restore();
  }
  c.globalAlpha=alpha(tail+36*s);
  c.translate(tail,y(tail)); c.scale(s,s); c.rotate(.034*sin(time*2));
  sleigh(c,t,light(tail));
  c.restore();
}

function hurdle(c,x,near) {
  c.save(); c.translate(x,0);
  if(!near) {
    path(c,[[-35,-10],[36,11],[26,12],[-46,-9]],"#4564653a");
    path(c,[[-45,-61],[42,-44]],"#1b3435",7);
    path(c,[[-45,-65],[42,-48]],"#e4ede9",2.4);
  }
  const px=near?30:-30, top=near?-65:-77;
  c.fillStyle="#1b3435"; c.fillRect(px-4,top,8,near?76:68);
  c.fillStyle="#526c6a"; c.fillRect(px-4,top,1.4,near?76:68);
  path(c,[[px-6,top+1],[px-4,top-2],[px+1,top-3],[px+6,top],[px+5,top+2]],"#e4ede9");
  c.restore();
}

// Ballistic powder bursts in world space. Calculate particle ages directly
// so backgrounding the tab, seeking and resizing can't leave stale snow.
function powder(c,tick,jumpStart) {
  for(const [i,[plant,hold,start]] of contacts.entries()) {
    const phase=(plant+hold)/12;
    const dt=wrap(tick-phase,1), launch=tick-dt-jumpStart;
    if((launch>0 && launch<1 && i%2===1) || (launch>1 && launch<1.6 && i%2===0)) continue;
    scatter(c,start-stride*hold/12,dt,15,28,i*9+78);
  }
  // The first forefoot to receive the horse's weight throws the largest fan.
  const since=tick-jumpStart-landing;
  if(since>=0 && since<.54) scatter(c,contacts[1][2],since,34,52,844);
}

function scatter(c,x,dt,count,height,seed) {
  const rand=random(seed);
  for(let i=0;i<count;i++){
    const speed=rand(),life=.18+.32*speed;
    const dx=x-(stride+rand()*107)*dt+rand()*8;
    const size=.9+rand()*2.8;
    if(dt>=life) continue;
    const u=dt/life;
    const dy=-4*u*(1-u)*(3+speed*height);
    dot(c,dx,dy,size*(1-u),"#f8ffffd4");
  }
}

function snowfall(c,w,h,s,tick) {
  const rand=random(448);
  c.save();
  for(let i=0;i<72;i++) {
    const k=rand(), speed=.35+k*k;
    const x=wrap(w*rand()-tick*12*speed*s+sin(tick*.88+i)*6*s,w+12)-6;
    const y=wrap(h*rand()+tick*21*speed*s,h+12)-6;
    c.globalAlpha=.23+rand()*.54;
    dot(c,x,y,.36+min(1.4,s)*k*k,"#e4ede9");
  }
  c.restore();
}

// The planted foot, its print and its spray all refer to the same point
// on the moving track. Draw the spray first to keep the legs readable.
function track(c,tick,jumpStart,width) {
  const rand=random(133), distance=tick*stride;
  for(let i=0;i<82;i++) {
    const x=wrap(rand()*(width+42)-distance,width+42)-width*.5-42;
    c.fillStyle=i%3?"#ffffffa1":"#83a4a144";
    c.fillRect(x,rand()*71-36,4+rand()*32,.55+rand()*.77);
  }
  for(const [i,[plant,hold,start]] of contacts.entries()) {
    const age=wrap(tick-(plant+hold)/12,1), launch=tick-age-jumpStart;
    if((i%2===1 && launch>0 && launch<1) || (i%2===0 && launch>1 && launch<1.6)) continue;
    const x=start-stride*hold/12-stride*age;
    c.save(); c.translate(x,i<2?-3:0);
    c.globalAlpha=.42*(1-age);
    path(c,[[-6,-1],[-3,1],[5,1],[8,-1]],"#6b949b",1.8);
    path(c,[[-4,3],[6,3]],"#ffffff",1);
    c.restore();
    puff(c,x,age,7,16,i*78,i<2?-3:0);
  }
  const since=tick-jumpStart-landing;
  if(since>=0) puff(c,contacts[1][2]-stride*since,since,14,27,844,-3);
}
function puff(c,x,age,n,height,seed,plane) {
  if(age>.45) return;
  const rand=random(seed);
  for(let i=0;i<n;i++){
    const u=age/(.18+.27*rand()), dx=(rand()-.72)*age*132, dy=height*(.2+.8*rand());
    const radius=.75+rand()*1.45;
    if(u<1) dot(c,x+dx,plane-4*u*(1-u)*dy,radius*(1-u),"#fffefaad");
  }
}

function frame(c,scene,tick,jumpStart,time) {
  const {w,h,s,center,ground,far,near}=scene;
  const dx=s*(6*sin(tick*.91)+2.5*sin(tick*.37)), dy=s*1.7*sin(tick*.93);
  const travel=tick*stride*s-dx;
  flight(c,scene,time);
  passWoodland(c,far,w,travel,time);
  passWoodland(c,near,w,travel,time);
  c.save();
  c.translate(center+dx,ground+dy);
  c.scale(s,s);
  track(c,tick,jumpStart,w*1.3/s);
  const x=(jumpStart+crossing-tick)*stride;
  const visible=x> -center/s-60 && x<(w-center)/s+60;
  if(visible) hurdle(c,x,false);
  drawHorse(c,tick,jumpStart,"nordic");
  if(visible) hurdle(c,x,true);
  c.restore();
  snowfall(c,w,h,s,time);
}

// Reserve a clear lane for the flying team and keep the full height of the
// snow rail below the preview. The horse may run under the preview only if
// its airborne ears also fit beneath it. Coordinates here are CSS pixels.
function layout(host,w,h,ratio) {
  const film=host.parentElement, bounds=host.getBoundingClientRect();
  const title=film.querySelector(".cover-title")?.getBoundingClientRect();
  const plate=film.querySelector(".login-cross-film")?.getBoundingClientRect();
  const top=title ? title.bottom-bounds.top : 0;
  const right=plate?.width ? plate.left-bounds.left : w;
  const bottom=plate?.width ? plate.bottom-bounds.top : 0;
  const stacked=matchMedia("(max-width:840px)").matches;
  const ground=h*(stacked ? .84 : .875), center=w*(w>=640 ? .42 : .40);
  const airspace=stacked?46:76;
  const s=max(.1,min(.00129*w,(ground-top-airspace)/276,(ground-bottom-12)/82,
    max((ground-bottom-8)/276,(right-center-10)/205)));
  const ceiling=ground-276*s;
  const flightScale=min(w/550,h/578,(ceiling-top-8)/68);
  const r=min(w*.060,h*.069,(right-w*.43)*.34);
  const moon={x:min(w*.57,right-r-14),
    y:min(ceiling-23*flightScale-4,max(h*.273,top+45*flightScale+4)),r};
  const scene={w,h,s,ratio,ground,center,moon,flightScale,right:right-6,stacked};
  scene.far=woodland(scene,false);
  scene.near=woodland(scene,true);
  return scene;
}

// Only the login cover owns a clock. The background sits on a separate
// canvas so the large gradients and forest never enter the frame loop.
export function mountRide(host) {
  const root=host.shadowRoot, film=host.parentElement;
  const sky=document.createElement("canvas"), horse=document.createElement("canvas");
  const bg=sky.getContext("2d"), c=horse.getContext("2d");
  if(!bg || !c) return null;
  horse.dataset.horse="";
  const jump=document.createElement("button");
  jump.type="button";
  jump.className="jump-trigger";
  jump.setAttribute("aria-label","让马跃过雪栏");
  jump.innerHTML='<span><svg aria-hidden="true" viewBox="0 0 24 16"><path d="M1 13Q10-8 22 10M16 9l6 1-1-6M9 15v-4h5v4"/></svg>跃过雪栏</span>';
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  let scene,request=0,last=null,time=0,jumpStart=3,tick=.2;
  let onScreen=true,queued=false;
  const paused=()=>host.hasAttribute("still") || reduced.matches || !onScreen;
  function paint() {
    if(!scene) return;
    c.clearRect(0,0,scene.w,scene.h);
    frame(c,scene,tick,jumpStart,time);
  }
  function resize(w,h) {
    if(!w || !h) return;
    const ratio=min(window.devicePixelRatio || 1,2);
    scene=layout(host,w,h,ratio);
    for(const ctx of [bg,c]) {
      ctx.canvas.width=Math.round(w*ratio);
      ctx.canvas.height=Math.round(h*ratio);
      ctx.setTransform(ctx.canvas.width/w,0,0,ctx.canvas.height/h,0,0);
    }
    backdrop(bg,scene);
    paint();
  }
  function nextApproach() {
    const lead=max(.04,((scene.w-scene.center)/scene.s+60)/stride-crossing);
    return Math.ceil(tick+lead);
  }
  function advance(now) {
    if(last!==null) {
      const dt=min(50,now-last);
      time+=dt/1000;
      const speed=1-.06*Math.exp(-(((tick-jumpStart-crossing)/.38)**2));
      tick+=dt*speed/650;
    }
    last=now;
    if(tick>=jumpStart+2) {
      jumpStart=queued ? nextApproach() : jumpStart+11;
      queued=false;
    }
    paint();
    request=requestAnimationFrame(advance);
  }
  function sync() {
    cancelAnimationFrame(request);
    last=null;
    jump.hidden=host.hasAttribute("still") || reduced.matches;
    if(!paused()) request=requestAnimationFrame(advance);
  }
  jump.addEventListener("click",()=>{
    // Start on the next hind-foot plant with space for the rail to enter.
    if(!scene) return;
    const next=nextApproach();
    if(next<=jumpStart) jumpStart=next;
    else queued=true;
  });
  const visible=new IntersectionObserver(([entry])=>{
    onScreen=entry.isIntersecting;
    sync();
  });
  resize(host.clientWidth,host.clientHeight);
  root.innerHTML="<style>:host{display:block;overflow:hidden;pointer-events:none}canvas{position:absolute;inset:0;width:100%;height:100%}</style>";
  root.append(sky,horse);
  film.append(jump);
  visible.observe(host);
  reduced.addEventListener("change",sync);
  sync();
  return {resize,sync,destroy(){
    visible.disconnect();
    reduced.removeEventListener("change",sync);
    cancelAnimationFrame(request);
    jump.remove();
  }};
}

// The upload scene has a fixed camera. Give the horse the same stride
// length as the cover, so the planted hooves stay still on the snow.
export function mountMeadow(host) {
  const root=host.shadowRoot;
  const horse=document.createElement("canvas");
  const ctx=horse.getContext("2d");
  if(!ctx) return null;
  horse.dataset.meadow="";
  horse.style.cssText="position:absolute;inset:auto 0 0;width:100%;height:40%";
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  let w=0,h=0,scale=0,tick=.21,last=null,request=0,visible=false;
  function paint() {
    ctx.clearRect(0,0,w,h);
    const travel=stride*scale, span=w+442*scale;
    const distance=wrap((tick-.21)*travel+w*.26+205*scale,span);
    ctx.save();
    ctx.translate(distance-205*scale,h*.81);
    ctx.scale(scale,scale);
    drawHorse(ctx,tick,Infinity);
    powder(ctx,tick,Infinity);
    ctx.restore();
  }
  function advance(now) {
    if(last!==null) tick+=min(60,now-last)/685;
    last=now;
    paint();
    request=requestAnimationFrame(advance);
  }
  function sync() {
    cancelAnimationFrame(request);last=null;
    if(reduced.matches) {
      tick=.21;
      if(w) paint();
    } else if(visible && !host.hasAttribute("still")) request=requestAnimationFrame(advance);
  }
  function resize(width,height) {
    if(!width || !height) return;
    w=width; h=height*.4;
    scale=min(height/754,width/835);
    const ratio=min(window.devicePixelRatio || 1,2);
    horse.width=Math.round(w*ratio);
    horse.height=Math.round(h*ratio);
    ctx.setTransform(horse.width/w,0,0,horse.height/h,0,0);
    root.querySelector("[data-standing]")?.setAttribute("display","none");
    root.append(horse);
    paint();
  }
  const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync();});
  observer.observe(host);
  reduced.addEventListener("change",sync);
  resize(host.clientWidth,host.clientHeight);
  return {resize,sync,destroy(){
    observer.disconnect();
    reduced.removeEventListener("change",sync);
    cancelAnimationFrame(request);
    horse.remove();
  }};
}
