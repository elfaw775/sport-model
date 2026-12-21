// EQUIVISION "Snowrun" login scene — ported from the standalone
// EquiVision-Snowrun-Final.html prototype (opening curtain + galloping horse,
// snow rail jump minigame, playback controls).
//
// Everything is canvas-drawn in the #scene element; no network or storage.
// call:   const unmount = mountSnowrun();   ...   unmount();
// The scene markup (#scene, #curtain, ...) lives in app.js login().

export function mountSnowrun() {
'use strict';
const cleanups=[];
function listen(target,type,cb,opts){target.addEventListener(type,cb,opts);cleanups.push(()=>target.removeEventListener(type,cb,opts))}
const $=s=>document.querySelector(s), all=s=>Array.from(document.querySelectorAll(s));

// 秒。每个步幅对应 20 个姿势，慢速设备可减少刷新次数，不改变奔跑的速度。
const MOTION=Object.freeze({opening:2.42,jump:.88,stride:2/3,interval:4,blend:.63,speed:1,fps:30});
const PI=Math.PI,TAU=2*PI,{sin,cos,pow,max,min,abs,sqrt}=Math;
const clamp=x=>max(0,min(1,x)), lerp=(a,b,t)=>a+(b-a)*t;
const smooth=u=>{u=clamp(u);return u*u*(3-2*u)};
const cue=(t,start,end)=>smooth((t-start)/(end-start));
const scene=$('#scene'),art=$('#art'),valley=$('#valley'),curtain=$('#curtain');
const paper=valley.getContext('2d',{alpha:false}),pen=art.getContext('2d');
const amber='#f3ce8f',ivory='#fff0c9',ink='#081f24',shade='#103438';

// 以马的局部坐标为骨架空间。向右为前、向下为正，俯仰之前的肩胛与髋部是解算起点。
// 蹄迹使用三次 Hermite 插值。触地时蹄底切向速度恰好抵消水平前进速度。
const STRIDE=2800, CADENCE=MOTION.stride;
const contacts=[
  {front:false,near:false,at:.137,z:-86},{front:true,near:false,at:.496,z:-77},
  {front:false,near:true,at:0,z:86},{front:true,near:true,at:.358,z:77}
];
// 触地相位，前移，净空，水平和垂直切速，蹄角，系部角
const hoofKeys=[
  [[0,256,0,-STRIDE,0,0,.43],[.183,-256.4,0,-STRIDE,0,0,.47],
   [.277,-478,105,-1760,1800,.89,-.44],[.382,-588,233,120,475,1.38,-1.13],
   [.486,-472,249,1820,-180,1.41,-1.22],[.668,-34,170,2600,-192,1.07,-.68],
   [.818,308,134,1470,-360,.53,.02],[.906,386,94,-220,-1430,.13,.52],
   [1,256,0,-STRIDE,0,0,.43]],
  [[0,256,0,-STRIDE,0,0,.41],[.183,-256.4,0,-STRIDE,0,0,.5],
   [.265,-431,83,-1510,1600,.84,-.16],[.353,-482,210,410,1320,1.28,-.85],
   [.513,-248,322,2460,12,1.48,-1.14],[.633,34,273,2560,-14,1.55,-1.36],
   [.726,305,296,3100,464,.83,-.17],[.816,522,310,760,-1090,-.12,1.1],
   [.888,487,181,-1700,-2140,-.12,.93],[1,256,0,-STRIDE,0,0,.41]]
];
function hoofPath(phase,front){
  const rows=hoofKeys[+front];
  let j=1;while(rows[j][0]<phase)j++;
  const a=rows[j-1],b=rows[j],d=b[0]-a[0],q=(phase-a[0])/d;
  const hermite=i=>lerp(a[i],b[i],smooth(q))+d*q*(1-q)*((1-q)*a[i+2]-q*b[i+2]);
  return [hermite(1),hermite(2),lerp(a[5],b[5],smooth(q)),lerp(a[6],b[6],smooth(q))]
}
const fract=v=>v-Math.floor(v);
const safeAcos=n=>Math.acos(max(-1,min(1,n)));
const sep=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1]);
function tiltPoint(p,c,s){
  const x=p[0]-920,y=p[1]-435;
  return [920+c*x-s*y,435+s*x+c*y,p[2]]
}
const rotate2=(p,r)=>tiltPoint(p,r.c,r.s);
function resolveLimb(r,entry){
  const {front,near,at,z}=entry;
  const phase=fract(r.step-at);
  const [dx,clear,roll,pas]=hoofPath(phase,front);
  const ground=r.floor+Math.tan(r.bank)*z;
  const root=front?[1191+49*dx/500+63*cue(phase,.22,.364)*(1-cue(phase,.485,.70)),414+18*sin(phase*TAU),z]:[700,434,z];
  const capX=(front?1183:680)+dx;
  // 蹄冠中心、球节、腕骨 / 跗骨、肘 / 膝、近端关节。先确定蹄底，再向上求解。
  const end=tiltPoint([capX,ground-clear-39-20*abs(sin(roll)),z],r.c,-r.s);
  const ankle=[end[0]-65*sin(pas-r.pitch),end[1]-65*cos(pas-r.pitch),z];
  const L=front?173:178,U=front?211:223,V=front?188:203;
  // 肩带沿胸壁微移，给前伸、后蹬都留出关节余量。
  const initial=sep(root,ankle),shift=max(0,initial-(L+U+V-10))/initial;
  root[0]=lerp(root[0],ankle[0],shift);root[1]=lerp(root[1],ankle[1],shift);
  const span=sep(root,ankle),bearing=Math.atan2(ankle[1]-root[1],ankle[0]-root[0]);
  const angleCap=safeAcos((L*L+span*span-(U+V-3)**2)/(2*L*span));
  const wanted=front?2.05+.69*smooth((cos(phase*TAU-.10)-.4)/.6)-.69*dx/500-.38*cue(phase,.56,.71)*(1-cue(phase,.78,.95)):
     1.09-.46*dx/500-.88*cue(phase,.39,.64)*(1-cue(phase,.67,.83));
  const alpha=bearing+max(-angleCap,min(angleCap,wanted-bearing));
  const elbow=[root[0]+L*cos(alpha),root[1]+L*sin(alpha),z];
  const dist=sep(elbow,ankle);
  const beta=Math.atan2(ankle[1]-elbow[1],ankle[0]-elbow[0])+
      (front?-1:1)*safeAcos((U*U+dist*dist-V*V)/(2*U*dist));
  const knee=[elbow[0]+U*cos(beta),elbow[1]+U*sin(beta),z];
  return {front,near,phase,clear,capX,ground,angle:roll-r.pitch,points:[root,elbow,knee,ankle,end]}
}
function strideRig(step,bank=0){
  const a=step*TAU,pitch=-.061*cos(a-.54),lift=12+45*cos(a+.65)+8*cos(2*a+.33);
  const r={step,bank,pitch,c:cos(pitch),s:sin(pitch),floor:1010+lift,head:.065*sin(a-1.64)-.019};
  r.legs=contacts.map(limb=>resolveLimb(r,limb));return r
}

// 线稿与大图只存一套轮廓。静态曲线在首次使用时编译，循环中只变换坐标。
const paths=new Map();
function vector(key){
 let p=paths.get(key);
 if(!p){p=new Path2D(key);paths.set(key,p)}
 return p
}
function paint(g,p,fill,line,w=3){
 if(typeof p==='string')p=vector(p);
 if(fill){g.fillStyle=fill;g.fill(p)}
 if(line){g.strokeStyle=line;g.lineWidth=w;g.stroke(p)}
}
function dot(g,x,y,r,c){
 g.beginPath();g.arc(x,y,r,0,TAU,false);g.fillStyle=c;g.fill()
}
function stroke(g,d,w,color){paint(g,d,null,color,w)}
function ellipse(g,x,y,a,b,fill,line,w=2){
 g.beginPath();g.ellipse(x,y,a,b,0,0,TAU,false);
 if(fill){g.fillStyle=fill;g.fill()}
 if(line){g.lineWidth=w;g.strokeStyle=line;g.stroke()}
}
function link(g,a,b,len=1){
 const x=b[0]-a[0],y=b[1]-a[1],d=Math.hypot(x,y);
 g.transform(y/d,-x/d,x/len,y/len,a[0],a[1])
}
function swivel(g,x,y,theta){g.translate(x,y);g.rotate(theta);g.translate(-x,-y)}
const fire='#f04b2b',pale='#96b8a0',jade='#275457',aqua='#54817a';
const outline='M535 463 C540 387 620 327 710 323 C778 319 826 354 930 345 Q1041 343 1114 263 C1191 174 1288 71 1394 68 Q1431 63 1458 87 L1451 209 Q1409 196 1372 231 C1344 261 1333 313 1330 364 Q1364 433 1325 494 Q1290 545 1210 565 C1095 590 1016 638 872 585 Q806 556 756 570 C676 604 575 568 549 530Q529 504 535 463Z';
const face='M1394 94Q1390 78 1401 67Q1408 22 1428 5Q1436 31 1428 59L1451 61Q1478 17 1491 17Q1496 47 1475 82Q1512 94 1525 129L1533 168Q1551 206 1599 250Q1607 274 1589 294L1570 295Q1551 315 1536 289L1451 233Q1410 242 1380 203Q1356 169 1394 94Z';
const footshape='M-21 -6 Q1 -13 22 -4 Q32 2 42 32 L40 39 H-32 Q-34 24 -21 -6Z';
const pieces=[
 ['M-92 -23C-56 -88 76 -91 103 -12 Q133 51 92 109 Q61 147 60 176C58 226 -60 233 -66 177Q-60 134 -98 82Q-127 32 -92 -23Z',
  'M-77 65Q-43 97 -28 137Q-34 103 -77 65M72 28Q107 75 53 143Q76 105 72 28','M-89 95Q-69 120 -67 146 M93 107Q69 136 64 158',178],
 ['M-71 -14C-59 -64 55 -71 75 -15Q100 55 57 116Q44 142 46 175C45 225 -45 229 -51 176Q-49 135 -72 94Q-90 35 -71 -14Z',
  'M-61 68Q-30 140 -12 149Q-17 123 -61 68M63 39Q86 75 47 130Q61 89 63 39','M-70 93Q-53 127 -52 152M58 111Q49 127 47 148',173],
 ['M-49 -19Q-12 -55 38 -32C73 -4 49 67 37 110Q25 156 28 207C34 249 -34 252 -29 208Q-24 163 -41 118C-53 85 -70 18 -49 -19Z',
 'M-42 13Q-35 108 -5 147Q-20 68 -42 13M35 11Q42 62 17 146Q53 55 35 11','M52 26Q52 73 36 112Q27 153 28 193M-42 112Q-25 164 -28 195',220],
 ['M-25 -15Q0 -34 24 -12Q33 7 20 44Q10 102 20 155Q37 221 4 222Q-38 225 -22 165Q-14 78 -26 36Q-32 8 -25 -15Z',
 'M15 23L10 96L4 103Q6 39 15 23M-19 -8Q-5 16 14 5Q4 33 -13 21Z','M25 23Q9 77 18 142M-19 58Q-12 117 -20 159',194],
 ['M-17 -8Q-3 -18 20 -9Q14 23 21 51L20 70L-24 69Q-13 35 -17 -8Z','M-16 7L-7 24L-4 59L-19 64Z','M18 8Q14 36 21 53',65]
];
function legs(g,r,near,tiny,bank){
 const coat=tiny?'#092c2b':near?ink:'#1b4243';
 for(let k=near?2:0;k<(near?4:2);k++){
  const leg=r.legs[k],p=leg.points;
  g.save();g.translate((near?1:-1)*bank*70,0);
  if(tiny){
   // 小尺寸时将四个连续关节收成一条线，在蹄冠处闭合。
   g.beginPath();g.moveTo(lerp(p[0][0],p[1][0],.54),lerp(p[0][1],p[1][1],.54));
   for(let i=1;i<4;i++){
    const a=p[i-1],b=p[i],c=p[i+1];
    g.lineTo(lerp(a[0],b[0],.84),lerp(a[1],b[1],.84));
    g.quadraticCurveTo(b[0],b[1],lerp(b[0],c[0],.16),lerp(b[1],c[1],.16))
   }
   g.lineTo(...p[4].slice(0,2));g.lineWidth=near?22:19;g.strokeStyle=near?ivory:'#91ae9f';g.stroke();
   g.lineWidth=near?5:4;g.strokeStyle=coat;g.stroke();
   if(near){
    g.save();link(g,p[0],p[1],172);
    paint(g,'M-18 56Q-42 101 -10 167L8 167Q35 110 21 56',coat);
    stroke(g,'M-29 78Q-34 113 -10 169M25 67Q33 122 10 168',10,ivory);g.restore()
   }
  }else for(let j=0;j<4;j++){
   const [base,light,edge,len]=pieces[j===0?+leg.front:j+1];
   g.save();link(g,p[j],p[j+1],len);
   paint(g,base,j===3&&!tiny?near?'#f2dfb0':'#719086':coat);
   {
    paint(g,light,j===3?(near?'#b39972':'#568277'):near?jade:'#38605b');
    stroke(g,edge,near?3.6:2.7,near?'#b9c4a1':'#729084');
    if(j===2){
     paint(g,'M-17 121L-8 130L-1 117L6 129L15 106Q16 147 23 173Q34 219 2 220Q-33 221 -22 165Z',near?'#efe0bb':'#79988d');
     paint(g,'M-17 141L-5 152L-8 187L-16 202Q-27 193 -17 141',near?'#aaa787':'#50736d');
     stroke(g,'M14 135L20 166Q26 190 21 199',4,near?ivory:pale)
    }
   }
   g.restore()
  }
  g.save();g.translate(...p[4].slice(0,2));g.rotate(leg.angle);
  paint(g,footshape,tiny?near?ivory:'#91ae9f':near?ink:shade,tiny?null:near?amber:'#99aa8d',3.5);
  if(!tiny){paint(g,'M-17 0Q-5 -7 16 -2L28 17Q2 8 -19 13',near?aqua:jade);stroke(g,'M-27 33H36',3,pale)}
  g.restore();g.restore();
 }
}
// 马尾和鬃毛有不同的相位延迟，波形首尾连续。
function plume(g,x,y,length,drop,width,amp,phase,kind,tiny){
 const tail=kind===0;
 const top=[],low=[],n=12;
 for(let i=0;i<=n;i++){
  const u=i/n,wave=amp*sin(phase-5*u)*u;
  const flow=tail?-100*sin(PI*u)+20*sin(PI*2*u):58*sin(PI*u);
  const cy=y+drop*u+flow+wave;
  const hw=width*(1-u**1.85)*(.45+.55*sin(PI*(.16+u*.84)));
  top.push([x-length*u,cy-hw]);low.push([x-length*u,cy+hw])
 }
 function strand(a,b,slip=0){
  const p=new Path2D(),pt=(j,k)=>[top[j][0],lerp(top[j][1],low[j][1],k)+slip*j/n];
  function edge(fr,to,step,t){
   for(let i=fr;i!==to;i+=step){
    const a=pt(i,t),b=pt(i+step,t);
    p.quadraticCurveTo(a[0],a[1],(a[0]+b[0])/2,(a[1]+b[1])/2)
   }
   p.lineTo(...pt(to,t))
  }
  p.moveTo(...pt(0,a));edge(0,n,1,a);
  if(b!=null){
   p.lineTo(...pt(n,b));edge(n,0,-1,b);p.closePath()
  }
  return p
 }
 paint(g,strand(0,1),tiny?'#092c2b':ink);
 stroke(g,strand(0),tiny?12:4,tiny?ivory:amber);
 if(!tiny){
  paint(g,strand(.22,.42,-16),jade);
  paint(g,strand(.62,.68,23),aqua);
  stroke(g,strand(.09,undefined,-19),2.3,pale);
  stroke(g,strand(.36,undefined,37),2.8,jade);
  stroke(g,strand(.85,undefined,56),4,ink);
  stroke(g,strand(.78,undefined,-34),2,aqua);
  stroke(g,strand(.96,undefined,30),3,ink)
 }else stroke(g,strand(.65,undefined,17),8,ivory)
}
function torso(g,tiny){
 paint(g,outline,tiny?'#092c2b':ink,tiny?ivory:amber,tiny?14:4);
 if(tiny){
  stroke(g,'M585 434Q637 368 707 368M1128 454Q1124 362 1214 351M1255 285Q1298 238 1355 186',8,ivory);
  return
 }
 paint(g,'M548 478Q563 377 678 341Q739 322 835 350Q950 377 1039 332Q968 397 931 415Q1007 529 1142 531Q999 599 846 505L785 518Q620 588 548 478',shade);
 paint(g,'M557 463Q597 338 723 337Q821 337 814 423Q781 494 729 511Q773 443 732 389Q682 450 626 461L574 511Z',jade);
 paint(g,'M565 443Q622 326 742 345Q680 353 627 394L642 391Q587 420 565 443M787 361Q845 382 817 458Q819 406 787 361',aqua);
 paint(g,'M573 480Q656 458 701 401Q668 477 586 501 M785 377Q824 429 749 497Q787 453 785 377',shade);
 stroke(g,'M538 465Q560 372 665 338Q713 321 767 334M786 338Q888 367 965 346M1020 329Q1062 310 1115 266',5,ivory);
 stroke(g,'M585 426Q632 362 699 356M819 385Q843 430 796 476M850 530Q921 568 993 574M889 511Q966 546 1018 540',2.8,aqua);
 paint(g,'M815 352Q893 375 986 351Q881 389 922 464Q852 434 815 352',jade);
 paint(g,'M857 360Q923 373 1011 345Q939 383 877 372Z',aqua);
 paint(g,'M885 579Q950 601 1031 586Q1123 572 1167 539Q1118 578 1028 602Q965 612 885 579',shade);
 stroke(g,'M835 559Q920 603 995 603 M1084 588L1140 568',3.5,pale);
 // 颈项前倾，肩胛以两条收细的弧线同前肢交叠。
 paint(g,'M1003 352Q1100 314 1181 207Q1321 57 1438 79Q1334 105 1300 241Q1223 328 1085 367Q1026 392 989 455Z',jade);
 paint(g,'M1053 335Q1185 219 1240 167Q1319 88 1391 86Q1272 126 1215 269Z',aqua);
 paint(g,'M1201 292Q1288 160 1406 103Q1317 179 1303 241L1314 226Q1295 261 1241 298Z',shade);
 stroke(g,'M1151 246Q1275 112 1379 84M1255 226L1302 168M1346 260Q1330 288 1326 329',3.3,pale);
 paint(g,'M1028 413Q1072 340 1161 326Q1251 333 1304 392Q1343 443 1260 498Q1309 404 1213 394Q1131 393 1159 501Q1096 456 1157 366Q1093 373 1028 413',jade);
 paint(g,'M1044 397Q1123 298 1224 356Q1116 340 1044 397 M1203 467Q1262 390 1287 442Q1266 407 1203 467',aqua);
 stroke(g,'M1089 386Q1155 328 1234 377M1139 433Q1146 489 1199 507M1290 487Q1343 451 1331 397',3.1,pale);
 stroke(g,'M621 412Q666 374 709 373M1165 209Q1267 103 1359 80M1331 369Q1350 428 1330 474',3.3,amber)
}
function portrait(g,tiny){
 paint(g,face,tiny?'#092c2b':ink);
 stroke(g,'M1385 75L1401 67Q1408 22 1428 5Q1436 31 1428 59L1451 61Q1478 17 1491 17Q1496 47 1475 82Q1512 94 1525 129L1533 168Q1551 206 1599 250Q1607 274 1589 294L1570 295Q1551 315 1536 289L1451 233Q1398 240 1383 198',tiny?13:4.2,tiny?ivory:amber);
 if(tiny){dot(g,1477,147,10,ivory);stroke(g,'M1557 267l10 -6M1415 188Q1427 213 1453 210',8,ivory);return}
 paint(g,'M1390 172Q1397 105 1449 94L1474 113Q1443 111 1438 134Q1399 188 1472 194L1450 218Q1391 222 1390 172 M1410 60L1426 20L1422 58 M1458 57L1484 30L1470 69Z',jade);
 paint(g,'M1478 79L1518 125Q1523 165 1575 230L1594 249L1589 269Q1542 214 1513 166L1513 177L1495 122L1502 134Z','#f6e8c7');
 paint(g,'M1454 181Q1479 162 1503 173L1551 238Q1524 202 1454 181 M1477 226L1529 243L1547 282Z',jade);
 paint(g,'M1417 127Q1398 166 1415 188Q1424 206 1451 208Q1396 219 1397 173Q1395 154 1417 127',aqua);
 paint(g,'M1444 117Q1455 81 1473 81Q1492 87 1504 111Q1483 95 1470 99Q1462 116 1444 117',aqua);
 stroke(g,'M1389 187Q1391 150 1416 125M1445 141Q1465 118 1492 133M1466 157Q1488 162 1493 148M1488 210L1522 228',3.4,pale);
 paint(g,'M1454 145Q1474 124 1491 146Q1475 161 1454 145Z',amber);
 ellipse(g,1473,144,10,7,ink);dot(g,1478,141,3.4,'#fffbee');
 paint(g,'M1535 246Q1553 221 1584 246Q1593 267 1580 286L1558 290L1536 276Z',aqua);
 paint(g,'M1552 263Q1551 244 1566 247Q1581 250 1573 265Q1561 254 1552 263',ink);
 stroke(g,'M1550 256Q1566 231 1577 257M1524 259Q1533 273 1559 281',3.1,pale);
 stroke(g,'M1534 270Q1550 288 1579 287',5,ink);
 stroke(g,'M1551 291L1568 295M1518 126Q1536 187 1576 224',3.4,ivory);
 paint(g,'M1419 63Q1476 53 1493 82Q1463 72 1433 102L1441 84Q1412 105 1383 103Z',ink);
 stroke(g,'M1399 87Q1432 55 1474 73M1434 89L1456 73',2.5,pale)
}
// 围巾两端共用颈结。横截面沿风向传播，折痕、织纹和流苏跟随同一块布。
// 运动轮廓只用临时路径，避免在静态路径表中不断加入新帧。
function mufflerEnd(g,a,near,tiny){
 const n=16,sections=[],len=near?494:343;
 const wind=a+.86;
 for(let i=0;i<=n;i++){
  const u=i/n,v=u*len/494,delay=wind-7.1*v;
  const wave=(18+17*v)*sin(delay)*cue(v,0,.32)+9*v*sin(a-2.4*v-1.6);
  const y=262-63*smooth(v)+(near?wave:8+smooth(u)*(55+5*sin(delay-1.3))+.78*wave);
  const half=near?15+13*cue(u,0,.32)+4*sin(PI*u)+3*sin(delay-1)-5*cue(u,.72,1):
                  11+9*cue(u,0,.26)+2*sin(delay-.6);
  const x=1138-len*u+u*u*(7*sin(delay-.8)+5*sin(a-.4));
  const slant=near?u*(2-9*cos(delay)):-u*(2+6*cos(delay));
  sections.push([x,y,half,slant])
 }
 // 用同一组截面画正面、卷边和沿布面渐隐的褶线。t 从上边缘的 -1 走到下边缘的 1。
 function point(i,t){
  const [x,y,w,s]=sections[i];
  return [x+s*t+4*(i/n)**6*(t*t-1),y+w*t]
 }
 function edge(p,start,end,f,first){
  const dir=start<end?1:-1;
  let prev=point(start,f(start/n));
  if(first)p.moveTo(...prev);else p.lineTo(...prev);
  for(let j=start+dir;j!==end+dir;j+=dir){
   const k=point(j,f(j/n));
   p.quadraticCurveTo(prev[0],prev[1],(prev[0]+k[0])*.5,(prev[1]+k[1])*.5);
   prev=k
  }
  p.lineTo(...prev)
 }
 function fold(top,bottom,color,start=0,end=n){
  const p=new Path2D();
  edge(p,start,end,top,true);
  if(end===n){
   const t=(top(1)+bottom(1))*.5;
   const [x,y]=point(n,t);
   p.quadraticCurveTo(x-4,y,...point(n,bottom(1)))
  }
  edge(p,end,start,bottom,false);p.closePath();paint(g,p,color)
 }
 fold(()=>-1,()=>1,near?'#d9362a':'#992132');
 if(tiny){
  if(near)fold(()=>-1,()=>-.5,'#ff995c');
  return
 }
 const turn=u=>.53+.19*sin(wind-7.1*u+.9)-.23*cos(PI*2*u);
 fold(()=>-.99,turn,near?fire:'#bf302c');
 if(near){
  fold(()=>-.99,u=>-.79+.1*sin(wind-u*7.1),'#ff8851');
  fold(u=>-.73+.31*cos(PI*u),u=>-.73+.31*cos(PI*u)+.42*(1-u*2)**2,'#c82a2b',0,8);
  fold(u=>.34-.44*u,u=>.34-.44*u+.5*(1-1.6*u)**2,'#ad1f2b',0,10);
  fold(u=>1-.17*(1+sin(7.1*u-wind)),()=>1,'#b2222c');
  fold(u=>-.92,u=>-.92+.09*sin(PI*u),'#ffd597')
 }else{
  fold(()=>.7,()=>1,'#7d2030');
  fold(()=>-.97,u=>-.78+.08*sin(4*u),'#e35539')
 }
 // 米金双道织边和短穗，缝线不会在大幅度飘动时脱离布角。
 const at=(d,t)=>{
  const [x,y]=point(n,t),[x0,y0]=point(n-1,t);
  return [x+(x0-x)*d,y+(y0-y)*d]
 };
 function binding(d,width,col){
  const p=new Path2D(),lo=d-width*.5,hi=d+width*.5;
  p.moveTo(...at(lo,-1));
  p.quadraticCurveTo(...at(lo-.12,0),...at(lo,1));
  p.lineTo(...at(hi,1));p.quadraticCurveTo(...at(hi-.12,0),...at(hi,-1));
  p.closePath();paint(g,p,col)
 }
 binding(.85,.33,near?'#ffdb8d':'#e48c59');
 if(near)binding(1.34,.105,'#ffbc72');
 for(let i=0;i<6;i++){
  const t=-.85+.34*i,p=new Path2D();
  const [x,y]=at(.06,t),[tx,ty]=at(-.47-.08*cos(2*i),t);
  p.moveTo(x,y);p.quadraticCurveTo((x+tx)/2-4,y,tx-2,ty+4*sin(a-.4+i*.38));
  stroke(g,p,near?5.3:4.55,near?(i<3?'#ec4830':'#c62a2b'):'#9f2430')
 }
}
function scarfWrap(g,a,tiny){
 const wine='#8d2131',ruby='#c92c2b',coral='#ff8850',gold='#ffd58a';
 // 贴合颈线的内层、向上翻卷的外层和结下投影。
 paint(g,'M1111 255Q1124 230 1143 224C1167 239 1205 284 1289 294Q1320 296 1340 288Q1343 304 1338 319L1337 357C1277 377 1171 345 1111 284Z',wine);
 paint(g,'M1118 256Q1122 230 1146 221C1198 268 1269 302 1341 285Q1348 302 1338 321C1280 345 1162 295 1118 256Z',ruby);
 paint(g,'M1124 246Q1133 225 1146 221Q1233 303 1341 285C1265 315 1190 269 1162 254Z',fire);
 paint(g,'M1131 238Q1138 223 1146 221Q1182 252 1221 267Q1174 252 1147 230Z',coral);
 paint(g,'M1132 262C1181 286 1245 334 1339 310Q1345 319 1336 339L1337 357C1269 372 1178 343 1132 295Z',ruby);
 paint(g,'M1144 269C1200 296 1264 329 1340 308Q1344 320 1339 329C1243 355 1165 301 1144 269Z',fire);
 if(!tiny){
  paint(g,'M1148 279Q1156 318 1232 346Q1167 328 1122 290Z M1337 348Q1324 356 1292 356L1337 357Z',wine);
  paint(g,'M1164 280Q1258 326 1340 308C1281 335 1208 309 1164 280Z',coral);
  stroke(g,'M1196 296Q1275 327 1339 309',3.8,gold);
  stroke(g,'M1216 268Q1276 295 1338 286',3.5,'#ffad66');
  stroke(g,'M1219 334Q1255 348 1292 346',3.3,'#eb5635')
 }
 // 围巾结的两条折边分别压住长端和短端。
 paint(g,'M1094 276Q1104 242 1130 234Q1144 230 1168 245Q1182 264 1162 304Q1154 314 1128 307Q1097 301 1094 276Z',wine);
 paint(g,'M1100 262Q1110 233 1144 233L1167 244Q1143 257 1133 301Q1108 302 1095 280Z',fire);
 if(tiny)return;
 paint(g,'M1100 269Q1109 235 1141 233Q1116 247 1112 276Z',coral);
 paint(g,'M1103 287Q1128 246 1168 245C1143 256 1132 279 1132 302Q1111 298 1103 287Z',ruby);
 paint(g,'M1124 301Q1127 269 1168 245Q1183 264 1157 303Q1142 309 1124 301Z',fire);
 paint(g,'M1124 301Q1126 267 1168 245C1145 267 1137 270 1131 303Z',coral);
 stroke(g,'M1101 257Q1115 235 1135 235M1146 262L1162 249',3.4,gold);
 // 小铜铃由吊环穿在围巾下沿，摆轴固定，不随布尾漂移。
 g.save();g.translate(1311,351);g.rotate(.46+.25*sin(a-1.15));
 ellipse(g,0,7,6,10,null,'#e9a44d',5);
 dot(g,0,30,19,'#87432b');dot(g,-1,29,17.3,'#e09a3e');
 paint(g,'M-17 27Q-12 9 3 13Q16 17 16 29Q2 39 -17 27Z','#ffce68');
 stroke(g,'M-17 27Q-1 32 16 27',3.2,'#fff0bc');
 stroke(g,'M-12 21Q-10 17 -5 17',4.2,'#fff8d7');
 dot(g,2,36,3.9,'#693725');stroke(g,'M2 36L2 46',3,'#693725');
 g.restore()
}
// 影像层仅作视觉示意，和皮肤共用肩、膝、球节及蹄冠坐标。
const bodyNodes=[[557,482],[680,384],[733,497],[812,371],[913,481],[1033,356],[1112,508],[1210,421],[1304,361],[1171,271],[1292,159],[1396,119],[1352,200],[964,567]];
const headNodes=[[1396,119],[1419,42],[1471,144],[1572,268],[1447,212]];
function star(g,x,y,r=8){
 dot(g,x,y,r*2.3,'#ffc86938');
 dot(g,x,y,r*.78,'#fff5cc');
 if(r>7){g.save();g.translate(x,y);g.scale(r,r);
 paint(g,'M0 -3Q.15 -.28 2.5 0Q.2 .17 0 3Q-.2 .17 -2.5 0Q-.15 -.28 0 -3','#ffe9a9');g.restore()}
}
function connect(g,p,starry,near){
 g.beginPath();
 for(let i=0;i<p.length;i++)g.lineTo(p[i][0],p[i][1]);
 g.lineJoin='round';g.lineWidth=starry?3:14;
 g.strokeStyle=starry?'#ffdb90':'#b4efde';g.stroke();
 if(!starry){g.strokeStyle='#4e9591';g.lineWidth=4;g.stroke()}
 for(let i=0;i<p.length;i++){
  const [x,y]=p[i];
  if(starry)star(g,x,y,i%2&&near?8:5);
  else {dot(g,x,y,i>2?10:14,'#b6efe2');dot(g,x,y,5,'#f1fff3')}
 }
}
function layers(g,r,stars,alpha){
 g.save();g.globalAlpha=alpha;
 // 在轮廓内降低局部亮度，免去大面积透明覆盖和滤镜。
 paint(g,outline,stars?'#081d27e3':'#0b3c41de');
 // 扫描时保留半透明的颈结与铃铛，避免围巾在颈部轮廓上突然截断。
 g.globalAlpha=alpha*.23;
 scarfWrap(g,r.step*TAU,false);
 for(let k=0;k<4;k++){
  const l=r.legs[k];g.globalAlpha=alpha*(l.near?1:.54);
  connect(g,[l.front?[1120,365]:[712,394],...l.points],stars,l.near)
 }
 g.globalAlpha=alpha;
 if(stars){
  stroke(g,'M557 482L680 384 733 497 812 371 913 481 1033 356 1112 508 1210 421 1304 361 1171 271 1292 159 1396 119 1352 200 1171 271 1033 356 812 371 680 384M733 497L913 481 964 567 1112 508 913 481M1033 356L1210 421 1171 271',2.6,'#ffda86');
  bodyNodes.forEach(([x,y],j)=>star(g,x,y,j%3===1?10:5.8));
  g.save();swivel(g,1415,152,r.head);
  connect(g,headNodes,true,true);stroke(g,'M1447 212L1396 119 1471 144',2,amber);g.restore()
 }else{
  paint(g,'M648 388Q705 333 777 365L824 382L773 410L757 446L726 431L681 476L651 436Z','#9bd8ca','#e4ffed',3);
  ellipse(g,705,406,25,19,'#386966');
  g.beginPath();
  for(let i=0;i<15;i++){
   const u=i/14,x=823+u*295,y=395-37*u*u,h=121+55*sin(u*PI);
   g.moveTo(x,y);g.bezierCurveTo(x-64+u*47,y+46,x-13+u*10,y+h-8,x+4+u*30,y+h)
  }
  g.strokeStyle='#8ccbc4';g.lineWidth=9;g.stroke();
  g.strokeStyle='#d5f5e3';g.lineWidth=3.2;g.stroke();
  stroke(g,'M756 380Q1019 413 1110 354Q1260 258 1400 143',14,'#85c7bd');
  stroke(g,'M756 376Q1019 409 1110 350Q1260 254 1400 139',6,'#e1ffec');
  for(let i=0;i<=28;i++){
    const u=i/28,dx=764+626*u,v=max(0,(u-.47)/.53),dy=379+9*sin(PI*u*1.84)-235*pow(v,1.17);
    g.save();g.translate(dx,dy);g.rotate(-.75*cue(u,.4,.73));paint(g,'M-8 -8L-6 -29L1 -12L8 -11L8 12L-9 11Z','#a0d3c6');g.restore()
  }
  paint(g,'M1130 321L1085 353L1174 415Q1191 419 1192 398Z','#95c7bd','#d3f6e7');
  g.save();swivel(g,1415,152,r.head);
  paint(g,'M1389 145Q1409 83 1468 99L1503 138L1510 170L1579 253L1555 262L1487 206L1443 192Q1392 192 1389 145Z','#bce6d6');
  dot(g,1468,148,18,'#194c4c');
  stroke(g,'M1407 164Q1416 216 1458 212L1546 278L1568 278',12,'#bce6d6');
  stroke(g,'M1499 186L1543 242',7,'#327574');
  stroke(g,'M1480 207l-5 10M1490 214l-5 10M1500 221l-5 10M1510 228l-5 10',6,ivory);g.restore()
 }
 g.restore()
}
function horse(g,r,tiny=false,bank=0){
 const a=r.step*TAU;
 g.save();g.lineCap='round';g.lineJoin='round';
 swivel(g,920,435,r.pitch);
 plume(g,612,426,554,88,65,54,a-.34,0,tiny);
 legs(g,r,false,tiny,bank);
 plume(g,1409,94,462,21,39,31,a-.1,1,tiny);
 if(!tiny)plume(g,1249,192,411,-53,25,30,a-.45,1,tiny);
 torso(g,tiny);
 legs(g,r,true,tiny,bank);
 // 用鬐甲与臀部的收边遮住肢段的起点。
 if(!tiny){
  paint(g,'M549 467Q596 345 721 342Q790 347 816 416Q821 512 682 549Q736 500 746 448Q638 470 564 525Z',shade);
  paint(g,'M559 466Q595 359 713 343Q769 346 797 375Q714 343 635 446L650 435Q628 476 562 491Z',jade);
  paint(g,'M574 433Q633 338 744 345Q664 351 606 406L624 399Z',aqua);
  paint(g,'M636 532Q759 441 746 394Q770 467 636 532 M792 384Q835 443 758 518Q801 452 792 384',jade);
  stroke(g,'M558 437Q623 317 766 337M582 427Q605 389 649 375',3.1,pale);
  stroke(g,'M773 355Q850 425 777 506M659 549Q720 535 765 477',3.1,aqua);
  paint(g,'M1100 390Q1202 313 1292 383Q1332 504 1201 527Q1139 508 1123 457Z',shade);
  paint(g,'M1101 388Q1165 322 1267 368Q1172 347 1156 447L1153 475Q1126 420 1168 369Z',jade);
  paint(g,'M1224 388Q1305 373 1308 416Q1304 479 1254 497Q1306 424 1224 388',aqua);
  stroke(g,'M1110 383Q1170 330 1259 367M1323 399Q1336 460 1286 504',3.5,pale);
  stroke(g,'M1169 442Q1171 474 1199 497M1199 420Q1228 393 1266 427',3.5,aqua)
 }
 g.save();swivel(g,1415,152,r.head);portrait(g,tiny);g.restore();
 mufflerEnd(g,a,false,tiny);
 mufflerEnd(g,a,true,tiny);
 scarfWrap(g,a,tiny);
 g.restore()
}
// 清晨的雪场。山体按峰脊分明暗，缆车悬挂在同一条弧线上。
// 远景仅在布局变化时重画，林带和雪坡各复用一份连续的图案。
function winterSeed(n){
 return ()=>{n=(Math.imul(1664525,n)+1013904223)>>>0;return n/4294967296}
}
function poly(g,pts,c){
 g.beginPath();for(const p of pts)g.lineTo(p[0],p[1]);g.closePath();g.fillStyle=c;g.fill()
}
function stripe(g,x,y,w,h,c){g.fillStyle=c;g.fillRect(x,y,w,h)}
function fade(g,y1,y2,colors){
 const b=g.createLinearGradient(0,y1,0,y2);for(const [k,c] of colors)b.addColorStop(k,c);return b
}
function onSheet(el,w,h,pixelLimit){
 const q=min(1.35,devicePixelRatio||1,sqrt(pixelLimit/(w*h)));
 el.width=Math.ceil(w*q);el.height=Math.ceil(h*q);el.style.width=w+'px';el.style.height=h+'px';
 const g=el.getContext('2d');g.setTransform(el.width/w,0,0,el.height/h,0,0);
 g.lineJoin='round';g.lineCap='round';return g
}
function fir(g,x,y,h,kind=0,side=1){
 const palettes=[
  ['#658d96','#91b5b7','#c3dbd9','#ecf4e9'],
  ['#34606b','#56818a','#a7c9ce','#edf6f0'],
  ['#225360','#40737b','#94bdc3','#f4f9f1'],
  ['#153e4b','#28606a','#85adb8','#f1f9f6']
 ];
 const [lo,mid,ice,snow]=palettes[kind];
 g.save();g.translate(x,y);g.scale(h*.01*side,h*.01);
 stripe(g,-1.6,-23,3.2,24,lo);
 for(let i=4;i>=0;i--){
  const width=5.2+i*2.52,bottom=-72+i*16.5,top=bottom-(i?32:28);
  const a=width,b=bottom,t=top;
  poly(g,[[0,t],[a*.46,b-16],[a,b-2],[a*.55,b-5],[a*.72,b+2],[1,b-3],[-a*.67,b+2],[-a*.55,b-4],[-a,b-1],[-a*.48,b-16]],lo);
  poly(g,[[0,t],[a*.53,b-13],[a,b-2],[a*.41,b-7],[a*.52,b-1],[0,b-5],[a*.12,b-13]],mid);
  poly(g,[[0,t-1],[-a*.41,b-16],[-a*.89,b-6],[-a*.48,b-10],[-a*.50,b-7],[0,b-13],[a*.18,b-9],[a*.53,b-10],[a*.88,b-6],[a*.36,b-18]],ice);
  poly(g,[[0,t-1],[a*.57,b-12],[a*.92,b-6],[a*.51,b-8],[a*.22,b-13],[0,b-10],[-a*.22,b-12],[-a*.71,b-9],[-a*.32,b-16]],snow)
 }
 g.restore()
}
function chalet(g,x,y,z){
 g.save();g.translate(x,y);g.scale(z,z);
 paint(g,'M-64 -119L48 -119L88 -70V0H-70V-68Z','#83462f');
 stripe(g,44,-84,97,84,'#63352a');
 for(let i=0;i<6;i++)stripe(g,-66,-67+i*11,205,2,'#482f2b66');
 paint(g,'M-59 -78L-13 -121L36 -77Z','#ae623b');
 paint(g,'M38 -80L-14 -133L82 -133L153 -80Z','#436272');
 paint(g,'M45 -91L-14 -135L84 -135L149 -90Z','#b3d5df');
 stripe(g,86,-139,16,39,'#904e33');stripe(g,86,-138,6,36,'#bf7553');
 stripe(g,83,-143,23,8,'#fcf5e3');
 paint(g,'M-84 -74L-16 -142L62 -77L50 -69L-16 -125L-78 -66Z','#422e28');
 paint(g,'M-87 -78L-18 -149Q-11 -152 5 -146L79 -146Q89 -147 89 -138L144 -89Q164 -90 157 -76L60 -76L-16 -135L-78 -70Q-94 -66 -87 -78','#fff9e9');
 paint(g,'M83 -135L137 -86L67 -86L9 -135Z','#e7f5ef');
 for(let [a,b] of [[-51,-57],[9,-57],[62,-59],[103,-59],[-25,-94]]){
  stripe(g,a-3,b-3,24,28,'#55392a');stripe(g,a,b,18,22,'#ffbf68');
  stripe(g,a+3,b+1,14,20,'#ffe0a0');stripe(g,a+8,b,2,22,'#9b603a');stripe(g,a,b+9,18,2,'#9b603a');
  stripe(g,a-4,b+22,26,3,'#fdf8ea')
 }
 stripe(g,-24,-46,25,46,'#492f28');stripe(g,-20,-43,15,44,'#7a4f3c');
 paint(g,'M-90 -2Q-27 -14 5 -8Q67 -16 130 -9L180 9H-107Z','#eef4ee');
 stroke(g,'M94 -151C92 -170 119 -171 140 -178Q166 -185 186 -204',8,'#ffffffa1');
 stroke(g,'M120 -187Q150 -190 174 -205',3.6,'#ffffffbb');
 g.restore()
}
// 缆车和缆索属于一次绘制的远景。夹具沿钢缆切线转动，悬臂下的车厢保持垂直。
function liftCar(g,x,y,s,slope,near){
 const steel='#1b414d',lit='#638a91',cream='#fffae9';
 g.save();g.translate(x,y);g.scale(s,s);g.lineCap='round';g.lineJoin='round';
 if(!near)g.globalAlpha=.91;
 g.save();g.rotate(slope);
 stroke(g,'M-17 1H17M-11 -3L-6 5H6L11 -3',4.2,steel);
 for(const k of [-11,11]){
  dot(g,k,-3.6,4.55,steel);dot(g,k,-3.6,2.4,'#98bcc2');dot(g,k,-3.6,1.1,steel)
 }
 stripe(g,-6,-5,12,10,steel);stripe(g,-5,-4,10,2.6,'#e8ae61');
 g.restore();
 stroke(g,'M0 2L-13 17Q-18 23 -10 26L0 29V36',5.6,steel);
 stroke(g,'M1 3L-11 17Q-14 20 -12 22',1.7,lit);
 dot(g,0,1,4.5,steel);dot(g,0,1,2,'#d2e0d9');
 paint(g,'M-19 38L-13 32H12L20 38Z',steel);
 stroke(g,'M-12 34H8',1.8,lit);
 // 弧形底盘和向背光面收拢的红色搪瓷裙板。
 paint(g,'M-36 104L-28 115Q-6 121 29 116L38 105Z',steel);
 stroke(g,'M-21 116L22 115',2.4,'#607f83');
 const shell='M-37 43Q-33 38 -25 38L30 39Q39 40 42 48C49 62 53 89 43 103Q39 109 31 111L-20 113Q-44 110 -47 97Q-54 70 -37 43Z';
 paint(g,shell,'#a3312d',steel,3.2);
 paint(g,'M-21 43L29 41Q39 40 42 51Q53 82 42 102Q38 109 28 109L-22 111Q-33 84 -21 43','#df442e');
 paint(g,'M-26 85L47 83Q47 98 40 103L-21 106Z','#f46139');
 paint(g,'M34 84L47 83Q47 99 40 104L33 107Q39 98 34 84Z','#d5412e');
 paint(g,'M-47 84L-26 87L-22 107Q-44 106 -47 96Z','#bb382d');
 // 全景窗。背光面的侧窗更深，向阳的两扇窗映着浅蓝色山脊。
 const glass='M-37 50L39 50Q47 67 46 85L-26 88L-47 83Q-47 64 -37 50Z';
 paint(g,glass,steel);
 paint(g,'M-35 54L-25 55L-29 83L-44 80Q-43 65 -35 54Z','#45737e');
 paint(g,'M-21 55L6 55V83L-25 84Q-25 64 -21 55Z M11 55L36 54Q42 66 42 81L11 83Z',
       fade(g,54,84,[[0,'#417182'],[.58,'#79adb5'],[1,'#a8cecd']]));
 paint(g,'M-24 73L-16 67L-13 69L-5 61L0 68L6 64V83L-25 84Z M11 68L17 71L26 60L31 67L34 66L41 74L42 81L11 83Z','#b6d8d1');
 paint(g,'M-25 80L-13 74L-10 76L-4 72L6 80V84L-25 85Z M11 78L17 73L21 75L31 70L42 75V82L11 84Z','#42737a');
 paint(g,'M-20 55H-9L-24 75Q-24 63 -20 55Z M-4 55H1L-19 82H-23Z M19 55H28L11 77V65Z M-35 55L-31 55L-43 73Z','#e9f5e5ad');
 stroke(g,'M-26 87L45 84M-27 87L-47 82',3.1,steel);
 stroke(g,'M-26 89L44 86M-46 84L-26 89',1.9,'#ffcb78');
 // 弯檐积雪、铝合金窗框和门边密封条。
 paint(g,'M-42 50L-36 40Q-32 35 -15 35L25 35Q39 35 44 49L40 52L-24 53Z',steel);
 paint(g,'M-41 47Q-35 35 -19 36Q-8 33 5 35Q26 33 33 37L40 46L-19 48Z','#c0d8d6');
 paint(g,'M-27 46Q-23 36 -14 36Q-2 33 9 35Q24 34 32 37Q38 39 40 46Z',cream);
 stroke(g,'M-25 49H39',2.2,'#fc9152');
 stroke(g,'M-24 53Q-32 87 -21 106',2.7,steel);
 stroke(g,'M-39 97L-25 101M-25 101L-7 100M25 99L42 98',2.3,'#ffcb78');
 // 同色双峰徽记与挂在侧舱上的雪板。
 paint(g,'M-5 102L4 91L9 97L15 90L24 101H19L15 96L10 102H6L3 97L0 102Z',cream);
 if(near){
  for(const dx of [-6,0]){
   g.save();g.translate(dx,0);
   stroke(g,'M-36 99L-48 54Q-50 45 -47 44',4.4,steel);
   stroke(g,'M-49 50L-46 60',2.7,'#ffb355');
   stroke(g,'M-44 68L-42 75',2.6,'#91bdc0');g.restore()
  }
  paint(g,'M-51 87L-34 90L-31 104L-47 101Z',steel);
  stroke(g,'M-49 89L-35 92',2.5,lit)
 }
 g.restore()
}
function drawRopeway(g,w,h){
 // 窄屏从标志与跳跃按钮的空隙穿过，在车厢上方逐渐放缓。
 const m=min(w,h),narrow=w<525;
 const X=narrow?[.441,.546,.774,1]:[.46,.64,.82,1];
 const Y=narrow?[-.014,.191,.195,.263]:[-.014,.117,.214,.276];
 const point=([a,b,c,d],u)=>a*(1-u)**3+3*b*u*(1-u)**2+3*c*u*u*(1-u)+d*u**3;
 const tangent=([a,b,c,d],u)=>(b-a)*(1-u)**2+2*(c-b)*u*(1-u)+(d-c)*u*u;
 g.beginPath();g.moveTo(w*X[0],h*Y[0]);
 g.bezierCurveTo(w*X[1],h*Y[1],w*X[2],h*Y[2],w*X[3],h*Y[3]);
 g.strokeStyle='#33545fc9';g.lineWidth=max(.9,min(2,m/620));g.stroke();
 for(const [u,near] of [[narrow?.567:.46,false],[narrow?.797:.748,true]]){
  const slope=Math.atan2(h*tangent(Y,u),w*tangent(X,u));
  liftCar(g,w*point(X,u),h*point(Y,u),m*(near?.00072:.00046),slope,near)
 }
}
function* winter(g,w,h){
 const rand=winterSeed(2841),m=min(w,h),sunX=w*.724,sunY=h*.338;
 stripe(g,0,0,w,h,fade(g,0,h*.61,[[0,'#9bccd6'],[.3,'#c5e6e6'],[.62,'#ffebc6'],[1,'#ffc791']]));
 const halo=g.createRadialGradient(sunX,sunY,0,sunX,sunY,m*.308);
 halo.addColorStop(0,'#fff3be');halo.addColorStop(.47,'#fff3c674');halo.addColorStop(1,'#fff8df00');
 stripe(g,0,0,w,h*.62,halo);
 dot(g,sunX,sunY,m*.048,'#fffefa');
 g.save();g.scale(w/1000,h/1000);
 paint(g,'M-10 292Q16 277 47 279Q53 265 96 274Q119 268 149 286L242 293Z M588 356Q625 346 656 352Q692 339 709 345Q737 349 748 359Z M759 320L839 309Q850 288 888 293Q921 286 929 276Q986 253 1020 292L1020 319Z','#fff7dfb3');
 stroke(g,'M-26 308H188M535 368L730 367M762 335L997 332',2.1,'#fffdf196');
 g.restore();
 for(let [u,v,k] of [[.547,.327,.9],[.581,.306,.71],[.614,.323,.47]]){
  g.save();g.translate(w*u,h*v);g.scale(k*m/890,k*m/890);
  paint(g,'M-14 -6Q-5 -6 0 -1Q6 -8 14 -8Q5 -4 0 3Q-6 -4 -14 -6','#446669');g.restore()
 }
 yield;
 drawRopeway(g,w,h);
 yield;
 g.save();g.scale(w/1000,h/1000);
 // 同一座峰的向阳面、背光面、雪檐与碎石纹。
 function peak(x,y,wide,rise,kind){
  const tones=[['#aec6c6','#dee0cf','#fff3db','#d3d8ce'],['#789fb3','#b6d2d6','#fff3d9','#e6ece4'],['#527e94','#95b8c5','#f7f1dc','#dfebeb']][kind];
  const [shadow,side,snow,blue]=tones;
  g.save();g.translate(x,y);g.scale(wide/550,rise/310);
  paint(g,'M-325 326L-215 201L-192 194L-112 107L-87 98L-52 54L-32 43L0 0L41 52L55 56L98 106L117 118L141 133L161 163L187 179L228 224L247 230L338 326Z',side);
  paint(g,'M0 0L41 52L55 56L98 106L117 118L141 133L161 163L187 179L228 224L247 230L338 326L117 324L84 244L20 158L37 164L4 88L-9 75L10 80L-9 29Z',snow);
  paint(g,'M0 0L-6 39L15 85L-42 134L-33 111L-66 139L-57 113L-135 190L-75 115L-110 135L-151 179L-141 151L-211 209L-192 194L-112 107L-87 98L-52 54L-32 43Z',blue);
  paint(g,'M-249 265L-157 169L-173 199L-121 156L-137 187L-112 169L-151 232L-193 247L-169 220Z M-172 282L-81 152L-87 181L-59 165L-24 120L-34 156L0 133L-25 204L-22 184L-61 225L-52 204L-114 250L-102 225Z M-64 93L-18 33L-39 78L-26 68L-57 110L-50 91Z M-50 287L6 195L10 225L22 218L56 281L19 255L18 272Z',shadow);
  paint(g,'M12 33L87 116L55 97L115 179L66 150L75 173L38 113L45 117Z M98 136L153 190L139 187L212 259L167 237L171 251L139 216L144 234Z M71 171L90 207L131 244L100 233Z',blue);
  paint(g,'M-256 253L-183 193L-214 226L-210 218Z M-102 194L-51 130L-83 190L-81 173Z M-4 25L-20 71L-13 63L-32 115L13 81Z M-59 122L-89 161L-70 129Z M22 82L71 164L38 131Z',snow);
  g.restore()
 }
 peak(85,391,620,277,0);peak(430,369,690,320,0);peak(875,369,664,331,0);
 peak(265,420,710,330,1);peak(656,395,544,285,1);
 peak(836,334,622,374,2);peak(1000,416,528,305,1);peak(-53,338,620,353,2);
 g.restore();
 stripe(g,0,h*.43,w,h*.29,fade(g,h*.43,h*.72,[[0,'#f5fbfa00'],[.8,'#fff7e7bf'],[1,'#fbf3e4']]));
 yield;
 for(let i=0;i<3;i++){
  const y=h*(.544+.062*i),tone=['#9ebdc4','#6d99a5','#42747f'][i];
  const ridge=x=>y+h*(.043*sin(x/w*6.5+i*.7-.8)+.013*cos(x/w*12-i));
  g.beginPath();g.moveTo(0,h);
  for(let x=0;x<=w+5;x+=4)g.lineTo(x,ridge(x));
  g.lineTo(w,h);g.fillStyle=tone;g.fill();
  g.fillStyle=tone;g.beginPath();
  for(let j=0;j<164;j++){
   let x=w*j/163,z=(.012+.037*rand())*(1+i*.3)*m,Y=ridge(x)+3;
   g.moveTo(x-z*.22,Y);g.lineTo(x,Y-z);g.lineTo(x+z*.22,Y)
  }
  g.fill()
 }
 yield;
 // 重复林带在远峰下缓慢后移。保留一处山间木屋。
 const forest=onSheet(grove,2*w,h*.437,1150000);
 grove.style.top=h*.421+'px';
 const trees=[];
 for(let i=0;i<56;i++){
  const x=w*(i+rand()*.68)/56;
  if(x>w*.705&&x<w*.911)continue;
  const z=(.059+rand()**1.65*.157)*m;
  trees.push([x,z,rand()>.5?1:-1])
 }
 for(let j=0;j<2;j++){
  forest.save();forest.translate(j*w,0);forest.beginPath();forest.rect(0,0,w,h);forest.clip();
  const hill=x=>h*(.253+.034*sin(TAU*(x/w+.28))-.026*cos(2*TAU*x/w));
  forest.beginPath();forest.moveTo(-1,h*.43);
  for(let k=0;k<=100;k++){const x=w*k/100;forest.lineTo(x,hill(x))}
  forest.lineTo(w+1,h*.432);forest.fillStyle='#e0edf0';forest.fill();
  for(const [x,z,s] of trees){
   for(let wrap=-1;wrap<=1;wrap++){
    if(x+wrap*w < -z*.21||x+wrap*w>w+z*.21)continue;
    fir(forest,x+wrap*w,hill(x)+z*.12,z,1,s)
   }
  }
  chalet(forest,w*.78,hill(.805*w)+m*.014,m/1450);
  for(const [x,z] of [[.009,.22],[.058,.146],[.119,.169],[.71,.107],[.914,.184],[.961,.126]]){
   fir(forest,w*x,hill(w*x)+m*.054,z*m,2);
   if(x<.03)fir(forest,w*(1+x),hill(w*x)+m*.054,z*m,2)
  }
  forest.restore()
 }
 yield;
 // 前景落雪坡。雪痕与障碍来自同一条移动轨道。
 const trackWidth=w*1.12,top=h*.115,depth=h*.45;
 const snow=onSheet(trail,2*trackWidth,depth,950000);
 trail.style.transformOrigin='0 0';
 const strokes=Array.from({length:103},()=>[rand(),rand(),rand(),rand()]);
 const snowColor=fade(snow,0,depth,[[0,'#fffdf0'],[.32,'#f5fbf6'],[.66,'#d2e9f0'],[1,'#b3d3e0']]);
 for(let part=0;part<2;part++){
  snow.save();snow.translate(part*trackWidth,0);
  snow.beginPath();snow.moveTo(-1,depth);
  for(let j=0;j<=130;j++){
   const x=j/130;snow.lineTo(trackWidth*x,h*(.038+.012*cos(x*TAU)+.009*sin(x*TAU*2)))
  }
  snow.lineTo(trackWidth+.5,depth);snow.fillStyle=snowColor;snow.fill();
  for(const [u,v,r,k] of strokes){
   const x=trackWidth*u,y=h*(.072+v*.35);
   snow.fillStyle=k<.58?'#fffdf1c9':'#96bdce60';snow.fillRect(x,y,(.009+.109*r*r)*w,.6+v*r*2.5)
  }
  snow.save();snow.scale(trackWidth/1000,h/1000);
  paint(snow,'M0 149Q119 151 296 142L123 154L68 151L0 156Z M439 100L670 94L571 100Z M556 223L739 202L704 214L972 197L770 223L842 210Z M302 242L481 228L472 232L644 221L380 248Z','#a7cbd660');
  paint(snow,'M44 199L551 163L303 192L348 183Z M711 165L994 146L863 163L887 158Z M174 257L418 244L245 262Z','#ffffffb0');
  snow.restore();snow.restore()
 }
 yield;
 const grain=document.createElement('canvas');grain.width=grain.height=96;
 const ctx=grain.getContext('2d'),p=ctx.createImageData(96,96);
 for(let i=0;i<p.data.length;i+=4){const c=rand()<.5?255:0;p.data[i]=p.data[i+1]=p.data[i+2]=c;p.data[i+3]=rand()*7}
 ctx.putImageData(p,0,0);g.fillStyle=g.createPattern(grain,'repeat');g.fillRect(0,0,w,h);
 prepProps()
}
// 运动方向是屏幕的横轴。两根圆杆横跨雪道，朝远处缩短，露出靠镜头一端的圆形端盖。
// 居中点是马经过栏杆的截面。前后两层共用它作原点，也共用落雪、碰倒时的位移。
const fenceProfile={dx:27,dy:17,top:124,lower:60,radius:13,unit:300};
function buildFence(canvas,near){
 const g=canvas.getContext('2d'),{dx,dy,top,lower,radius}=fenceProfile;
 const pine=near?'#153f47':'#3e6372',tint=near?'#38727a':'#628b95';
 const red=near?'#ec502f':'#bb4b39',ivory=near?'#fff6d9':'#c4dee0';
 g.clearRect(0,0,300,240);
 g.save();g.lineJoin='round';g.lineCap='round';g.translate(150,210);
 if(!near){
  // 沿雪面向左投影，远端底座更小、更冷。
  paint(g,'M-115 18Q-87 -10 -54 -20L93 -19Q87 -3 39 19Z','#638e9e32');
  ellipse(g,dx-9,-dy,78,6,'#58879b52');
  ellipse(g,-dx-10,dy,94,8,'#49768c66')
 }
 g.save();g.translate(near?-dx:dx,near?dy:-dy);
 if(!near)g.scale(.89,.934);
 // 三角侧撑和贴在坡面上的长脚，稳定方向沿马的行进方向。
 paint(g,'M-67 -10L-15 -60H15L67 -10H48L0 -48L-48 -10Z',pine);
 paint(g,'M-65 -12L-17 -61V-53L-58 -12Z M17 -61L65 -12L58 -12L17 -53Z',tint);
 paint(g,'M-83 -3L-72 -17H70L82 -3V0H-83Z',pine);
 paint(g,'M-76 -12L-69 -19H65L73 -12Z',tint);
 paint(g,'M-73 -18Q-58 -26 -46 -20L-20 -19L-18 -16H-76 M15 -18Q29 -24 37 -20Q55 -23 69 -17L15 -15Z','#f8fdf1');
 paint(g,'M-17 -12V-168L-8 -174H19V-15L10 -10Z',pine);
 paint(g,'M-16 -165H9V-14H-16Z',tint);
 paint(g,'M-16 -165H-11V-14H-16Z',pine);
 // 侧面识别色，正面只保留一条受光窄边。
 stripe(g,-17,-166,27,118,ivory);
 stripe(g,10,-168,9,119,near?'#9ec0c0':'#8fadb9');
 for(const y of [-166,-111,-61]){
  stripe(g,-17,y,27,19,red);stripe(g,10,y-2,9,19,near?'#ad3024':'#8e4039')
 }
 paint(g,'M-20 -162V-173L-10 -179H21V-167L10 -162Z',pine);
 paint(g,'M-23 -171Q-22 -183 -12 -183Q8 -191 22 -180L25 -174L13 -170Z','#fffdf0');
 paint(g,'M-80 1Q-72 -10 -56 -6Q-41 -8 -29 1ZM19 1Q35 -5 49 -4Q62 -13 75 -6L89 1Z','#fcfff5');
 for(const y of [top,lower]){
  const yy=near?-y-dy*.09:(-y+dy*.09)/.934;
  if(near){
   // 白边、朱红端盖与铜色销钉。
   dot(g,-3,yy,radius+3,pine);dot(g,-3,yy,radius,ivory);
   dot(g,-3,yy,9,red);dot(g,-2,yy-1,3,'#ffe19c');
  }else dot(g,0,yy,14,pine)
 }
 if(near)stroke(g,'M-8 -33H3',3,'#98babb');
 g.restore();
 if(!near){
  // 下缘压暗、上缘积雪。横杆沿纵深投影，端部中心与两侧托座相交。
  for(const y of [top,lower]){
   const angle=Math.atan2(-dy*1.82,dx*2+3),length=Math.hypot(2*dx+3,dy*1.82);
   g.save();g.translate(-dx-3,-y+dy*.91);g.rotate(angle);
   stripe(g,0,-radius,length,radius*2,'#aa3326');
   stripe(g,0,-radius+1,length,radius*1.58,'#f05531');
   stripe(g,length*.4,-radius,length*.25,radius*2,'#d6ddd3');
   stripe(g,length*.4,-radius,length*.25,radius*1.58,'#fff6da');
   stripe(g,1,-radius-1,length-2,4,'#fff7df');
   g.restore()
  }
 }
 g.restore()
}
function prepProps(){
 buildFence(gate,false);buildFence(frontGate,true);
 const s=puff.getContext('2d'),rand=winterSeed(74901);s.clearRect(0,0,320,160);
 for(let i=0;i<67;i++){
  const x=(rand()-.5)*278,y=rand()*(9+abs(x)*.7);
  dot(s,x+160,140-y,1.7+rand()*5.6,i%4?'#fefefe':'#b0dae6')
 }
}

// 启动与调度。常驻动画不改动表单，也不再对整片天空或雪地逐帧清屏。
const dusk=$('#dusk'),brand=$('#type'),passage=$('#passage'),main=$('main');
const lens=passage.getContext('2d');
const settings=$('#settings'),motion=$('#motion'),options=$('#options'),full=$('#full');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const frameCount=20,startPose=6;
const poses=Array.from({length:frameCount},(_,i)=>strideRig(i/frameCount));
const atlas=new Array(frameCount);
const grove=$('#pines'),trail=$('#powder'),track=$('#track'),gate=$('#hurdle'),frontGate=$('#frontGate'),sh=$('#shade'),puff=$('#puff');
const compact=navigator.deviceMemory<=2||navigator.hardwareConcurrency<=2;
let running=true,playing=!reduced.matches,opening=false,inView=true,speed=MOTION.speed;
let W=0,H=0,elapsed=0,clock=0,then=null,scheduled=0,lastDraw=-100,drawnMode=-1,previous=-1;
let limit=MOTION.fps,misses=0,frames=0;
const VW=1880,VH=1250,DX=40,GROUND=1150;
let scale=1,playRatio=.64,piste=0,lean=0,gw=0,gh=0;
let takeoff=-10,activeRun=false,playTime=-10,returnTime=-10;
let failed=-10,passed=-10,barStart=0,clears=0,drift=0,blowX=0,flash=-10;

function release(){
 for(const tile of atlas)if(tile)tile.width=tile.height=1;
 atlas.fill(null);previous=-1
}
// 把天空、远山、松林与滑道放进不同的刷新间隔，避免首帧集中绘制。
let backdrop=null;
function nextLayer(){
 if(backdrop&&backdrop.next().done)backdrop=null
}
function finishBackdrop(){while(backdrop)nextLayer()}
function dimensions(){
 const w=scene.clientWidth,h=scene.clientHeight;
 if(w<1||h<1)return;
 if(opening)fitShot();
 if(w===W&&h===H)return;
 W=w;H=h;
 const dpr=min(1.4,devicePixelRatio||1,sqrt(1770000/(W*H)));
 valley.width=Math.round(W*dpr);valley.height=Math.round(H*dpr);
 paper.setTransform(valley.width/W,0,0,valley.height/H,0,0);
 scale=min(.714*W/VW,.349*H/1100);
 const aw=VW*scale,ah=VH*scale;
 playRatio=min(.76,.413*W/aw,.249*H/(1100*scale));
 piste=H*.795;lean=min(.093,.118*H/W);
 const pixels=min(compact?510:700,Math.ceil(aw*min(1.5,devicePixelRatio||1)));
 if(pixels!==art.width||art.height!==Math.round(pixels*VH/VW)){
  release();art.width=pixels;art.height=Math.round(pixels*VH/VW)
 }
 Object.assign(art.style,{width:aw+'px',height:ah+'px'});
 sh.style.width=aw*.68+'px';
 track.style.transform='rotate('+lean+'rad)';
 gw=min(W*.118,H*.121);gh=gw*.8;
 gate.style.width=frontGate.style.width=gw+'px';gate.style.height=frontGate.style.height=gh+'px';
 puff.style.width=gw*2+'px';puff.style.height=gw+'px';
 backdrop=winter(paper,W,H);
 if(!opening||elapsed>MOTION.opening*.31)finishBackdrop();
 showTrack(true)
}

// 一个周期最多缓存 20 幅透明小图，按需各画一次。最大原始像素约 25 MiB。
// 只缓存基础奔马，透视、星图仍跟随当前姿势，免去另外两套位图。
function tileFor(i){
 if(atlas[i])return atlas[i];
 const tile=document.createElement('canvas');
 tile.width=art.width;tile.height=art.height;
 const g=tile.getContext('2d'),r=poses[i];
 g.setTransform(tile.width/VW,0,0,tile.height/VH,0,0);
 g.translate(DX,GROUND-r.floor);
 snowDust(g,r);horse(g,r);
 atlas[i]=tile;return tile
}
// 自由奔跑时没有障碍。第一次起跳会拉远镜头，进入雪栏段。
const BAR_SPEED=.69,PLAYER=.319;
let runOffset=startPose/frameCount,jumpFrom=0,fromZoom=0;
function resetTrail(){
 takeoff=failed=passed=flash=playTime=returnTime=-10;
 activeRun=false;fromZoom=drift=clears=0;runOffset=startPose/frameCount;
 previous=drawnMode=-1
}
function zoomAt(t){
 return activeRun?lerp(fromZoom,1,cue(t,playTime,playTime+.66)):1-cue(t,returnTime+.19,returnTime+.91)
}
function progress(t){return clamp((t-takeoff)/MOTION.jump)}
function heightAt(t){const p=progress(t);return 4*p*(1-p)}
function gateAt(t){return 1.085-(t-barStart)*BAR_SPEED}
// 在雪道的局部坐标里判断越栏。屏幕上两立柱的间距来自纵深，实际经过马蹄的是圆杆的截面。
function jumpHeight(){return min(.178*H,.242*W)}
function poseIndex(t){return Math.round(fract(t/CADENCE+runOffset)*frameCount)%frameCount}
function strikesRail(t,offset,size){
 const {top,radius,unit}=fenceProfile;
 const half=radius*gw/unit,barHeight=(top+radius)*gw/unit;
 const lift=heightAt(t)*jumpHeight();
 if(lift>=barHeight)return false;
 // 横杆通过躯干中线时必须处于起跳状态，前后蹄另按当前姿势和离地高度检测。
 if(abs(offset)<=half+40*size)return true;
 const p=progress(t),r=p<1?jumpingRig(p):poses[poseIndex(t)];
 return r.legs.some(leg=>{
  const toe=(leg.capX+DX-VW*.5)*size;
  return abs(offset-toe)<=half+42*size&&lift+leg.clear*size<barHeight
 })
}
function advance(dt){
 clock+=dt;
 const zoom=zoomAt(clock);
 drift+=dt*lerp(STRIDE*scale/(CADENCE*W),BAR_SPEED,zoom);
 if(!activeRun||clock<barStart)return;
 const x=gateAt(clock),size=playRatio*scale,reach=890*size+gw*.05;
 // 仅在四蹄可能经过横杆时补算帧间的位置，防止低帧率和二倍速时穿过细杆。
 if(passed<barStart&&(x-PLAYER)*W<=reach){
  const steps=max(1,Math.ceil(dt*120));
  for(let k=1;k<=steps;k++){
   const t=clock-dt*(1-k/steps),at=gateAt(t),offset=(at-PLAYER)*W;
   if(abs(offset)<=reach&&strikesRail(t,offset,size)){
    activeRun=false;returnTime=failed=flash=t;blowX=at;return
   }
  }
  if((x-PLAYER)*W < -reach){clears++;passed=flash=clock;blowX=x}
 }
 if(x<-.092)barStart=clock+[.96,.67,1.1,.52][clears%4]
}
function prepareFlight(){
 jumpFrom=clock/CADENCE+runOffset;
 runOffset=.362-(clock+MOTION.jump)/CADENCE
}
function jumpingRig(u){
 // 前蹄先折向胸下，后腿蹬开。落地时前肢先伸出，接回支撑期。
 const r=strideRig(jumpFrom+u*1.05+(fract(.362-jumpFrom-1.05+.5)-.5)*cue(u,.56,1));
 r.floor=lerp(r.floor,1009,4*u*(1-u));
 r.pitch=lerp(r.pitch,-.135*cos(PI*u),sin(PI*u)**.8);
 r.c=cos(r.pitch);r.s=sin(r.pitch);
 r.head+=.046*sin(u*TAU);
 r.legs=contacts.map((leg,i)=>{
  const start=fract(jumpFrom-leg.at);
  const folded=[.317,.484,.405,.609][i];
  const end=fract(.362-leg.at);
  const arc=(from,to,p)=>from+(fract(to-from+.35)-.35)*smooth(p);
  let phase=u<.42?arc(start,folded,u/.42):folded+fract(end-folded)*smooth((u-.42)/.58);
  const target={...r,step:phase+leg.at};
  return resolveLimb(target,leg)
 });
 return r
}
function snowDust(g,r){
 for(const leg of r.legs){
  const u=leg.phase/.36;
  if(u>1)continue;
  const x=(leg.front?1183:680)+256-STRIDE*leg.phase;
  g.save();g.globalAlpha=.95*(1-u);
  ellipse(g,x,r.floor+2,72+u*87,8,'#84b3cb7d');
  for(let j=0;j<13;j++){
   const k=fract(j*.381+.057*(leg.near?1:0));
   const dx=-(.08+k)*271*u,dy=-u*(1-u)*(74+489*k);
   ellipse(g,x+dx,r.floor+dy,7+j%5,5+j%3,j%3?'#fffefe':'#b2d9e8')
  }
  g.restore()
 }
}
function moveWorld(x,ratio,lift){
 const z=1.12*W,dx=(drift%1.12)*W;
 grove.style.transform='translate3d('+(-(drift*.052%1)*W)+'px,0,0)';
 trail.style.transform='translate3d('+W*.5+'px,'+piste+'px,0) rotate('+lean+'rad) translate3d('+(-z*.5-dx)+'px,'+(-H*.115)+'px,0)';
 const sw=VW*scale*.68;
 sh.style.transform='translate3d('+(x-sw*.5)+'px,'+(piste-.004*H)+'px,0) scaleX('+ratio*(1-lift*.32)+')';
 sh.style.opacity=.97-.66*lift;
 const broken=clock-failed,brokenNow=broken>=0&&broken<.32;
 const visible=(activeRun&&clock>=barStart)||brokenNow;
 gate.hidden=frontGate.hidden=!visible;
 if(visible){
  const v=brokenNow?clamp(broken/.32):0;
  gate.style.transform=frontGate.style.transform='translate3d('+(W*gateAt(clock)-gw*.5)+'px,'+(piste-gh*.875)+'px,0) skewX('+(-v*34)+'deg) scaleY('+(1-v*.94)+')';
  gate.style.opacity=frontGate.style.opacity=1-v*v
 }
 const touch=clock-takeoff-MOTION.jump;
 const event=max(flash,touch>=0?takeoff+MOTION.jump:-10);
 const t=clamp((clock-event)/.39);
 puff.hidden=t>=1;
 if(t<1){
  const cx=(event===flash?blowX*W:x)-W*t*.19;
  puff.style.opacity=1-t;
  puff.style.transform='translate3d('+(cx-gw)+'px,'+(piste-gw*(.71+.44*t))+'px,0) scale('+(.46+t*1.05)+')'
 }
}
function showTrack(force=false){
 const zoom=zoomAt(clock),ratio=lerp(1,playRatio,zoom);
 const x=W*lerp(.455,PLAYER,zoom),v=heightAt(clock),jump=progress(clock);
 const lift=v*jumpHeight(),land=clock-takeoff-MOTION.jump;
 const sink=land>0&&land<.14?.056*sin(land/.14*PI):0;
 const bounce=(clock-failed)<.34?.029*H*sin((clock-failed)/.34*PI):0;
 moveWorld(x,ratio,v);
 const aw=VW*scale;
 art.style.transform='translate3d('+(x-aw*.5)+'px,'+(piste-GROUND*scale-lift-bounce)+'px,0) scale('+ratio+','+ratio*(1-sink)+')';
 const span=MOTION.interval,t=clock%(span*3),mode=Math.floor(t/span),part=t-mode*span;
 const i=poseIndex(clock);
 const flight=jump<1;
 const r=flight?jumpingRig(jump):poses[i];
 const fade=min(MOTION.blend,span*.45),appear=cue(part,0,fade),leave=cue(part,span-fade,span);
 if(!force&&!flight&&mode===drawnMode&&i===previous&&(mode===0||part>fade&&part<span-fade))return;
 previous=flight?-1:i;drawnMode=mode;
 pen.clearRect(0,0,art.width,art.height);
 if(!flight)pen.drawImage(tileFor(i),0,0);
 pen.save();pen.setTransform(art.width/VW,0,0,art.height/VH,0,0);
 pen.translate(DX,GROUND-r.floor);pen.lineCap='round';pen.lineJoin='round';
 if(flight)horse(pen,r);
 if(mode){
  const night=mode===2,alpha=night?appear*(1-leave):min(1,appear*8)*(1-leave);
  pen.save();
  if(!night&&appear<1){pen.beginPath();pen.rect(-100,-200,appear*1990,1500);pen.clip()}
  swivel(pen,920,435,r.pitch);layers(pen,r,night,alpha);
  if(!night&&appear>=.98)marker(pen,r,alpha,.54+.36*cos(6*clock),false);
  pen.restore();
  if(!night&&appear>0&&appear<1){
   const x=appear*1990-100;
   pen.globalAlpha=sin(PI*appear);pen.fillStyle='#369c9f';
   pen.fillRect(x,2,4.2,1030);
   for(let j=0;j<23;j++)pen.fillRect(x,16+42*j,j%4?9:20,2.5)
  }else if(night){
   pen.globalAlpha=alpha;
   for(let j=0;j<18;j++){
    const a=2.4*j+clock*.58;
    star(pen,910+831*cos(a),502+403*sin(a),j%3?6.8:11)
   }
  }
 }
 pen.restore()
}

// 加载线稿显示期间，借用空闲时间准备后续姿势。低速设备留到首次播放时按需画。
let warmIndex=0;
function preparePose(){
 if(!opening||!playing||!W||document.hidden||warmIndex>=frameCount)return;
 const i=(startPose+warmIndex++)%frameCount;
 tileFor(i)
}
// 开场。两匹马在同一接触点停顿，白马弹回。镜头沿黑马的前肢推近球节，随后落到雪道。
let shotW=0,shotH=0,unit=0;
function fitShot(){
 shotW=innerWidth;shotH=innerHeight;unit=min(shotW,shotH);
 const q=min(devicePixelRatio||1,1.4,sqrt((compact?750000:1510000)/(shotW*shotH)));
 passage.width=Math.ceil(shotW*q);passage.height=Math.ceil(shotH*q);
 lens.setTransform(passage.width/shotW,0,0,passage.height/shotH,0,0);
 lens.lineJoin=lens.lineCap='round'
}
function marker(g,r,opacity,intensity,detail){
 const p=r.legs[3].points[3];
 g.save();g.translate(p[0],p[1]);g.globalAlpha=opacity;
 const size=detail?68:82;
 dot(g,0,0,size*(.7+.3*intensity),'#fe653932');
 dot(g,0,0,31,'#eb532299');
 ellipse(g,0,0,39,39,null,'#ffac65',detail?3:8);
 if(detail){
  stroke(g,'M-17 -14L6 -7L-6 2L17 12',8,'#913a23');
  stroke(g,'M-17 -14L6 -7L-6 2L17 12',3,'#fff9d8')
 }
 g.scale(size,size);
 stroke(g,'M-1 -.49V-1H-.48M.48 -1H1V-.49M1 .49V1H.48M-.48 1H-1V.49',detail?.05:.11,'#fc6738');
 g.restore()
}
// 白马只在碰撞前后出现，灰蓝色体块与细线借用相同的步态和轮廓。
function silver(g,r){
 g.save();swivel(g,920,435,r.pitch);
 const light='#dfeae4',coat='#aac8ce',cool='#739cac';
 function limbs(near){
  const col=near?coat:cool;
  for(const l of r.legs){
   if(l.near!==near)continue;
   for(let i=0;i<4;i++){
    const [body,shade,edge,len]=pieces[i?i+1:+l.front];
    g.save();link(g,l.points[i],l.points[i+1],len);paint(g,body,col);
    if(near){paint(g,shade,cool);stroke(g,edge,4,light)}
    g.restore()
   }
   g.save();g.translate(...l.points[4].slice(0,2));g.rotate(l.angle);
   paint(g,footshape,'#416d7d',col,5);g.restore()
  }
 }
 const wind=sin(TAU*r.step);
 g.save();swivel(g,611,425,.088*wind);
 paint(g,'M620 394C412 158 223 507 67 482C239 543 369 312 509 444L612 481Z',cool);
 stroke(g,'M588 387C383 223 211 548 40 484M572 401C423 277 256 537 102 519',6,coat);g.restore();
 limbs(false);
 paint(g,'M1426 84Q1322 26 1191 82Q1043 143 912 108Q1015 163 1160 139Q1055 170 959 164Q1052 211 1169 186L1295 173Z',cool);
 stroke(g,'M1422 83C1221 4 1146 164 938 103M1210 138Q1107 193 921 165',5,coat);
 paint(g,outline,coat,light,5);
 paint(g,'M565 497Q727 362 932 452Q1158 514 1300 362Q1239 593 998 600Q840 578 733 524L630 514Z',cool);
 limbs(true);
 paint(g,'M548 475Q579 303 754 344Q817 370 797 430Q745 379 689 428L617 484ZM1087 394Q1203 259 1308 401Q1190 352 1161 470Z',coat);
 paint(g,'M554 453Q602 312 746 338Q685 345 639 389L648 385ZM783 340Q993 389 1111 266Q1034 394 870 376ZM1063 335Q1334 42 1402 81Q1274 125 1228 231Z',light);
 stroke(g,'M790 367Q863 489 684 559M1192 367Q1115 426 1188 495M1303 239Q1228 325 1150 348',5,cool);
 g.save();swivel(g,1415,152,r.head);paint(g,face,coat,light,4);
 paint(g,'M1471 77Q1517 98 1536 182L1582 234L1563 234L1501 151ZM1397 75L1425 17L1419 68Z',light);
 paint(g,'M1533 252Q1561 222 1595 254L1587 286L1554 291Z M1404 128Q1388 220 1460 207L1428 218Q1388 201 1404 128',cool);
 paint(g,'M1449 142Q1471 118 1493 144Q1473 162 1449 142Z M1554 259Q1561 241 1574 255L1571 264L1560 258Z',ink);
 dot(g,1474,141,4,light);stroke(g,'M1542 274Q1551 283 1579 283M1449 119Q1467 102 1486 117',5,'#426676');
 g.restore();g.restore()
}
function shock(g,x,y,phase){
 const u=clamp(phase),e=1-(1-u)**3;
 if(u<=0||u>=1)return;
 g.save();g.translate(x,y);g.globalAlpha=1-smooth(u);
 const size=unit*(.028+.252*e);
 ellipse(g,0,0,size,size,null,'#dbecea92',1.2);
 for(let i=0;i<31;i++){
  const a=i*2.39996,d=size*(.45+fract(.783*i));
  g.save();g.rotate(a);g.translate(d,0);
  if(i%3===1)dot(g,0,0,unit*(.0017+.001*(i%4)),ivory);
  else poly(g,[[0,-1.1],[unit*(.02+.11*e)*(1-u),0],[0,1.1]],i%4?'#e9fcf4':'#ffad71');
  g.restore()
 }
 if(u<.38){g.globalAlpha=1-u/.38;star(g,0,0,unit*.035)}
 g.restore()
}
function overture(t){
 const w=shotW,h=shotH,m=unit,g=lens;
 const hit=.39,freeze=.429,enter=cue(t,.115,.382),reveal=cue(t,.778,.958);
 const approach=clamp((t-.195)/(hit-.195)),away=cue(t,freeze,.575);
 const fly=cue(t,freeze,.658),focus=cue(t,.62,.756),land=cue(t,.775,.997);
 const start=min(h*.36/1075,w*.443/1720);
 const s=lerp(min(max(m*.153,75),139)/1640,start,enter);
 const stride=.112+(min(hit,t)-hit)*3.71+cue(t,freeze,.602)*.188;
 const r=t>=.602?poses[startPose]:strideRig(stride);
 const back=cue(t,.322,hit);
 const angle=lerp(-.122*back,-.253,fly)+.092*focus;
 const bx=lerp(.5*w,.5*w-404*start,enter)-.095*w*sin(PI*enter);
 const by=lerp(h*.473,h*.624-(r.floor-435)*s,enter);
 const ix=bx+405*s,iy=by-146*s;
 g.clearRect(0,0,w,h);
 brand.style.opacity=1-cue(t,.089,.173);
 dusk.style.opacity=1-reveal;
 if(t===0)track.style.opacity='0';
 if(enter>0&&fly<1){
  g.save();g.globalAlpha=enter*(1-fly)*.56;
  for(let j=0;j<9;j++){
   const phase=fract(j*.278+t*5.8),d=phase*w;
   stripe(g,d,h*.624+(j-4)*m*.009,w*(.021+.078*fract(j*.632)),1,'#8cb6b591')
  }
  g.restore()
 }
 if(approach>0&&away<1){
  const r2=strideRig(.125+(min(hit,t)-hit)*3.8+away*.061);
  r2.head+=.16*approach;
  const turn=.114*approach-.29*away;
  const sw=start*(.69+.136*approach-.25*away);
  const ca=cos(r2.head),sa=sin(r2.head);
  const nose=rotate2([1415+182*ca-111*sa,152+182*sa+111*ca],r2);
  const dx=-(nose[0]-920)*sw,dy=(nose[1]-435)*sw;
  const wx=ix-dx*cos(turn)+dy*sin(turn)+(1-approach**1.38)*w*.66+.28*w*away;
  const wy=lerp(h*.624-(r2.floor-435)*sw,iy-dy*cos(turn)-dx*sin(turn),approach**4)-m*.08*away;
  g.save();g.translate(wx,wy);g.rotate(turn);g.scale(-sw,sw);g.translate(-920,-435);
  g.globalAlpha=.9*(1-away);silver(g,r2);g.restore()
 }
 // 撞击后的推镜以球节为锚点，竖屏也能看到标注。撤镜时，以滑道和首帧的实际变换反求落点。
 const peak=max(w/1560,min(h/970,w/980));
 const size=lerp(s,peak*(1+.58*focus),fly);
 const a=tiltPoint(r.legs[3].points[3],cos(angle+r.pitch),sin(angle+r.pitch));
 // 细长屏幕优先保持关节在画面内，避免推镜时标记从右边缘切入。
 const edge=.848*w-(a[0]-920)*size;
 const px=lerp(min(.405*w,edge),.67*w-(a[0]-920)*size,focus);
 const floorEdge=.871*h-(a[1]-435)*size;
 const py=lerp(min(floorEdge,max(.474*h,min(.55*h,570*size))),.556*h-(a[1]-435)*size,focus);
 const landingX=W*.5-W*.045*cos(lean)+(r.floor-435)*scale*sin(lean);
 const landingY=piste-W*.045*sin(lean)-(r.floor-435)*scale*cos(lean);
 const kick=sin(PI*fly);
 const x=lerp(lerp(bx,px,fly)-.107*w*kick,landingX,land);
 const y=lerp(lerp(by,py,fly)-.092*m*kick,landingY,land);
 const squash=.062*sin(PI*cue(t,hit-.007,freeze+.016));
 const z=lerp(size,scale,land);
 g.save();g.translate(x,y);g.rotate(lerp(angle,lean,land));g.scale(z*(1-squash),z*(1+squash*.58));g.translate(-920,-435);
 horse(g,r,t<.173);
 const xray=cue(t,.531,.646)*(1-cue(t,.785,.915));
 if(xray>0){
  swivel(g,920,435,r.pitch);layers(g,r,false,xray);
  if(t>.613)marker(g,r,xray*cue(t,.613,.662),.5+.47*cos(t*68),true)
 }
 g.restore();
 if(t>hit)shock(g,w*.5,h*.624-(strideRig(.112).floor-289)*start,(t-hit)/.178)
}

function beginOpening(){
 if(reduced.matches||MOTION.opening<=0){clock=0;showTrack(true);return}
 closeOptions();window.scrollTo(0,0);
 resetTrail();elapsed=clock=warmIndex=0;opening=true;main.inert=true;
 document.body.classList.add('entering');curtain.hidden=false;
 fitShot();overture(0);resume()
}
function finishOpening(){
 finishBackdrop();
 clock=0;
 opening=false;curtain.hidden=true;track.style.opacity='';
 passage.width=passage.height=1;
 document.body.classList.remove('entering');main.inert=false;
 showTrack(true)
}
function active(){return running&&!document.hidden&&(opening||playing&&inView)}
function schedule(){if(!scheduled&&active())scheduled=requestAnimationFrame(tick)}
function resume(){
 if(scheduled)cancelAnimationFrame(scheduled);
 scheduled=0;then=null;lastDraw=lastPaint=-100;schedule()
}
function tick(now){
 scheduled=0;
 if(!active()){then=null;return}
 const d=then===null?0:max(0,now-then);then=now;
 if(opening){
  elapsed+=d/1000;
  const t=elapsed/MOTION.opening;
  if(t>=1){finishOpening();lastDraw=-100}
  else{
   // 碰撞、飞起与落地使用同一时钟。
   const rapid=t>.315&&t<.58&&!compact;
   const budget=rapid?1000/60:1000/30;
   if(now-lastDraw>=budget-.55){
    overture(t);
    lastDraw=now-lastDraw>budget*1.7?now:lastDraw+budget
   }
   if(backdrop){if(t<.52)nextLayer();else finishBackdrop()}
   else if(t<.56&&d<22)preparePose();

  }
 }else{
  advance(min(d,100)*.001*speed);
  if(d>0&&limit>20){
   frames++;if(d>44)misses++;
   if(frames>=36){if(misses>9)limit=20;frames=misses=0}
  }
  drawIfDue(now)
 }
 schedule()
}
// 从上一次绘制累计时间，避免高刷新率屏幕重复画同一张姿势。
let lastPaint=-100;
function drawIfDue(now){
 const period=1000/limit;
 if(now-lastPaint<period-.6)return;
 lastPaint=now-lastPaint>period*1.7?now:lastPaint+period;
 showTrack()
}
function icon(button,ref,label){
 button.querySelector('use').setAttribute('href','#'+ref);
 button.setAttribute('aria-label',label);button.title=label;button.querySelector('span').textContent=label
}
function playback(on){
 playing=on;icon(motion,on?'pause':'play',on?'暂停动画':'播放动画');resume()
}
function closeOptions(){options.hidden=true;settings.setAttribute('aria-expanded','false')}
function immersive(on){
 closeOptions();document.body.classList.toggle('expanded',on);
 icon(full,on?'shrink':'expand',on?'退出沉浸模式':'沉浸模式');dimensions()
}
motion.onclick=()=>playback(!playing);
$('#again').onclick=()=>{closeOptions();beginOpening()};
settings.onclick=()=>{
 options.hidden=!options.hidden;settings.setAttribute('aria-expanded',String(!options.hidden))
};
$('#speed').value=speed;
$('#speed').oninput=()=>{speed=Number($('#speed').value);$('#rate').textContent=speed.toFixed(1)+'×'};
$('#speed').oninput();
full.onclick=()=>immersive(!document.body.classList.contains('expanded'));
listen(document,'pointerdown',e=>{
 if(!settings.contains(e.target)&&!options.contains(e.target))closeOptions()
});
// 只在雪场与页面空白处响应。输入框、选择框、对话框和设置面板保留原生按键。
function leap(){
 if(opening||!running||!inView||clock-takeoff<MOTION.jump||clock-failed<.38)return;
 if(!playing)playback(true);
 if(!activeRun){
  fromZoom=zoomAt(clock);activeRun=true;playTime=clock;barStart=clock+1.02;clears=0;failed=passed=-10
 }
 prepareFlight();takeoff=clock;showTrack(true)
}
$('#jump').onclick=()=>{closeOptions();leap()};
scene.addEventListener('click',e=>{
 if(e.target.closest('.tools'))return;
 closeOptions();leap()
});
listen(document,'keydown',e=>{
 if(opening||!running||e.isComposing||e.ctrlKey||e.metaKey||e.altKey)return;
 if(e.key==='Escape'){
  if(!options.hidden){closeOptions();settings.focus()}
  else if(document.body.classList.contains('expanded'))immersive(false);
  return
 }
 if(e.code!=='Space'&&e.key!=='ArrowUp'&&e.key!==' ')return;
 const jumpButton=e.target.closest?.('#jump');
 if(!options.hidden||!inView||(!jumpButton&&e.target.closest?.('input,select,textarea,button,dialog,a,[contenteditable]')))return;
 e.preventDefault();
 if(!e.repeat)leap()
});

listen(document,'visibilitychange',resume);
let resizeJob;
function resizeLater(){
 clearTimeout(resizeJob);resizeJob=setTimeout(dimensions,105)
}
listen(window,'resize',resizeLater);
const resizeObserver=new ResizeObserver(resizeLater);resizeObserver.observe(scene);
const intersectionObserver=new IntersectionObserver(([e])=>{if(inView!==e.isIntersecting){inView=e.isIntersecting;resume()}});intersectionObserver.observe(scene);
if(reduced.addEventListener)listen(reduced,'change',e=>{
 if(e.matches&&opening)finishOpening();playback(!e.matches)
});
if(!reduced.matches&&MOTION.opening>0){
 beginOpening();
 requestAnimationFrame(()=>{dimensions()})
}else{dimensions();playback(!reduced.matches)}

  return function destroy(){
    running=false;
    if(scheduled)cancelAnimationFrame(scheduled);
    scheduled=0;
    clearTimeout(resizeJob);
    for(const fn of cleanups){try{fn()}catch{}}
    resizeObserver.disconnect();
    if(intersectionObserver)intersectionObserver.disconnect();
    document.body.classList.remove('entering','expanded');
    main.inert=false;
    curtain.hidden=true;
    try{passage.width=passage.height=1}catch{}
  };
}
