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
function bone(c,a,b,wide,narrow,color,lit=false) {
  const dx=b[0]-a[0], dy=b[1]-a[1], len=hypot(dx,dy);
  c.save(); c.translate(...a); c.rotate(-Math.atan2(dx,dy));
  c.fillStyle=color;
  c.beginPath();
  c.moveTo(-wide,0);
  c.bezierCurveTo(-wide*.96,len*.46,-narrow*.63,len*.78,-narrow,len);
  c.lineTo(narrow,len);
  c.bezierCurveTo(narrow*.87,len*.74,wide*1.06,len*.29,wide,0);
  c.fill();
  oval(c,0,0,wide,wide,color);
  oval(c,0,len,narrow,narrow,color);
  if (lit) {
    c.fillStyle="#70929392"; c.beginPath();
    c.moveTo(wide*.87,0); c.quadraticCurveTo(wide*.96,len*.29,narrow*.81,len*.91);
    c.quadraticCurveTo(narrow*.62,len*.48,wide*.87,0); c.fill();
  }
  c.restore();
}

function leg(c,{near,front,origin,upper,knee,ankle,hoof,pastern}) {
  const coat=near?"#18353f":"#0b202d", black=near?"#0e2732":"#0b1c28";
  const sock=(near!==front);
  bone(c,origin,upper,front?18:24,front?9:12,coat);
  bone(c,upper,knee,front?9:12,front?5.1:5.8,coat,near);
  bone(c,knee,ankle,4.25,4.35,black,near);
  const white=sock?(near?"#fff2d8":"#b5ced0"):black;
  if (sock) {
    const start=[mix(knee[0],ankle[0],.51),mix(knee[1],ankle[1],.51)];
    bone(c,start,ankle,4.15,5.02,"#395563");
    bone(c,ankle,hoof,5,4.6,"#395563");
    bone(c,start,ankle,3.1,4,white);
  }
  bone(c,ankle,hoof,3.9,3.7,white);
  c.save(); c.translate(...hoof);
  c.rotate(-Math.min(0,pastern+.08)*.84);
  paint(c,"#101d28","M-4-2 Q0-3 5-2 L9 5 Q6 7-6 6Z");
  paint(c,near?"#9a8874":"#617079","M-5 4L8 3 9 5-6 6Z");
  c.restore();
}

function tail(c,t,breeze,pitch) {
  c.save(); c.translate(-86,-17); c.rotate(.086*sin(t-.62)-.14*breeze-.68*pitch);
  const flow=(x,i)=>x*(.235+.21*sin(4*x-1.03*t+i*.105))+.16*Math.sin(i*.73)*x*x;
  // Each lock lags the root by its distance down the tail.
  for (let i=0;i<17;i++) {
    const w= i<6?8:1.65, len=80+19*sin(i*4.32)+i*.62;
    const y = x=>i*.7+len*flow(x,i)+2*sin(i+t*1.8+x*8);
    c.fillStyle= i<6?"#0a202d":["#14303b","#3a5761","#152d38","#678884"][i%4];
    c.beginPath(); c.moveTo(0,y(0)-w);
    c.bezierCurveTo(-len*.32,y(.15)-24-w,-len*.63,y(.7)+6-w,-len,y(1));
    c.bezierCurveTo(-len*.64,y(.7)+6+w,-len*.32,y(.15)-24+w,1,y(0)+w);
    c.fill();
  }
  c.restore();
}

function torso(c,t) {
  const flank=shade(c,0,-38,0,37,"#68959c","#335762","#1b3945","#132c39","#0b202c");
  paint(c,flank,"M-96-3 C-96-27-77-38-55-35 C-30-32-17-24 12-31 C29-34 39-41 57-38 C83-35 96-12 84 14 C77 31 61 33 45 32 C18 45-14 32-34 28 C-57 26-72 29-86 18 Q-96 13-96-3Z");
  paint(c,"#b3d5cd","M-94-14 Q-81-44-42-33 C-14-26-10-28 20-33 C-9-21-28-29-48-31 Q-79-37-94-14");
  paint(c,"#102836ac","M-27-22 Q4-15 27-25 C18-17 19 2 32 17 Q3-11-27-22");
  paint(c,"#09212b97","M-51 16 C-4 17 8 39 46 21 Q27 44-15 31Z");
  paint(c,"#295260","M-20 19 Q-1 14 21 21 Q6 22-20 19");
  // The ribcage expands gently under the scapula.
  c.save(); c.scale(1,1+.016*cos(t*.5));
  paint(c,"#74959b38","M-33-11 C-16-15 0-13 9-7 Q-9-3-9 10 Q-22 3-33-11");
  c.restore();
}
function muscles(c,pose) {
  const {legs} = pose;
  const twist=(legs[2].upper[0]-legs[2].origin[0])/40;
  c.save(); c.translate(-63,-7); c.rotate(-twist*.36);
  paint(c,shade(c,2,-27,0,32,"#4d7280","#2d5363","#18353f"),
    "M-28 10 C-38-14-18-28 0-26 Q25-27 30-12 C12-14 20 9 3 18 Q-21 37-28 10");
  paint(c,"#87adb274","M-27-7 Q-12-34 15-21 C3-22-3-14-7-8 Q-15-16-27-7");
  paint(c,"#173441","M15-13 Q23 4 1 24 Q13 10 15-13");
  paint(c,"#547282","M-22 11 Q-26-2-15-7 Q-19-1-22 11");
  c.restore();
  c.save(); c.translate(61,-5); c.rotate((legs[3].origin[0]-legs[3].upper[0])*.016-.26);
  paint(c,shade(c,-16,-24,11,23,"#355867","#2b5261","#18353f"),"M-15 16 Q-25 1-15-27 Q-4-31 10-15 C23-9 21 9 12 21 Q-5 35-15 16");
  paint(c,"#74969b80","M-9-22 Q15-12 11 6 Q10-2 0-3Z");
  paint(c,"#102c38","M-17-11 Q-19 15-3 24 Q-23 16-17-11");
  c.restore();
}

function head(c,t) {
  // Poll at (0,0). Ears pivot independently of the jaw.
  c.save(); c.rotate(.13*sin(1.45*t));
  paint(c,"#102533","M-7 3 Q-16-5-11-20 Q-2-13-1 0Z");
  c.restore();
  paint(c,shade(c,10,-4,13,40,"#51737a","#234553","#102735"),
    "M-11 12 Q-15-3 0-4 Q18-7 26 7 Q30 13 33 19 L49 34 Q54 38 51 45 L46 51 Q41 54 36 50 L31 43 L14 33 C-5 37-14 25-11 12Z");
  paint(c,"#112a39","M-9 17 Q-5 7 6 8 C4 13 17 22 23 26 Q2 41-9 17");
  paint(c,"#385763","M-5 12 Q5 6 9 14 L17 25 Q-6 36-5 12");
  paint(c,"#8eafae","M9 19 Q16 20 28 29 Q15 24 9 19");
  paint(c,"#fff1cc","M9-4 Q22-4 26 7 L34 20 48 33 44 39 Q37 33 29 20 L24 14 22 6 14 4Z");
  paint(c,"#acb9ae","M40 29 L49 34 Q55 37 51 45 L46 51 40 50 37 44Z");
  paint(c,"#0a1d28","M43 35 C51 33 50 43 46 42 Q46 38 42 39Z");
  paint(c,"#162b34","M36 44 Q41 48 49 46 L46 49 Q39 49 36 44");
  c.save(); c.translate(3,0); c.rotate(-.09+.35*Math.pow(Math.max(0,sin(.32*t)),14));
  paint(c,"#18313b","M-3 0 Q-6-9 4-22 Q10-6 4 1Z");
  paint(c,"#c39978","M2-3 L4-17 Q8-10 2-3");
  paint(c,"#ffe4b0","M4-22 Q11-9 4-1 Q8-12 4-22");
  c.restore();
  paint(c,"#091e2a","M4-3 Q10-10 28-2 L21-2 31 5 Q18 1 17 9 Q15 3 4-3");
  paint(c,"#93b2ad","M12 10 Q17 4 23 9 Q18 7 12 10");
  const blink=1-.96*Math.pow(Math.max(0,sin(t*.245)),390);
  oval(c,18.5,11.6,4.3,2.85*blink,"#081a22",-.13);
  oval(c,19,11.5,2,1.8*blink,"#cf8949");
  oval(c,19,11.6,1.4,1.48*blink,"#211d20");
  oval(c,20.1,10.8,1,blink,"#fff5dd");
}

function scarf(c,t,angle) {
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
function neck(c,pose) {
  const {tick,arc,pitch}=pose, t=tick*tau;
  // Poll trails the withers as the forelegs reach, then rocks back
  // through support. The muzzle counter-rotates to hold the gaze.
  const nod=.039-.089*cos(t-.38)-pitch*.42+.19*arc;
  c.save(); c.translate(34,-9); c.rotate(nod);
  paint(c,shade(c,25,-54,59,-13,"#628891","#305868","#173643","#0f2835"),
    "M-16-23 C21-28 26-69 70-73 Q90-78 94-59 C58-45 75 4 45 30 Q47-1-16-23");
  paint(c,"#71929b80","M18-23 Q42-53 71-63 Q46-47 41-29Z");
  paint(c,"#9bbdb5","M53 15 C67-6 57-43 78-55 C63-37 70-3 53 15");
  paint(c,"#132f3e","M64-51 Q49-16 34-12 Q58-16 64-51");
  for(let i=0;i<16;i++) {
    const u=i/16, x=80-63*u, y=-71+46*u*u;
    const wave=sin(t*1.19-i*.35)*5.5 + cos(.62*t-i*.47)*2.5;
    c.save(); c.translate(x,y); c.rotate(-.04+sin(t+u*4)*.06); c.scale(.65+.41*u+.12*cos(1.64*i),1);
    c.fillStyle=i%3?"#0d2632":"#193847"; c.beginPath();
    c.moveTo(5,-2); c.bezierCurveTo(-17,-12,-24,3+wave,-58,3+wave);
    c.bezierCurveTo(-30,12+wave,-17,1,4,11); c.fill();
    c.strokeStyle="#658997"; c.lineWidth=1; c.beginPath();
    c.moveTo(0,-2); c.bezierCurveTo(-15,-9,-25,5+wave,-49,3+wave); c.stroke();
    c.restore();
  }
  c.save(); c.translate(79,-69); c.rotate(.015-.62*nod-.36*pitch+.065*sin(t+.85));
  // Short breath clouds start at the nostril in local head space.
  for(let j=0;j<5;j++) {
    const p=(tick*.54-j*.044+2)%1;
    if (p>=.52) continue;
    c.save();
    c.globalAlpha=.23*sin(p/.52*Math.PI);
    oval(c,48+57*p,38+13*sin(5*p)-p*p*48+j*1.4,2+p*25,1+p*17,"#fff9e9",-.19);
    c.restore();
  }
  head(c,t);
  c.restore();
  scarf(c,t,nod+pose.pitch);
  c.restore();
}


export function drawHorse(c,tick,jumpStart) {
  const pose=horsePose(tick,jumpStart);
  const {air,y,pitch,stretch,legs}=pose, t=tau*tick;
  c.save(); c.lineJoin="round"; c.lineCap="round";
  const depth=Math.max(0,(-y-103)/98);
  oval(c,0,0,112*stretch+air*.2,8+air*.05,`rgba(39,88,101,${.25-.18*depth})`);
  for(const {hoof:[x,h]} of legs) {
    const pressure=Math.max(0,1+(h+6)/22);
    if(pressure) oval(c,x,0,19,2.2,`rgba(37,78,93,${.29*pressure})`);
  }
  leg(c,legs[0]); leg(c,legs[1]);
  c.save(); c.translate(0,y); c.rotate(pitch); c.scale(stretch,1);
  tail(c,t,air/82,pitch); torso(c,t);
  c.restore();
  leg(c,legs[2]); leg(c,legs[3]);
  c.translate(0,y); c.rotate(pitch); c.scale(stretch,1);
  muscles(c,pose); neck(c,pose);
  c.restore();
}
