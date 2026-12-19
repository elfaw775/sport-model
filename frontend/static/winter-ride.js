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
// The still layers are painted once at screen resolution. Open a band of
// moonlit air behind the horse so the dark legs read against the hills.
function backdrop(c,w,h,ground) {
  c.fillStyle=gradient(c,0,ground,[[0,"#071516"],[.42,"#0b2020"],[.8,"#193433"],[1,"#254441"]]);
  c.fillRect(0,0,w,h);
  glow(c,w*.43,h*.52,min(w,h)*.52,"#a3d0cb34");
  const rand=random(3291);
  for(let i=0;i<38;i++) dot(c,w*rand(),h*rand()*.54,.24+.55*rand(),"#d1e7e395");
  c.fillStyle=gradient(c,ground*.34,ground,[[0,"#93baba00"],[.67,"#93baba56"],[1,"#93baba05"]]);
  c.fillRect(0,ground*.34,w,ground*.66);
  const ridge=[[0,.64],[.075,.60],[.14,.63],[.19,.60],[.27,.66],[.33,.645],
    [.39,.67],[.54,.575],[.59,.596],[.69,.54],[.81,.64],[.95,.61],[1,.62]];
  const peaks=ridge.map(([x,y])=>[x*w,y*h]);
  path(c,[...peaks,[w,h],[0,h]],"#30514f");
  for(let i=1;i<peaks.length-1;i++) {
    const [x,y]=peaks[i], [l,a]=peaks[i-1], [r,b]=peaks[i+1];
    if(a>y && b>y) path(c,[[l,a],[x,y],[r,b],[x+(r-x)*.4,y+(b-y)*.53],
      [x+(r-x)*.15,y+(b-y)*.34],[x,y+h*.004]],"#8baaa74d");
  }
}

// Broken, tapering boughs are silhouetted in three passes receding into mist.
function forest(c,w,h,ground) {
  const rand=random(408);
  for(const [depth,tint] of ["#254441","#1d3937","#173031"].entries()) {
    const base=h*(.715+.071*depth), size=min(w,h)*(.078+.031*depth);
    const foot=x=>base+h*(.023*sin(x/w*9-depth*2)-.012*cos(x/w*18+depth));
    const slope=[];
    for(let i=0;i<=60;i++) slope.push([w*i/60,foot(w*i/60)-size*.056]);
    path(c,[...slope,[w,h],[0,h]],tint);
    c.fillStyle=tint;
    for(let x=-size*.15;x<w+size*.15;x+=size*(.044+.128*rand())) {
      const y=foot(x), height=size*(.38+rand()**2*.83)*(1+.55*cos(x/w*9));
      c.beginPath();
      c.moveTo(x,y-height);
      for(const side of [-1,1]) {
        for(let j=1;j<=9;j++){
          const dy=height*j/10, dx=side*dy*(.13+rand()*.085);
          c.lineTo(x+dx*.44,y-height+dy*.84);
          c.lineTo(x+dx,y-height+dy);
          c.lineTo(x+dx*.44,y-height+dy*.98);
        }
        c.lineTo(x,y);
        c.lineTo(x,y-height);
      }
      c.fill();
    }
    const mist=gradient(c,base-size*.82,ground,[[0,"#99c2be00"],[.72,"#99c2be2a"],[1,"#99c2be10"]]);
    c.fillStyle=mist; c.fillRect(0,base-size*.82,w,ground);
  }
}

function lodge(c,w,ground,s) {
  c.save(); c.translate(w*.115,ground*.93); c.scale(s,s);
  path(c,[[-14,-10],[-14,0],[16,0],[16,-10],[-5,-18]],"#112425");
  path(c,[[4,-13],[4,-19],[7,-19],[7,-12]],"#112425");
  path(c,[[-16,-9],[-6,-19],[8,-19],[19,-9],[3,-9],[-6,-17]],"#7d9895");
  path(c,[[-16,-9],[-6,-19],[8,-19],[19,-9]],"#c5d8d6",.75);
  glow(c,-6,-6,13,"#e8c37c69");
  c.fillStyle="#e8c37c";
  c.fillRect(-8,-8,4,4);
  c.restore();
}
function smoke(c,w,ground,s,tick) {
  c.save(); c.translate(w*.115,ground*.93); c.scale(s,s);
  for(let i=0;i<7;i++) {
    const u=wrap(tick*.18+i/7,1);
    c.globalAlpha=.11*sin(u*Math.PI);
    dot(c,5-12*u+2*sin(5*u+tick),-19-25*u,1.2+3*u,"#d1e3e2");
  }
  c.restore();
}
function snowbank(c,w,h,ground) {
  // The horizontal end of this curve lines up with the radiograph's edge.
  const crest=new Path2D();
  crest.moveTo(0,ground+3);
  crest.quadraticCurveTo(.23*w,ground-4,.62*w,ground);
  crest.lineTo(w,ground);
  const slope=new Path2D(crest);
  slope.lineTo(w,h); slope.lineTo(0,h);
  c.fillStyle=gradient(c,ground,h,[[0,"#e4ede9"],[1,"#c9d7d6"]]);
  c.fill(slope);
  c.strokeStyle="#f4faf7"; c.lineWidth=1.4; c.stroke(crest);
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
function frame(c,w,h,s,tick,jumpStart,center,ground) {
  smoke(c,w,ground,s,tick);
  c.save();
  c.translate(center,ground);
  c.scale(s,s);
  // Small streaks of snow travel at the same speed as the planted hooves.
  const rand=random(133), width=w/s;
  for(let i=0;i<42;i++) {
    const x=wrap(rand()*(width+24)-tick*stride,width+24)-center/s-24;
    c.fillStyle=i%3?"#ffffff78":"#809e9b3d";
    c.fillRect(x,rand()*23,4+rand()*16,.65);
  }
  const x=(jumpStart+crossing-tick)*stride;
  const visible=x> -center/s-50 && x<(w-center)/s+50;
  if(visible) hurdle(c,x,false);
  drawHorse(c,tick,jumpStart,"nordic");
  powder(c,tick,jumpStart);
  if(visible) hurdle(c,x,true);
  c.restore();
  snowfall(c,w,h,s,tick);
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
  let w=0,h=0,s=1,center=0,ground=0,request=0,last=null,jumpStart=4,tick=jumpStart+crossing;
  let onScreen=true,queued=false;
  const paused=()=>host.hasAttribute("still") || reduced.matches || !onScreen;
  function paint() {
    c.clearRect(0,0,w,h);
    frame(c,w,h,s,tick,jumpStart,center,ground);
  }
  function resize(width,height) {
    if(!width || !height) return;
    w=width; h=height;
    const bounds=host.getBoundingClientRect();
    const title=film.querySelector(".cover-title")?.getBoundingClientRect();
    const plate=film.querySelector(".login-cross-film")?.getBoundingClientRect();
    center=w*(w>=640 ? .36 : .32);
    ground=h*(w>=640 ? .855 : .88);
    const top=title ? title.bottom-bounds.top : 0;
    const right=plate?.width ? plate.left-bounds.left : w;
    // Fit the entire airborne horse, including the tips of the mane and tail.
    s=max(.1,min((center-8)/211,(right-center-9)/205,(ground-top-8)/310));
    const ratio=min(window.devicePixelRatio || 1,2);
    for(const ctx of [bg,c]) {
      ctx.canvas.width=Math.round(w*ratio);
      ctx.canvas.height=Math.round(h*ratio);
      ctx.setTransform(ctx.canvas.width/w,0,0,ctx.canvas.height/h,0,0);
    }
    backdrop(bg,w,h,ground);
    forest(bg,w,h,ground);
    lodge(bg,w,ground,s);
    snowbank(bg,w,h,ground);
    paint();
  }
  function advance(now) {
    if(last!==null) {
      // Distance drives both the limbs and the snow, even on high-refresh
      // displays. Ease the pace a little on the approach and in suspension.
      const speed=1+.045*sin(.93*tick)-.52*Math.exp(-(((tick-jumpStart-crossing)/.39)**2));
      tick+=min(50,now-last)*speed/790;
    }
    last=now;
    if(tick>jumpStart+max(1.84,crossing+(center/s+60)/stride)){
      jumpStart=queued?Math.ceil(tick+.25):Math.floor(tick)+13;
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
    const lead=max(.04,((w-center)/s+60)/stride-crossing);
    if(jumpStart-tick>lead) jumpStart=Math.ceil(tick+lead);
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
