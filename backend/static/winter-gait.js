// Side-on gallop. Lengths, footfalls, snow and rails share one world unit.
// The origin travels with the barrel, at snow level. One tick is one stride.
export const stride = 400;
const tau = Math.PI * 2, {sin, cos, hypot} = Math;
const mix = (a,b,t) => a + (b-a)*t;
const smooth = (a,b,t) => {
  const x = Math.min(1, Math.max(0, (t-a)/(b-a)));
  return x*x*(3-2*x);
};
const footfalls = [0, .36, .15, .515]; // off hind, off fore, near hind, near fore
const hind = [
  // phase, hoof reach, clearance, pastern angle, femur angle
  [0,48,0,.43,.96], [.12,0,0,.34,.68], [.24,-48,0,.02,.17],
  [.34,-81,16,-.67,-.25], [.44,-94,32,-1.12,-.42],
  [.55,-73,46,-1.24,-.12], [.68,-14,51,-.89,.69],
  [.79,35,37,-.29,1.01], [.895,63,15,.26,1.02], [.95,62,5,.44,1.01], [1,48,0,.43,.96]
];
const fore = [
  // phase, hoof reach, clearance, pastern angle, elbow advance
  [0,48,0,.49,15], [.12,0,0,.3,0], [.24,-48,0,-.2,-13],
  [.325,-67,11,-.95,-17], [.415,-60,32,-1.67,-14],
  [.50,-42,50,-2.18,-7], [.60,-12,58,-2.32,4],
  [.695,23,54,-1.96,15], [.795,60,40,-.81,24],
  [.88,75,22,.2,24], [.945,66,7,.48,21], [1,48,0,.49,15]
];

// Periodic Hermite splines for the swing phase. Planted hooves travel at
// exactly the snow's velocity until breakover, even when the torso pitches.
function sample(keys, t) {
  const end = keys.length-1, i = keys.findIndex(row=>row[0]>t)-1;
  const a=keys[i], b=keys[i+1], before=keys[i-1] || keys[end-1], after=keys[i+2] || keys[1];
  const dt=b[0]-a[0], u=(t-a[0])/dt;
  const result = a.slice(1).map((value,k)=>{
    const j=k+1;
    let m=(b[j]-before[j])/(b[0]-before[0]+(i===0?1:0));
    let n=(after[j]-value)/(after[0]-a[0]+(i===end-1?1:0));
    if (j===1 && a[0]<=.24) m=-stride;
    if (j===1 && (i===end-1 || b[0]<=.24)) n=-stride;
    if (j===2 && value===0) m=0;
    if (j===2 && b[j]===0) n=0;
    return mix(value,b[j],u*u*(3-2*u)) + dt*u*(1-u)*((1-u)*m-u*n);
  });
  if (t<=.24) { result[0]=48-stride*t; result[1]=0; }
  return result;
}

// Solve the carpus / hock from the ends of the two long bones. The two
// joints fold in opposite directions. Ease into extension near full reach.
function joint([x,y], [u,v], a, b, sign) {
  const dx=u-x, dy=v-y, d=Math.max(1,hypot(dx,dy));
  const k=Math.min(.91,Math.max(.09,(a*a-b*b+d*d)/(2*d*d)));
  const h2=a*a-k*k*d*d;
  // A small bend remains even at full extension. A hard square root
  // here makes the hock snap straight as the hoof reaches forward.
  const softness=sign<0 ? 218 : 140;
  const lift=Math.sqrt((h2+hypot(h2,softness))/2)*sign/d;
  return [x+k*dx+lift*dy,y+k*dy-lift*dx];
}

function leg(pose,index) {
  const {tick,project,air,fraction} = pose;
  const near = index>=2, front = index%2===1;
  const cycle = tick-footfalls[index];
  const [reach,lift,angle,drive] = sample(front?fore:hind,cycle-Math.floor(cycle));
  // During a bascule the knees fold up first, then the hocks tuck and
  // the forelegs open for landing. Offset left and right for the lead.
  const u=fraction+(near?-.043:.043);
  const gather=front ? smooth(.12,.79,u) : smooth(.16,.85,u);
  const tuck=front ? [mix(-22,16,gather),66,-2.34,18] :
    [mix(-79,13,gather),mix(22,63,gather),-1.04,mix(-.31,1.16,gather)];
  const f=front ? smooth(-.22,.09,u)*(1-smooth(.48,.96,u)) :
    smooth(-.03,.32,u)*(1-smooth(.70,1.14,u));
  const x=(front?65:-62) + mix(reach,tuck[0],f);
  const y=-mix(lift,tuck[1],f)-air-(near?0:3);
  const pastern=mix(angle,tuck[2],f), advance=mix(drive,tuck[3],f);
  const hoof=[x-3*cos(pastern),y-6], ankle=[hoof[0]-14*sin(pastern),hoof[1]-14*cos(pastern)];
  const origin=front ? project(67+advance*.58,-4) : project(-63,-9);
  const upper=front ? project(51+advance,21+hypot(advance,3)*.11) :
    [origin[0]+40*sin(advance),origin[1]+40*cos(advance)];
  const knee=joint(upper,ankle,front?40:43,front?33:37,front?1:-1);
  // A loaded forelimb locks almost straight. As the hoof lifts the
  // carpus is free to flex forward again.
  if (front) {
    const load=(1-smooth(0,32,lift))*(1-f);
    for (let i=0;i<2;i++) knee[i]=mix(knee[i],mix(upper[i],ankle[i],.55),.94*load);
  }
  return {near,front,origin,upper,knee,ankle,hoof,pastern};
}

// Progress is measured in strides, including the approach and take-off.
// Smooth just the ends of the ballistic arc so compression and recovery
// join the running pose without a sudden change of vertical speed.
export function horsePose(tick,jumpStart) {
  const fraction=(tick-jumpStart-.39)/.97;
  const u=Math.max(0,Math.min(1,fraction));
  const edge=Math.min(u,1-u);
  const round=Math.min(1,edge/.15);
  const air=4*u*(1-u)*82*round*(2-round);
  const arc=sin(Math.PI*u)**2;
  const t=tau*tick;
  const running=-.085*sin(t+.65)-.014*sin(2*t-.5);
  const pitch=mix(running,-.265+.49*smooth(.04,.96,u),
    smooth(-.24,.1,fraction)*(1-smooth(.89,1.24,fraction)));
  const compress=7*Math.exp(-(((fraction+.07)/.101)**2))+9*Math.exp(-(((fraction-1.08)/.107)**2));
  const bounce=5.4*sin(t-1.04)-3.65*cos(2*t+.55);
  const y=-112+bounce*(1-.9*arc)+compress-air;
  const stretch=1-.032*cos(t+.78)+.013*arc;
  const project=(x,v)=>[stretch*x*cos(pitch)-v*sin(pitch), y+stretch*x*sin(pitch)+v*cos(pitch)];
  const pose={tick,project,pitch,air,fraction,arc,y,stretch};
  pose.legs=footfalls.map((_,index)=>leg(pose,index));
  return pose;
}
