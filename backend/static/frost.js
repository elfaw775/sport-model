// Ice crystals in the unused space beside the new-exam title. The clock is
// in seconds of visible, unpaused time. No effects are mounted in the viewer.
const {sin, cos, PI, min, max} = Math;
const turn = PI * 2;
const ramp = (a,b,t) => {
  const v = min(1, max(0, (t-a)/(b-a)));
  return v*v*(3-2*v);
};

// Each nucleus grows in place. Once heavy enough, it drifts free into the
// wind. Neighboring columns are out of phase, even in a narrow header.
export function crystals(width, height, time) {
  if (width < 38 || height < 38) return [];
  const count = max(2, Math.round(width / 78));
  const lane = width / count;
  return Array.from({length:count}, (_,i) => {
    const cycle = .46 + i*.618 + time / (count <= 4 ? 6.8 : 6.8 + sin(2.4*i));
    const t = cycle - Math.floor(cycle);
    const seed = i*2.19 + Math.floor(cycle)*4.07;
    const big = i%3 === 0;
    const radius = min(big ? 17+2*cos(seed) : 8+3*cos(seed), height*.22, lane*.5-2);
    const growth = ramp(.015,.34,t);
    const melt = ramp(.76,1,t);
    const drop = max(0, (t-.18)/.82);
    const swing = sin(t*6+seed) + .5*cos(t*9+seed);
    const drift = .4*sin(seed) + .29*swing + .16*drop;
    const x = lane*(i+.5) + (lane*.5-radius-2)*drift;
    const y = radius+2 + drop*(.4+.6*drop)*(height-(radius+2)*1.36);
    return {
      x, y, radius, growth, scale:1-.69*melt, kind:(i+Math.floor(cycle))%3,
      angle: seed + (.16*t + drop*1.45)*cos(seed+1) + .11*swing,
      alpha: (big ? .87 : .58+.12*sin(seed))*ramp(0,.14,t)*(1-melt)
    };
  });
}

function crystal(c, {x,y,radius:r,growth:g,scale,kind,angle,alpha}) {
  c.save();
  c.translate(x,y);
  c.rotate(angle);
  c.scale(scale,scale);
  c.lineCap = c.lineJoin = "round";
  c.globalAlpha = alpha;
  // Branches begin at the advancing ice front. Opposing pairs stay
  // symmetric, giving each flake a six-sided core and feathered tips.
  const arm = r*g, large = r > 12;
  let dx,dy;
  const move = (u,v) => c.moveTo(u*dx-v*dy,u*dy+v*dx);
  const line = (u,v) => c.lineTo(u*dx-v*dy,u*dy+v*dx);
  const branch = (start, length) => {
    if (g <= start) return;
    const u = r*start, v = r*length*ramp(start, start+.26, g);
    move(u+v*.6,-v*.8); line(u,0); line(u+v*.6,v*.8);
  };
  c.beginPath();
  for (let i=0; i<6; i++) {
    dx = cos(i*turn/6); dy = sin(i*turn/6);
    move(0,0); line(arm,0);
    if (large) {
      const a = min(.23,g)*r;
      move(a,0); line(.5*a,.866*a);
      branch(.36,kind === 1 ? .19 : .31);
    }
    branch(large ? .61 : .5, kind === 2 ? .23 : .31);
    if (large && kind !== 0) branch(.79,.15);
  }
  c.strokeStyle = "#fffefa";
  c.lineWidth = large ? 3.1 : 2.25;
  c.stroke();
  c.strokeStyle = ["#337b79","#4c8caa","#468e8b"][kind];
  c.lineWidth = large ? 1.55 : 1.15;
  c.stroke();
  // Facets at the tips catch the light after the branches have grown.
  if (large && g>.76) {
    c.beginPath();
    for (let i=0; i<6; i++) {
      dx = cos(i*turn/6); dy = sin(i*turn/6);
      const d = ramp(.76,1,g)*2;
      move(arm+d,0); line(arm,d*.61); line(arm-d,0); line(arm,-d*.61);
      c.closePath();
    }
    c.fillStyle = "#82c6d5";
    c.fill();
  }
  c.beginPath(); c.arc(0,0, min(arm, large ? 2.4 : 1.2),0,turn);
  c.fillStyle = large ? "#f5cd83" : "#fcffff";
  c.fill();
  c.restore();
}

export function drawFrost(c,w,h,time) {
  c.clearRect(0,0,w,h);
  for (let i=0; i<w/23; i++) {
    const t = (i*.43 + time/(3.7+sin(i)))%1;
    const x = w*(.5+.48*sin(i*37)) + 6*sin(turn*t+i);
    const y = h*t;
    c.globalAlpha = .47*sin(PI*t);
    if (i%5 === 0) {
      const d = 3.4+sin(time*2+i);
      c.fillStyle = "#b0853b";
      c.beginPath();
      c.moveTo(x-d,y); c.quadraticCurveTo(x,y,x,y-d*1.4);
      c.quadraticCurveTo(x,y,x+d,y); c.quadraticCurveTo(x,y,x,y+d*1.4);
      c.quadraticCurveTo(x,y,x-d,y); c.fill();
    } else {
      c.fillStyle = "#63989c";
      c.beginPath(); c.arc(x,y,1+.44*sin(i),0,turn); c.fill();
    }
  }
  c.globalAlpha = 1;
  for (const flake of crystals(w,h,time)) crystal(c,flake);
}

if (globalThis.customElements) customElements.define("frost-crystals", class extends HTMLElement {
  connectedCallback() {
    const root = this.shadowRoot || this.attachShadow({mode:"open"});
    root.innerHTML = `<style>
      :host {display:block;position:relative;align-self:stretch;flex:1 1 0;min-width:0;pointer-events:none}
      canvas {position:absolute;bottom:-8px;left:0;width:100%;height:calc(100% + clamp(16px,2vw,24px) + 6px)}
    </style><canvas></canvas>`;
    const canvas = root.querySelector("canvas"), c = canvas.getContext("2d");
    const toggle = document.getElementById("snow-toggle");
    if (!c || !toggle) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let w=0, h=0, elapsed=0, last=null, frame=0, visible=false, stopped=false;
    function step(now) {
      if (last === null) last = now;
      if (now-last >= 32) {
        elapsed += min(100,now-last)/1000;
        last = now;
        drawFrost(c,w,h,elapsed);
      }
      frame = requestAnimationFrame(step);
    }
    function sync() {
      cancelAnimationFrame(frame);
      last = null;
      if (!stopped && w>=38 && h>=38 && visible && !motion.matches && !document.hidden &&
          toggle.offsetWidth && toggle.getAttribute("aria-pressed") === "true") {
        frame = requestAnimationFrame(step);
      }
    }
    const size = new ResizeObserver(() => {
      w = canvas.clientWidth; h = canvas.clientHeight;
      const ratio = min(2,window.devicePixelRatio || 1);
      canvas.width = Math.round(w*ratio); canvas.height = Math.round(h*ratio);
      c.setTransform(ratio,0,0,ratio,0,0);
      drawFrost(c,w,h,elapsed);
      sync();
    });
    size.observe(canvas);
    size.observe(toggle); // On small screens the control hides when a film is selected.
    const view = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
    view.observe(canvas);
    const state = new MutationObserver(sync);
    state.observe(toggle,{attributes:true,attributeFilter:["aria-pressed"]});
    motion.addEventListener("change",sync);
    document.addEventListener("visibilitychange",sync);
    this.stop = () => {
      cancelAnimationFrame(frame);
      stopped = true;
      size.disconnect(); view.disconnect(); state.disconnect();
      motion.removeEventListener("change",sync);
      document.removeEventListener("visibilitychange",sync);
    };
  }
  disconnectedCallback() { this.stop?.(); this.stop = null; }
});
