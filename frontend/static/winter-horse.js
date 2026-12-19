import { horsePose } from "./winter-gait.js";

const tau=Math.PI*2, {sin,cos,hypot}=Math;
const mix=(a,b,t)=>a+(b-a)*t;
const paths = new Map();
function paint(c,color,d,stroke=0) {
  if (!paths.has(d)) paths.set(d,new Path2D(d));
  const p=paths.get(d);
  if (stroke) { c.strokeStyle=color; c.lineWidth=stroke; c.stroke(p); }
  else { c.fillStyle=color; c.fill(p); }
}
function oval(c,x,y,rx,ry,color,angle=0) {
  c.fillStyle=color;
  c.beginPath(); c.ellipse(x,y,rx,ry,angle,0,tau); c.fill();
}
function shade(c,x,y,u,v,...colors) {
  const g=c.createLinearGradient(x,y,u,v);
  colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color));
  return g;
}
// Tapered outlines follow the bend, with a continuous contour across
// the elbow, carpus and fetlock. No round end caps at the articulations.
function ribbon(c,points,widths,color) {
  const side = direction => points.map(([x,y],i)=>{
    const [l,m]=points[Math.max(0,i-1)], [r,n]=points[Math.min(points.length-1,i+1)];
    const s=widths[i]*direction/Math.max(1,hypot(r-l,n-m));
    return [x+s*(n-m),y-s*(r-l)];
  });
  c.beginPath();
  const edge=side(1);
  for(const line of [edge,side(-1).reverse()]) {
    c.lineTo(...line[0]);
    for(let i=1;i<line.length-1;i++) {
      const [x,y]=line[i], next=line[i+1], prev=line[i-1];
      c.lineTo(mix(x,prev[0],.3),mix(y,prev[1],.3));
      c.quadraticCurveTo(x,y,mix(x,next[0],.3),mix(y,next[1],.3));
    }
    c.lineTo(...line.at(-1));
  }
  c.closePath();c.fillStyle=color;c.fill();
  return edge;
}
function between(a,b,t) {return [mix(a[0],b[0],t),mix(a[1],b[1],t)];}
function leg(c,{near,front,origin,upper,knee,ankle,hoof,rotation},nordic) {
  const dark=nordic ? (near?"#061215":"#0d2224") : (near?"#112936":"#0b1f2b");
  const shin=between(knee,ankle,.53), tendon=between(ankle,hoof,.48);
  const forearm=between(upper,knee,.4), gaskin=between(upper,knee,.8);
  const light=nordic ? (near ? shade(c,...origin,...knee,"#244044","#102528","#061215") : "#0d2224")
    : (near ? shade(c,...origin,...knee,"#476e79","#21414c","#142c39") : "#102935");
  const edge=ribbon(c,[origin,upper,forearm,gaskin,knee,shin,ankle,tendon,hoof],
    [front?16:23,front?10:15,front?8:11,5.3,6.3,3.5,5.1,3.8,4],light);
  // Trace the real contour so the highlight follows the knee and fetlock.
  if(nordic) ribbon(c,edge.slice(2,6),[0,.4,.76,.1],near ? (front ? "#cfe2e0" : "#97b3b4b0") : "#97b3b452");
  if(near) {
    ribbon(c,[forearm,gaskin,knee,shin],[2,.9,1,0],nordic?"#97b3b443":"#71939867");
    ribbon(c,[upper,forearm,gaskin],[4,2.3,.3],nordic?"#04121477":"#0d27344f");
  }
  const sock=near!==front;
  const foot=ribbon(c,[shin,ankle,tendon,hoof],[3.55,5.3,3.85,4.3],dark);
  if(sock && !nordic) ribbon(c,[between(shin,ankle,.15),ankle,tendon,hoof],
    [3.15,4.5,3.28,3.9],near?"#fff0d1":"#91afb6");
  if(nordic && near) ribbon(c,foot,[0,.8,.38,0],front?"#cfe2e0":"#97b3b487");
  c.save(); c.translate(...hoof);c.rotate(rotation);
  paint(c,nordic?"#061215":"#0b1d29","M-4-2 Q0-3 5-2 L9 5 Q6 7-6 6Z");
  paint(c,nordic?"#527070":near?"#ba926d":"#617079","M-5 4L8 3 9 5-6 6Z");
  c.restore();
}

function tail(c,t,breeze,pitch,nordic) {
  c.save(); c.translate(-86,-17); c.rotate(.086*sin(t-.62)-.14*breeze-.68*pitch);
  const flow=(x,i)=>x*(.235+.21*sin(4*x-1.03*t+i*.105))+.16*Math.sin(i*.73)*x*x;
  // Each lock lags the root by its distance down the tail.
  for (let i=0;i<17;i++) {
    const w= i<6 ? 8 : nordic ? .58 : 1.65, len=80+19*sin(i*4.32)+i*.62;
    const y = x=>i*.7+len*flow(x,i)+2*sin(i+t*1.8+x*8);
    c.fillStyle=nordic ? (i<6?"#061215":i%4?"#193033":"#97b3b4ab")
      : (i<6?"#0a202d":["#14303b","#3a5761","#152d38","#678884"][i%4]);
    c.beginPath(); c.moveTo(0,y(0)-w);
    c.bezierCurveTo(-len*.32,y(.15)-24-w,-len*.63,y(.7)+6-w,-len,y(1));
    c.bezierCurveTo(-len*.64,y(.7)+6+w,-len*.32,y(.15)-24+w,1,y(0)+w);
    c.fill();
  }
  c.restore();
}

// The shoulder blade glides inside the outline of the chest. The gluteal
// contour flows into the near thigh and its highlight follows the stifle.
function torso(c,pose,nordic) {
  const {project:p,legs}=pose;
  const [hx,hy]=legs[2].upper, [ex,ey]=legs[3].upper;
  const [ax,ay]=legs[2].origin;
  const [bx,by]=legs[3].origin;
  const flank=nordic ? shade(c,...p(0,-40),...p(0,36),"#365054","#0c2023","#061215","#0e2426")
    : shade(c,...p(0,-43),...p(0,43),"#7d9fa1","#355f6c","#1d414f","#142d3a","#0b202b");
  c.fillStyle=flank;
  c.beginPath();c.moveTo(...p(-96,-3));
  c.bezierCurveTo(...p(-97,-29),...p(-77,-40),...p(-55,-36));
  c.bezierCurveTo(...p(-23,-30-5*pose.arc),...p(-9,-25-11*pose.arc),...p(19,-33));
  c.bezierCurveTo(...p(52,-45),...p(90,-31),...p(87,-2));
  c.bezierCurveTo(...p(85,25),...p(68,33),...p(48,34));
  c.bezierCurveTo(...p(19,46),...p(-7,29),...p(-37,27));
  c.bezierCurveTo(...p(-71,25),...p(-96,29),...p(-96,-3));
  c.fill();
  c.beginPath();c.moveTo(...p(-85,-26));c.bezierCurveTo(...p(-46,-50),...p(-26,-13-11*pose.arc),...p(34,-38));
  c.bezierCurveTo(...p(-14,-16),...p(-51,-47),...p(-85,-26));
  c.fillStyle=nordic?"#97b3b460":"#cfe2da";c.fill();
  c.beginPath();c.moveTo(...p(-29,-26));c.bezierCurveTo(...p(-7,-14),...p(14,-31),...p(33,-30));
  c.quadraticCurveTo(...p(12,-4),...p(36,19)); c.bezierCurveTo(...p(6,-11),...p(-2,-19),...p(-29,-26));
  c.fillStyle=nordic?"#04111485":"#09243789";c.fill();
  c.beginPath();c.moveTo(...p(-32,8));c.bezierCurveTo(...p(-11,31),...p(36,24),...p(53,22));
  c.bezierCurveTo(...p(31,49),...p(-16,20),...p(-32,8));c.fillStyle=nordic?"#061215":"#091f2ebb";c.fill();
  c.beginPath();c.moveTo(ax-31,ay-1);
  c.bezierCurveTo(ax-29,ay-41,ax+22,ay-36,ax+32,ay-8);
  c.bezierCurveTo(ax+32,ay+4,hx+18,hy-12,hx+10,hy+4);
  c.quadraticCurveTo(hx+4,hy+11,hx-14,hy+3);
  c.bezierCurveTo(hx-21,hy-11,ax-32,ay+23,ax-31,ay-1);
  c.fillStyle=nordic ? shade(c,ax,ay-32,hx,hy+8,"#294244","#0c2023","#061215")
    : shade(c,ax,ay-32,hx,hy+8,"#567f87","#244955","#183642","#17323e");c.fill();
  c.beginPath();c.moveTo(ax-27,ay-8); c.quadraticCurveTo(ax-9,ay-39,ax+22,ay-19);
  c.quadraticCurveTo(hx-20,hy-55,ax+3,ay+5);
  c.quadraticCurveTo(ax-3,ay-18,ax-27,ay-8);
  c.fillStyle=nordic?"#97b3b42b":"#8eb4b54b";c.fill();
  c.beginPath(); c.moveTo(ax+19,ay-16);c.quadraticCurveTo(ax+31,ay-1,hx+5,hy-5);
  c.quadraticCurveTo(ax+28,ay+1,ax+19,ay-16);c.fillStyle=nordic?"#051215":"#112c39";c.fill();
  c.beginPath();c.moveTo(...p(39,-28));
  c.bezierCurveTo(...p(63,-30),bx+29,by+3,ex+12,ey+1);
  c.quadraticCurveTo(ex+3,ey+7,ex-10,ey+2);
  c.bezierCurveTo(ex-17,ey-13,...p(28,4),...p(39,-28));
  c.fillStyle=nordic ? shade(c,...p(45,-25),ex,ey+4,"#1b3436","#0c2023","#061215")
    : shade(c,...p(45,-25),ex,ey+4,"#315461","#214552","#173440");c.fill();
  c.beginPath(); c.moveTo(...p(41,-24));c.quadraticCurveTo(bx+17,by-5,ex+11,ey-3);
  c.quadraticCurveTo(bx+4,by-11,...p(41,-24)); c.fillStyle=nordic?"#97b3b440":"#89adaf48";c.fill();
  if(nordic) {
    c.beginPath(); c.moveTo(...p(-96,-3));
    c.bezierCurveTo(...p(-97,-29),...p(-77,-40),...p(-55,-36));
    c.bezierCurveTo(...p(-23,-30-5*pose.arc),...p(-9,-25-11*pose.arc),...p(19,-33));
    c.strokeStyle=shade(c,...p(-96,0),...p(19,0),"#97b3b400","#cfe2e0","#97b3b4","#cfe2e0");
    c.lineWidth=1.35; c.stroke();
    c.beginPath(); c.moveTo(...p(39,-28));
    c.bezierCurveTo(...p(63,-30),bx+29,by+3,ex+12,ey+1);
    c.strokeStyle=shade(c,...p(39,-28),ex+12,ey,"#97b3b400","#97b3b4bb","#97b3b400");
    c.lineWidth=1.05; c.stroke();
  }
}

function head(c,t,nordic) {
  // Poll at (0,0). Ears pivot independently of the jaw.
  c.save(); c.rotate(.13*sin(1.45*t));
  paint(c,nordic?"#0d2224":"#102533","M-7 3 Q-16-5-11-20 Q-2-13-1 0Z");
  if (nordic) paint(c,"#97b3b4","M-10-1 Q-15-7-11-20 Q-12-8-10-1");
  c.restore();
  paint(c,nordic ? shade(c,10,-4,13,40,"#183335","#0c2023","#061215") : shade(c,10,-4,13,40,"#51737a","#234553","#102735"),
    "M-11 12 Q-15-3 0-4 Q18-7 26 7 Q30 13 33 19 L49 34 Q54 38 51 45 L46 51 Q41 54 36 50 L31 43 L14 33 C-5 37-14 25-11 12Z");
  paint(c,nordic?"#061215":"#112a39","M-9 17 Q-5 7 6 8 C4 13 17 22 23 26 Q2 41-9 17");
  paint(c,nordic?"#193032":"#385763","M-5 12 Q5 6 9 14 L17 25 Q-6 36-5 12");
  paint(c,nordic?"#97b3b492":"#8eafae","M9 19 Q16 20 28 29 Q15 24 9 19");
  if(nordic) {
    paint(c,"#cfe2e0","M9-4 Q22-5 26 7 L34 20 48 33 Q55 37 51 45 L46 51",1.2);
    paint(c,"#97b3b4","M13 8 Q19 3 24 10 Q18 7 13 8");
  } else {
    paint(c,"#fff1cc","M9-4 Q22-4 26 7 L34 20 48 33 44 39 Q37 33 29 20 L24 14 22 6 14 4Z");
  }
  paint(c,nordic?"#365254":"#acb9ae","M40 29 L49 34 Q55 37 51 45 L46 51 40 50 37 44Z");
  paint(c,"#0a1d28","M43 35 C51 33 50 43 46 42 Q46 38 42 39Z");
  paint(c,"#162b34","M36 44 Q41 48 49 46 L46 49 Q39 49 36 44");
  c.save(); c.translate(3,0); c.rotate(-.09+.35*Math.pow(Math.max(0,sin(.32*t)),14));
  paint(c,nordic?"#061215":"#18313b","M-3 0 Q-6-9 4-22 Q10-6 4 1Z");
  paint(c,nordic?"#507173":"#c39978","M2-3 L4-17 Q8-10 2-3");
  paint(c,nordic?"#cfe2e0":"#ffe4b0","M4-22 Q11-9 4-1 Q8-12 4-22");
  c.restore();
  paint(c,"#091e2a","M4-3 Q10-10 28-2 L21-2 31 5 Q18 1 17 9 Q15 3 4-3");
  paint(c,"#93b2ad","M12 10 Q17 4 23 9 Q18 7 12 10");
  const blink=1-.96*Math.pow(Math.max(0,sin(t*.245)),390);
  oval(c,18.5,11.6,4.3,2.85*blink,"#081a22",-.13);
  oval(c,19,11.5,2,1.8*blink,nordic?"#97b3b4":"#cf8949");
  oval(c,19,11.6,1.4,1.48*blink,"#211d20");
  oval(c,20.1,10.8,1,blink,"#fff5dd");
}

function scarf(c,t,angle,nordic) {
  if (nordic) {
    for (let i=0;i<2;i++) {
      const trail=Array.from({length:14},(_,k)=>{
        const u=k/13;
        return [25-u*(i?79:61),-30+u*(i?-2:6)+u*(6*sin(6*u-t*1.12+2*i)+angle*39)];
      });
      ribbon(c,trail,trail.map((_,k)=>3.4-k*.13),i?"#75282c":"#551b1e");
    }
    paint(c,shade(c,17,-30,60,-15,"#551b1e","#88363a","#75282c","#551b1e"),
      "M17-33 Q33-16 63-19 L61-12 Q34-9 15-28Z");
    return;
  }
  // Red wool, two unequal ends, a gold selvedge and a swinging sleigh bell.
  for (let j=0;j<2;j++) {
    const len=j?92:67;
    const at=(u,h)=>[28-u*len,-30+u*(j?-6:5)+u*9*sin(6*u-t*1.12+2*j)+u*angle*len*.8
      +u*2*sin(12*u-t*1.7)+h*(j?11:9)];
    c.fillStyle=j?"#e34e38":"#a4272a";
    c.beginPath();
    for (let k=0;k<=24;k++) c.lineTo(...at(k/24,0));
    c.lineTo(...at(.94,.48));
    for (let k=24;k>=0;k--) c.lineTo(...at(k/24,1));
    c.fill();
    c.strokeStyle="#ffbe6c"; c.lineWidth=1.4; c.beginPath();
    for (let k=0;k<=24;k++) c.lineTo(...at(k/24,.17));
    c.moveTo(...at(.88,0)); c.lineTo(...at(.88,1)); c.stroke();
  }
  paint(c,shade(c,14,-36,61,7,"#b92628","#fc6441","#d43327","#96232b"),
    "M14-28 Q15-38 25-39 Q36-15 62-19 L60-5 Q27-6 14-28");
  paint(c,"#ffb859","M16-32 Q31-11 62-15 L62-13 Q30-9 16-32");
  paint(c,"#8e252b","M21-28 L35-13 24-15 14-23Z");
  oval(c,22,-27,7,6,"#f05a35",.4);
  c.save(); c.translate(56,-8); c.rotate(.36+.26*cos(t+.3)-angle);
  oval(c,0,3,2.5,4,"#e49b3a");
  oval(c,0,9,5.8,5.8,"#f8bc51");
  oval(c,2,7,2.3,2.3,"#fff8cb");
  paint(c,"#6f4023","M-5 10H5 M0 10V14",1.15);
  c.restore();
}
function neck(c,pose,nordic) {
  const {tick,arc,pitch}=pose, t=tick*tau;
  // Poll trails the withers as the forelegs reach, then rocks back
  // through support. The muzzle counter-rotates to hold the gaze.
  const nod=.015-pitch*.48+.14*arc+.037*cos(t-2.5);
  const extension=(pose.reach-34+arc*20)/79;
  const rise=(-pose.rise-9-arc*5)/69;
  c.save(); c.translate(34,-9); c.rotate(nod); c.scale(extension,rise);
  paint(c,nordic ? shade(c,25,-54,59,-13,"#294346","#0c2023","#061215") : shade(c,25,-54,59,-13,"#628891","#305868","#173643","#0f2835"),
    "M-16-23 C21-28 26-69 70-73 Q90-78 94-59 C58-45 75 4 45 30 Q47-1-16-23");
  paint(c,nordic?"#97b3b430":"#71929b80","M18-23 Q42-53 71-63 Q46-47 41-29Z");
  paint(c,nordic?"#97b3b4":"#9bbdb5","M53 15 C67-6 57-43 78-55 C63-37 70-3 53 15");
  paint(c,nordic?"#061215":"#132f3e","M64-51 Q49-16 34-12 Q58-16 64-51");
  for(let i=0;i<16;i++) {
    const u=i/16, x=80-63*u, y=-71+46*u*u;
    const wave=sin(t*1.19-i*.35)*5.5 + cos(.62*t-i*.47)*2.5;
    c.save(); c.translate(x,y); c.rotate(-.04+sin(t+u*4)*.06); c.scale(.65+.41*u+.12*cos(1.64*i),1);
    c.fillStyle=nordic?"#061215":i%3?"#0d2632":"#193847"; c.beginPath();
    c.moveTo(5,-2); c.bezierCurveTo(-17,-12,-24,3+wave,-58,3+wave);
    c.bezierCurveTo(-30,12+wave,-17,1,4,11); c.fill();
    c.strokeStyle=nordic?(i%3?"#97b3b45c":"#97b3b4"):"#658997"; c.lineWidth=nordic ? .6 : 1; c.beginPath();
    c.moveTo(0,-2); c.bezierCurveTo(-15,-9,-25,5+wave,-49,3+wave); c.stroke();
    c.restore();
  }
  if(nordic) paint(c,"#cfe2e0","M-11-24 C21-28 26-69 70-73 Q77-75 82-73",1.2);
  c.save(); c.translate(79,-69); c.scale(1/extension,1/rise); c.rotate(pose.muzzle-nod-pitch+.12*arc);
  // Short breath clouds start at the nostril in local head space.
  for(let j=0;j<5;j++) {
    const p=(tick*.54-j*.044+2)%1;
    if (p>=.52) continue;
    c.save();
    c.globalAlpha=(nordic ? .095 : .23)*sin(p/.52*Math.PI);
    oval(c,48+57*p,38+13*sin(5*p)-p*p*48+j*1.4,2+p*25,1+p*17,"#fff9e9",-.19);
    c.restore();
  }
  head(c,t,nordic);
  c.restore();
  c.scale(1/extension,1/rise); scarf(c,t,nod+pose.pitch,nordic);
  c.restore();
}


export function drawHorse(c,tick,jumpStart,style="meadow") {
  const nordic=style==="nordic";
  const pose=horsePose(tick,jumpStart);
  const {air,x,y,pitch,legs}=pose, t=tau*tick;
  c.save(); c.lineJoin="round"; c.lineCap="round";
  const depth=Math.max(0,(-y-103)/98);
  oval(c,0,0,106+air*.2,8+air*.05,`rgba(39,88,101,${.25-.18*depth})`);
  for(const {hoof:[x,h]} of legs) {
    const pressure=Math.max(0,1+(h+6)/22);
    if(pressure) oval(c,x,0,19,2.2,`rgba(37,78,93,${.29*pressure})`);
  }
  leg(c,legs[0],nordic); leg(c,legs[1],nordic);
  c.save(); c.translate(x,y); c.rotate(pitch);
  tail(c,t,air/84,pitch,nordic);
  c.restore();
  leg(c,legs[2],nordic); leg(c,legs[3],nordic); torso(c,pose,nordic);
  c.translate(x,y); c.rotate(pitch);
  neck(c,pose,nordic);
  c.restore();
}
