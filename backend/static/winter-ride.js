import { drawHorse, stride } from "./winter-horse.js";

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
function star(c,x,y,r,color) {
  path(c,[[x,y-r],[x+.17*r,y-.18*r],[x+r*.75,y],[x+.17*r,y+.18*r],
    [x,y+r],[x-.17*r,y+.18*r],[x-r*.75,y],[x-.17*r,y-.18*r]],color);
}

function fir(c,x,y,size,seed,festive=false) {
  const rand=random(seed);
  c.save(); c.translate(x,y); c.scale(size/200,size/200);
  c.fillStyle="#203d40"; c.fillRect(-4,-78,8,78);
  for(let i=0;i<11;i++) {
    const top=-198+i*14, end=top+29+i*1.25, radius=9+4.4*i;
    for(const s of [-1,1]) {
      const w=s*radius*(.91+rand()*.25);
      const tips=[[0,top],[w*.46,top+16],[w*.39,top+15],[w*.73,end-6],[w,end-1],
        [w*.81,end-1],[w*.94,end+5],[w*.51,end+2],[w*.57,end+6],[0,end]];
      path(c,tips,s===1?"#0c3738":"#104749");
      path(c,[...tips.slice(0,5),[w*.65,end-4],[w*.68,end-2],[w*.18,end-11],[0,end-9]],s===1?"#82aeb0":"#c6dedd");
      path(c,[[0,top],[w*.46,top+16],[w*.39,top+15],[w*.73,end-6],[w,end-1],[w*.73,end-4],[0,top+6]],"#fff7de");
      if(festive && i>1) {
        const bx=w*(.49+rand()*.34), by=end-5;
        dot(c,bx,by,2.9,"#c64532"); dot(c,bx-.8,by-1,.85,"#ffd899");
      }
    }
  }
  if(festive) {
    for(let i=0;i<6;i++) {
      const radius=11+i*7.7, y=-166+i*28;
      const lights=Array.from({length:i+5},(_,j)=>{
        const t=j/(i+4);
        return [radius*(2*t-1),y+(7+i)*sin(t*Math.PI)-t*5];
      });
      path(c,lights,"#bb803b",.85);
      for (const [x,y] of lights) {
        glow(c,x,y,10,"#ffaf3699"); dot(c,x,y,1.68,"#ffecad");
      }
    }
    glow(c,0,-198,29,"#ffb646da");
    path(c,Array.from({length:10},(_,i)=>{
      const r=(i%2?4.6:10.8);return [sin(i*tau/10)*r,-198-cos(i*tau/10)*r];
    }),"#ffe6a2");
  }
  c.restore();
}

function chalet(c,x,y,s) {
  c.save(); c.translate(x,y); c.scale(s,s);
  c.fillStyle="#803e29"; c.fillRect(0,-35,99,35);
  c.fillStyle="#502f28"; c.fillRect(42,-34,57,34);
  for(let j=-29;j<0;j+=6){c.fillStyle="#46272775"; c.fillRect(0,j,99,1.8);}
  path(c,[[0,-35],[21,-57],[43,-35]],"#7d412e");
  path(c,[[21,-55],[77,-55],[105,-31],[43,-31]],"#67939b");
  path(c,[[-4,-31],[21,-55],[79,-55],[105,-32],[43,-32],[21,-55]],"#fff4d9",5.3);
  c.fillStyle="#683a31"; c.fillRect(68,-65,8,19);
  c.fillStyle="#fdebd1"; c.fillRect(66,-67,12,4);
  c.fillStyle="#361f20"; c.fillRect(13,-26,15,26);
  for(const [x,y,s] of [[21,-40,6],[58,-18,12],[81,-18,12]]) {
    glow(c,x,y,20,"#ff9a2cbd"); c.fillStyle="#ffce74"; c.fillRect(x-s/2,y-s/2,s,s);
    if(s>8) {
      path(c,[[x,y-s/2],[x,y+s/2]],"#804326",1.25);
      path(c,[[x-s/2,y],[x+s/2,y]],"#804326",1.25);
    }
  }
  for(let i=0;i<18;i++) {
    const x=-4+i*6,y=-28+min(0,Math.abs(x-21)-24);
    glow(c,x,y,5,"#ff9c50aa"); dot(c,x,y,1.35,"#ffdc8e");
  }
  c.restore();
}

// The sky, mountains, cottage and illuminated fir are painted only on resize.
// Nearer layers scroll at different depths below the fixed type.
function backdrop(c,w,h,s) {
  const rand=random(2212), moonX=w*.798,moonY=h*.209,r=32*s;
  c.fillStyle=gradient(c,0,h,[[0,"#092630"],[.3,"#11444f"],[.52,"#599098"],[.68,"#ffc995"],[1,"#a7c8c8"]]);
  c.fillRect(0,0,w,h);
  for(let i=0;i<105;i++) {
    const x=rand()*w, y=rand()*h*.54;
    dot(c,x,y,(.22+rand()*.86)*s,"#edfaff9c");
  }
  // Layered translucent ribbons of aurora.
  for(let j=0;j<30;j++) {
    const arc=Array.from({length:45},(_,i)=>{
      const u=i/44;
      return [u*w,h*(.36+.057*cos(u*8-2)+.053*sin(u*13+2)-.21*u-j*.005)];
    });
    path(c,[...arc,[w,0],[0,0]],gradient(c,0,h*.38,[[0,"#41bfa000"],[.6,"#54efbe06"],[1,"#4dd5b900"]]));
  }
  glow(c,moonX,moonY,r*4,"#ffe2977c"); glow(c,moonX,moonY,r*1.7,"#ffd38893");
  dot(c,moonX,moonY,r,"#fff2c6");
  for(let i=0;i<18;i++){
    const t=rand()*tau, d=rand()*.78*r;
    dot(c,moonX+d*cos(t),moonY+d*sin(t),r*(.03+.113*rand()),"#e9b97626");
  }
  // Hand-cut facets and descending runs of snow along the ridgeline.
  for(let i=-1;i<=5;i++){
    const x=w*(.093+.214*i),y=h*(.437+.057*cos(i*3.5));
    const a=.239*w,b=.193*h;
    const shape=[[x-a,y+b],[x-a*.4,y+b*.38],[x-a*.3,y+b*.39],[x,y],
      [x+a*.18,y+b*.18],[x+a*.24,y+b*.16],[x+a,y+b]];
    path(c,shape,"#426e79");
    path(c,[shape[0],shape[1],shape[2],shape[3],[x-a*.14,y+b*.47],[x-a*.08,y+b*.4],[x-a*.19,y+b]],"#649199");
    path(c,[shape[1],shape[2],shape[3],shape[4],shape[5],[x+a*.46,y+b*.4],
      [x+a*.22,y+b*.27],[x+a*.17,y+b*.34],[x,y+b*.08],[x-a*.15,y+b*.39],[x-a*.18,y+b*.29],[x-a*.33,y+b*.46]],"#b7d4d1");
  }
  c.fillStyle=gradient(c,h*.42,h*.69,[[0,"#c3e4da00"],[.79,"#96babb"],[1,"#d5e4db"]]);
  c.fillRect(0,h*.42,w,h*.29);
  for(let j=0;j<3;j++) {
    const color=["#577f88","#365f6b","#234e57"][j];
    for(let i=0;i<145;i++){
      const x=i*w/142, y=h*(.604+j*.034+.018*sin(i*.077+j*4));
      const size=(8+rand()*23+j*9)*s;
      path(c,[[x-size*.29,y+10*s],[x,y-size],[x+size*.29,y+10*s]],color);
    }
  }
  c.fillStyle=gradient(c,h*.63,h,[[0,"#dae8de"],[.52,"#8db3ba"],[1,"#d2e3df"]]);
  c.beginPath(); c.moveTo(0,h*.646);c.quadraticCurveTo(.39*w,h*.75,w,h*.618);
  c.lineTo(w,h); c.lineTo(0,h); c.fill();
  fir(c,.042*w,.69*h,131*s,853);
  fir(c,.103*w,.68*h,85*s,993);
  chalet(c,.133*w,h*.662,.92*s);
  fir(c,.333*w,.671*h,66*s,157);
  fir(c,.995*w,.705*h,155*s,155);
  fir(c,.883*w,.742*h,196*s,789,true);
  c.fillStyle=gradient(c,h*.717,h,[[0,"#eaf3e9"],[.68,"#abcbd0"],[1,"#edf4e9"]]);
  c.beginPath();c.moveTo(0,h*.749);c.bezierCurveTo(.31*w,h*.674,.49*w,h*.835,w,h*.703);
  c.lineTo(w,h);c.lineTo(0,h);c.fill();
  // Keep the white login copy legible on short and narrow screens.
  const veil=c.createLinearGradient(0,0,.76*w,.48*h);
  veil.addColorStop(0,"#082832b0"); veil.addColorStop(.55,"#092e3970"); veil.addColorStop(1,"#00253500");
  c.fillStyle=veil; c.fillRect(0,0,w,h);
}

function shimmer(c,w,h,s,t) {
  const rand=random(2412);
  c.save();
  for(let i=0;i<15;i++) {
    const x=w*rand(),y=rand()*h*.39;
    c.globalAlpha=.52+.46*sin(t*2+i*4);
    star(c,x,y,(2+rand()*4)*s,"#ffedb1");
  }
  c.globalAlpha=.7+.3*cos(t*3);
  glow(c,w*.883,h*.742-194*s,32*s,"#ffb8456b");
  star(c,w*.883,h*.742-194*s,9*s,"#fff7d1");
  // Stove smoke drifts away from the roof.
  for(let i=0;i<9;i++) {
    const v=wrap(t*.275+i/9,1);
    c.globalAlpha=.13*sin(Math.PI*v);
    dot(c,w*.133+(66-48*v*v+3*sin(v*11))*s,h*.662-(60+58*v)*s,(2+v*11)*s,"#fefff4");
  }
  const p=wrap(t+2.3,9.2)/1.25;
  if(p<1) {
    const x=w*(.94-.5*p), y=h*(.026+.197*p);
    c.globalAlpha=sin(p*Math.PI);
    path(c,[[x,y],[x+w*.17,y-h*.067],[x+1,y+1.6*s]],"#ffdfa582");
    glow(c,x,y,14*s,"#ffdb826d"); star(c,x,y,6*s,"#fff6d3");
  }
  c.restore();
}

function track(c,width,tick) {
  const distance=tick*stride;
  c.fillStyle="#628e97";
  for(const y of [-59,-46]) {
    c.fillRect(-width,y,width*2,3.8);
    c.fillStyle="#fff8e8";c.fillRect(-width,y-1,width*2,1.6);
    c.fillStyle="#628e97";
  }
  for(let x=-width-wrap(distance*.305,88);x<width;x+=88) {
    c.fillStyle="#4f7680"; c.fillRect(x,-65,6,32);
    c.fillStyle="#f7f4e3"; c.fillRect(x-1,-67,8,3);
  }
  const rand=random(133);
  for(let i=0;i<86;i++) {
    const y=rand()*76-34;
    const x=wrap(rand()*2*width-distance*(1+y*.004),2*width)-width;
    c.fillStyle=i%3?"#f8ffffa3":"#55869853";
    c.fillRect(x,y,3+rand()*20,.6+rand());
  }
}
function hurdle(c,x,near) {
  c.save();c.translate(x,0);
  if(!near) {
    path(c,[[-32,-12],[37,8],[31,9],[-50,-11]],"#558a9357");
    c.fillStyle="#864339"; c.fillRect(-35,-77,10,67);
    dot(c,-30,-77,6,"#ffbd67");
    for(const y of [-61,-39]) {
      path(c,[[-30,y],[31,y+18]],"#a53827",9);
      path(c,[[-29,y-3],[31,y+15]],"#ffddba",1.7);
      for(let j=0;j<3;j++) {
        const x=-26+j*21;
        path(c,[[x,y+(x+30)*.29],[x+10,y+(x+40)*.29]],"#fff6d7",9);
      }
    }
  } else {
    c.fillStyle="#a93429";c.fillRect(25,-66,11,77);
    c.fillStyle="#f87347";c.fillRect(26,-64,2.4,73);
    for(const y of [-61,-49,-26,-20,3]) {c.fillStyle="#ffdda0";c.fillRect(24,y,13,3);}
    glow(c,30,-71,20,"#ffd066a8");dot(c,30,-71,7,"#ffbe61");dot(c,28,-74,2.4,"#fffcd6");
    path(c,[[14,12],[30,-4],[48,12]],"#40565a");
    path(c,[[10,12],[20,6],[31,10],[44,7],[51,13]],"#fffbed");
    c.strokeStyle="#1e5545";c.lineWidth=6;c.beginPath();c.arc(30,-39,9,0,tau);c.stroke();
    path(c,[[22,-48],[38,-41],[38,-49],[22,-42]],"#ef4831");
  }
  c.restore();
}

// Ballistic powder bursts in world space. Calculate particle ages directly
// so backgrounding the tab, seeking and resizing can't leave stale snow.
function powder(c,tick,jumpStart) {
  for (const [phase,x] of [[.24,-110],[.39,-110],[.6,17],[.755,17],[.36,113]]) {
    const rand=random(166+phase*1000);
    const dt=wrap(tick-phase,1), launch=tick-dt-jumpStart;
    if(launch>.46 && launch<1.29) continue;
    const landing=Math.abs(launch-1.36)<.01;
    for(let i=0;i<(landing?34:15);i++){
      const speed=rand(),life=.18+.32*speed;
      const dx=x-(stride+rand()*107)*dt+rand()*8;
      const size=.9+rand()*2.8;
      if (dt>=life) continue;
      const u=dt/life;
      const dy=-4*u*(1-u)*(3+speed*(landing?58:28));
      dot(c,dx,dy,size*(1-u),"#f8ffffd4");
    }
  }
}

function snowfall(c,w,h,s,tick) {
  const rand=random(448);
  c.save();
  for(let i=0;i<123;i++) {
    const k=rand(), speed=.4+k*k*1.3;
    const x=wrap(w*rand()-tick*22*speed*s+sin(tick*.88+i)*8*s,w+16)-8;
    const y=wrap(h*rand()+tick*35*speed*s,h+16)-8;
    c.globalAlpha=.28+rand()*.64;
    const radius=(.5+1.8*k*k)*s;
    if (i%21===0) {
      for(let j=0;j<3;j++){
        const a=j*Math.PI/3+tick*.4,dx=cos(a)*4*s,dy=sin(a)*4*s;
        path(c,[[x-dx,y-dy],[x+dx,y+dy]],"#ffffff",1.1*s);
      }
    } else dot(c,x,y,radius,"#ffffff");
  }
  c.restore();
}

function frame(c,w,h,s,tick,jumpStart) {
  shimmer(c,w,h,s,tick);
  c.save();
  c.translate(w*.51,h*.901);
  c.scale(s,s);
  track(c,w*.54/s,tick);
  const x=(jumpStart+.84-tick)*stride, inView=Math.abs(x)<w*.55/s+51;
  if(inView) hurdle(c,x,false);
  drawHorse(c,tick,jumpStart);
  powder(c,tick,jumpStart);
  if(inView) hurdle(c,x,true);
  c.restore();
  snowfall(c,w,h,s,tick);
}

// Only the login cover owns a clock. The background sits on a separate
// canvas so the large gradients and tree lights never enter the frame loop.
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
  let w=0,h=0,s=1,request=0,last=null,tick=.475,jumpStart=4;
  let onScreen=true,queued=false;
  const paused=()=>host.hasAttribute("still") || reduced.matches || !onScreen;
  function paint() {
    c.clearRect(0,0,w,h);
    frame(c,w,h,s,tick,jumpStart);
  }
  function resize(width,height) {
    if(!width || !height) return;
    w=width; h=height;
    const link=film.querySelector(".login-example-link");
    const bottom=link ? link.offsetTop+link.offsetHeight : h*.4;
    // The poll is to the right of the copy. Leave room for the flying
    // scarf and tail under the report link, including in portrait mode.
    // On very narrow phones the link also reaches across the mane.
    const clearance=w<320 ? 275 : 245;
    s=min(w/539,h/479,max(.42,(h*.901-bottom-6)/clearance));
    const ratio=min(window.devicePixelRatio || 1,2);
    for(const ctx of [bg,c]) {
      ctx.canvas.width=Math.round(w*ratio);
      ctx.canvas.height=Math.round(h*ratio);
      ctx.setTransform(ctx.canvas.width/w,0,0,ctx.canvas.height/h,0,0);
    }
    backdrop(bg,w,h,s);
    paint();
  }
  function advance(now) {
    if(last!==null) tick+=min(50,now-last)/960;
    last=now;
    if(tick>jumpStart+.84+(w*.51/s+60)/stride){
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
    const lead=max(.04,(w*.49/s+60)/stride-.84);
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
