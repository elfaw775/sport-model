import { gallop, fence } from "./winter-keys.js";

// Right-lead gallop, hand keyed against the side view of E. Muybridge's
// sequential photographs (commons.wikimedia.org/wiki/File:Muybridge_horse_gallop_animated.gif).
// One stride = twelve poses. The four tracks deliberately differ in reach,
// fold and support time. Positive y points down, snow is at y = 0.
export const stride = 450;
const step = stride / 12;
const { sin, cos, floor, hypot, PI } = Math;
const mix = (a,b,t) => a+(b-a)*t;
const ease = (a,b,t) => {
  const x = Math.min(1,Math.max(0,(t-a)/(b-a)));
  return x*x*(3-2*x);
};
const phase = t => t-12*floor(t/12);

// Frame of plant, frames under load, contact point on the snow.
// The far hooves are on a slightly higher plane.
export const contacts = [
  [-.53,2.62,-34], [2.48,2.85,96],
  [1.01,3.15,-5], [4.91,3.09,112]
];

// Centre x and y, spine angle, poll advance, poll rise, muzzle rotation.
// Weight travels through pelvis, barrel and shoulder, then suspension.
const spine = [
  [-3,-109,-.032,104,-73, .01], [-3,-110,-.01,110,-76,-.02],
  [-2,-109, .016,115,-77,-.05], [ 0,-107, .044,116,-75,-.07],
  [ 1,-106, .062,118,-74,-.06], [ 2,-107, .087,118,-71,-.04],
  [ 4,-109, .109,117,-68,-.01], [ 5,-111, .105,114,-64, .02],
  [ 5,-116, .077,111,-61, .06], [ 3,-120, .022,105,-62, .09],
  [ 0,-119,-.038,102,-65, .09], [-2,-114,-.057,101,-69, .05]
];

// The camera and snow follow the same travelled distance as the feet.
function sample(keys,frame) {
  const n=keys.length, i=((floor(frame)%n)+n)%n, u=frame-floor(frame);
  const a=keys[(i+n-1)%n], b=keys[i], c=keys[(i+1)%n], d=keys[(i+2)%n];
  return b.map((v,j)=>mix(v,c[j],u*u*(3-2*u)) +
    .5*u*(1-u)*((1-u)*(c[j]-a[j])-u*(d[j]-v)));
}

function limb(tick,elapsed,index) {
  const near=index>=2, front=index%2===1;
  const jump=elapsed>=0 && elapsed<2;
  const track=(jump?fence:gallop)[index];
  const values=sample(track,(jump?elapsed:tick)*24).map(x=>x/10);
  const [ox,oy,ux,uy,kx,ky,ax,ay,hx,hy,roll]=values;
  const [plant,duration,x0]=contacts[index];
  let age=phase(tick*12-plant);
  if(age>8) age-=12;
  // Enforce exact support at fractional playback times, including the
  // first and last subframe. Release only the toes leaving the ground.
  const stance=ease(-.57,0,age)*(1-ease(duration,duration+.57,age));
  const skip=front ? elapsed>0 && elapsed<.9 : elapsed>.6 && elapsed<1.72;
  const load=skip?0:stance;
  const ground=near?-6:-9;
  const hoof=[mix(hx,x0-step*age,load), Math.min(ground,mix(hy,ground,load))];
  return {near,front,origin:[ox,oy],upper:[ux,uy],knee:[kx,ky],
          ankle:[ax,ay],hoof,rotation:roll*(1-load)};
}

export const takeoff=(contacts[2][0]+contacts[2][1])/12;
export const landing=1+contacts[1][0]/12;
export const crossing=.728;

export function horsePose(tick,jumpStart=Infinity) {
  const frame=phase(tick*12);
  const [cx,cy,angle,reach,rise,muzzle]=sample(spine,frame);
  const fraction=(tick-jumpStart-takeoff)/(landing-takeoff);
  const u=Math.max(0,Math.min(1,fraction));
  const soften=Math.min(1,Math.min(u,1-u)/.17);
  const air=4*u*(1-u)*84*soften*(2-soften);
  const arc=sin(PI*u)**2;
  const pitch=mix(angle,-.236+.47*ease(.01,.92,u),ease(-.28,.055,fraction)*(1-ease(.9,1.29,fraction)));
  const rebound=7*Math.exp(-(((fraction+.06)/.13)**2))+9*Math.exp(-(((fraction-1.07)/.13)**2));
  const y=mix(cy,-110,arc)+rebound-air;
  const x=cx*(1-arc);
  const project=(a,b)=>[x+a*cos(pitch)-b*sin(pitch),y+a*sin(pitch)+b*cos(pitch)];
  const pose={tick,frame,project,x,y,pitch,air,fraction,arc,reach,rise,muzzle};
  pose.legs=contacts.map((_,index)=>limb(tick,tick-jumpStart,index));
  return pose;
}
