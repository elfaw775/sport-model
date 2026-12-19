// A self-contained winter landscape. All geometry is in scene coordinates.
// Nothing is drawn on the viewer canvas or on an uploaded radiograph.
const horse = `
  <ellipse cx="92" cy="152" rx="93" ry="4" fill="#577c79" opacity=".35"/>
  <g fill="#142f32">
    <path d="M48 60Q21 51 14 80T0 116Q19 112 24 92L18 111Q32 101 34 79Q34 68 45 70"/>
    <path d="M53 74L80 113L68 145L72 150H59L61 144L70 116L40 90ZM114 75L122 99L142 132L151 136L147 141L136 137L109 101L103 84Z" fill="#345354"/>
    <path d="M39 62C54 47 83 66 104 51C121 39 121 18 143 14L144 2L150 12L157 0L156 16L166 23L170 32L183 43L181 51L175 53L154 43Q144 43 144 33C132 48 139 69 124 82L117 89L115 116L113 142L119 150H105L106 143L104 116L100 92C82 96 69 88 62 86L47 108L41 141L44 149H31L34 142L37 106Q32 96 31 84Q29 70 39 62"/>
    <path d="M144 14Q121 12 101 37L116 30Q107 42 92 49L109 47L97 54L118 53L137 24Z"/>
  </g>
  <path d="M37 69Q44 54 67 60M106 54Q127 39 128 30M145 16L156 18L166 25" stroke="#a0bfb4" stroke-width="2" fill="none"/>
  <circle cx="159" cy="26" r="1.5" fill="#ffc888"/>
  <path d="M114 47Q125 54 136 55L137 61Q124 61 111 53Z" fill="#bc443c"/>
  <path d="M120 53Q103 42 92 44L84 48Q97 42 115 59" fill="#c95242"/>
  <circle cx="133" cy="61" r="3" fill="#ffdc82"/>`;

const lodge = `
  <path fill="#803f33" d="M0 42L39 9L83 40V87H0Z"/>
  <path fill="#592e2b" d="M81 40H156V87H81Z"/>
  <path fill="#b26a51" d="M121 28V0H133V28Z"/>
  <path fill="#fff5de" d="M118 4V-1H136V4Z"/>
  <path fill="#bad0c9" d="M36 6H128L166 43H78Z"/>
  <path fill="#fff4dc" d="M-9 44L37 4H128L131 10H41L79 41L166 41L165 46H77L38 15L-6 51Z"/>
  <path fill="#402d27" d="M19 86V50H59V86Z"/>
  <path stroke="#ae7360" fill="none" stroke-width="2" d="M19 50L59 86M59 50L19 86"/>
  <g fill="#ffcd70"><circle cx="39" cy="35" r="6"/><path d="M93 54h19v17H93zM127 54h19v17h-19z"/></g>
  <path stroke="#743e35" stroke-width="2" d="M102 54v17m34-17v17M93 62h19m15 0h19M39 29v12m-6-6h12"/>
  <path fill="#f5f3df" d="M-10 86Q10 79 45 85T160 80L169 91H-10Z"/>
  <path d="M-2 46L39 13L78 45H160" fill="none" stroke="#ffe196" stroke-dasharray=".1 9" stroke-width="3.4" stroke-linecap="round"/>`;

// Cover art for browsers without a 2D context or the optional gait module.
function warmCover(w,h,width) {
  const stacked=matchMedia("(max-width:840px)").matches;
  const x=w*(width>=640 ? .42 : .40), y=h*(stacked ? .84 : .875);
  const scale=Math.min(w*.00148,stacked ? .56 : .67);
  const moonX=Math.min(w*.57,w-150*w/width), moonY=stacked?114:87;
  const treeX=w*(stacked ? .14 : .9);
  const trees=["#91acac","#50797b","#245456"].map((color,layer) =>
    Array.from({length:Math.ceil(w/9)+2},(_,i)=>{
      const base=202+layer*18+4*Math.sin(i*.27+layer);
      const size=.4+.25*layer+.32*Math.cos(i*4.63);
      return `<use href="#fir" fill="${color}" transform="translate(${9*i} ${base}) scale(${size})"/>`;
    }).join("")).join("");
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="sky" x2="0%" y2="100%">
        <stop stop-color="#0d2d3d"/><stop offset=".29" stop-color="#195163"/>
        <stop offset=".43" stop-color="#478594"/><stop offset=".64" stop-color="#f5d89e"/>
      </linearGradient>
      <radialGradient id="halo"><stop stop-color="#ffe69c"/><stop offset="1" stop-color="#ffc266" stop-opacity="0"/></radialGradient>
      <linearGradient id="snow" x2="0%" y2="100%"><stop stop-color="#f6f4ec"/><stop offset="1" stop-color="#d6e7e5"/></linearGradient>
      <linearGradient id="coat" x2="0%" y2="100%"><stop stop-color="#756c5f"/><stop offset=".57" stop-color="#395263"/><stop offset="1" stop-color="#152736"/></linearGradient>
      <path id="fir" d="M0-57L-5-39L-2-40L-8-26L-3-28L-11-12L-5-15L-15 1H-6V16H6V1H15L5-15L11-12L3-28L8-26L2-40L5-39Z"/>
    </defs>
    <rect width="100%" height="100%" fill="url(#sky)"/>
    <circle cx="${moonX}" cy="${moonY}" r="76" fill="url(#halo)"/>
    <circle cx="${moonX}" cy="${moonY}" r="19" fill="#fff4c4"/>
    <path fill="#739195" d="M0 198L${w*.11} 184L${w*.35} 213L${w*.54} 177L${w*.61} 191L${w*.72} 162L${w} 205V320H0Z"/>
    ${trees}
    <g transform="translate(${w*.755-21} 211) scale(.28)">${lodge}</g>
    <g transform="translate(${treeX} 240)">
      <use href="#fir" fill="#28514f" transform="scale(1.28)"/>
      <circle cy="-73" r="11" fill="url(#halo)"/>
      <path fill="#ffe4a0" d="M0-79L1-74L6-73L1-72L0-67L-1-72L-6-73L-1-74Z"/>
      <path stroke="#ffd985" stroke-width="2.6" stroke-linecap="round" stroke-dasharray=".1 6" fill="none" d="M-5-49Q0-45 5-49M-9-36Q0-31 9-36M-13-21Q0-15 13-21"/>
    </g>
    <path d="M0 235Q${w*.25} 242 ${w*.5} 236T${w} 235V320H0Z" fill="url(#snow)" stroke="#fff9e7"/>
    <g transform="translate(${x} ${y}) scale(${scale})">
      <path d="M-36-58V4M36-54V7M-45-48L46-42" stroke-width="6" stroke="#1b3435"/>
      <path d="M-45-51L46-45M-40-59H-32M32-55H40" stroke="#e4ede9" stroke-width="2"/>
      <g transform="translate(-163 -244)" fill="#152736">
        <path fill="#385766" d="M98 148Q70 184 37 209L42 217Q80 197 114 152ZM236 122Q277 162 298 134L277 136L252 114Z"/>
        <path d="M84 112Q35 98 8 148L56 134L22 162Q60 145 89 123Z"/>
        <path fill="url(#coat)" d="M74 114Q100 84 154 98Q205 106 232 70Q256 40 275 36L283 22L287 34L294 26L296 39L322 72Q326 80 315 83L294 78Q280 79 274 96Q250 130 232 140Q190 160 114 148Q86 140 74 114"/>
        <path d="M96 134L52 214L60 220Q94 191 124 140ZM224 124Q270 182 308 134L301 126Q270 158 238 114Z"/>
        <path d="M78 112Q100 84 154 98Q205 106 232 70Q256 40 275 36L283 22M236 116Q270 163 304 128" fill="none" stroke="#ffe4b5" stroke-width="1.7"/>
        <path d="M232 80Q196 74 152 84Q195 96 228 90Q245 98 271 97L274 90Q248 90 232 80" fill="#c53d30" stroke="#e8b15b"/>
        <circle cx="267" cy="100" r="4" fill="#f0c06d"/>
      </g>
    </g>
  </svg>`;
}

function landscape(aspect, variant, width) {
  const h = 320, w = Math.round(h * aspect);
  if (variant === "cover") return warmCover(w,h,width);
  const rail = variant === "rail", upload = variant === "upload";
  const narrow = w < 470;
  // Keep tree silhouettes and stars still across re-renders.
  let seed = 1439;
  const rand = () => ((seed = Math.imul(seed, 16807) >>> 0) / 4294967296);
  const repeat = (n, fn) => Array.from({length:n}, (_,i)=>fn(i)).join("");
  const pos = (x,y,s,shape) => `<g transform="translate(${x} ${y}) scale(${s})">${shape}</g>`;
  const dot = (x,y,r,c) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
  const pinetree = (x,y,size,fill,lit=false) => {
    let branches = '<path d="M-2 -30H2V0H-2Z" fill="#4b3934"/>';
    for (let j=0;j<8;j++) {
      const v=-98+j*10, a=6+j*3.65, b=v+18;
      branches += `<path d="M0 ${v} Q${-a*.36} ${b-5} ${-a} ${b} l${a*.24} -.6 -${a*.18} 4 Q0 ${b-1} ${a} ${b+4} l${-a*.17} -4  ${a*.23} 1 Q${a*.35} ${b-6} 0 ${v}" fill="${fill}"/>`;
      branches += `<path d="M${-a} ${b} Q${-a*.32} ${b-6} 0 ${v} Q${a*.35} ${b-6} ${a} ${b} L${a*.48} ${b-2} 0 ${b-7} ${-a*.4} ${b-2}Z" fill="#d3e5dd" opacity="${j % 3 === 1 ? .89 : .68}"/>`;
    }
    if (lit) {
      for (let j=0;j<5;j++) {
        const v=-80+j*15,a=6+j*5.1;
        branches += `<path d="M${-a} ${v} q${a} 9 ${2*a} 0" fill="none" stroke="#d5a253" stroke-width=".6"/>`;
        branches += repeat(j+4,i=>{
          const t=i/(j+3), px=a*(2*t-1), py=v+18*t*(1-t);
          const color = (i+j)%3 ? "#ffe29a" : "#f86a4b";
          return dot(px,py,4.8,"url(#glow)") + dot(px,py,1.45,color);
        });
      }
      branches += '<g class="shine"><circle cy="-98" r="21" fill="url(#glow)"/><path d="M0-105L2-100L8-100L3-96L5-90L0-94L-5-90L-3-96L-8-100L-2-100Z" fill="#ffdf86"/></g>';
    }
    return pos(x,y,size/100,branches);
  };
  const treeSize = Math.min(w*.39, rail ? 199 : 214);
  const treeX = w - treeSize*.40;
  const moonX = upload ? .16*w : .76*w;
  const moonY = upload ? 70 : 84;
  const ridge = (y,amp,color) => {
    let d="M-8 "+y;
    for (let i=1; i<=13; i++) d+=" L"+Math.ceil(w*i/12)+" "+Math.round(y+amp*(rand()-.5));
    return `<path fill="${color}" d="${d}V320H-8Z"/>`;
  };
  const wood = (y,scale,color) => repeat(Math.floor(w/10)+1, i => {
    const x=i*10, s=scale*(.4+rand());
    return pos(x, y+Math.sin(x*.024)*7, s,
      `<path fill="${color}" d="M0-44L-7-26L-4-28L-11-13L-7-15L-16 4H15L7-15L11-12L4-27L7-26Z"/>`);
  });
  const fence = `<g stroke="#36555a" stroke-width="3" fill="none"><path d="M0 262L${w} 232M0 272L${w} 242"/>${repeat(Math.floor(w/38)+1, i=>{
    const y=255-i*38/w*30;
    return `<path d="M${i*38} ${y}v25" stroke-width="5"/><path d="M${i*38-3} ${y}h6" stroke="#fffbea"/>`;
  })}</g>`;
  const horseSize = Math.min(rail ? .44 : upload ? .57 : .69, w*.002);
  const horseX = rail ? .16*w : upload ? .195*w : .31*w;
  // Each moving layer has a second copy one scene above it for a seamless loop.
  const snow = [0,1,2].map(k=>{
    const flakes=repeat(Math.round(w/[5,11,23][k]),()=>{
      const x=Math.floor(rand()*(w+42))-21, y=Math.floor(rand()*320);
      const r=(.55+rand()*.7)*[.86,1.4,1.98][k];
      if(k===2 && rand()>.68) return pos(x,y,.45+rand()*.55,
        '<path d="M0-6V6M-5-3L5 3M-5 3L5-3M-2-5L0-3L2-5M-2 5L0 3L2 5" stroke="#fff" stroke-width="1.3" fill="none"/>');
      return dot(x,y,r.toFixed(2),"#fff");
    });
    return `<g class="fall" style="--time:${[23,14,9][k]}s;opacity:${[.48,.8,.88][k]}"><g id="flakes${k}">${flakes}</g><use href="#flakes${k}" y="-320"/></g>`;
  }).join("");
  return `<svg viewBox="0 0 ${w} 320" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="sky" x2="0%" y2="100%">
        <stop stop-color="#102f34"/><stop offset=".55" stop-color="#285054"/>
        <stop offset=".79" stop-color="#92aba3"/><stop offset="1" stop-color="#d7c397"/>
      </linearGradient>
      <radialGradient id="glow"><stop stop-color="#ffdb80" stop-opacity=".95"/><stop offset="1" stop-color="#ffad40" stop-opacity="0"/></radialGradient>
      <linearGradient id="snowbank" x2="0%" y2="100%">
        <stop stop-color="#faf7e6"/><stop offset="1" stop-color="#98bcbf"/>
      </linearGradient>
    </defs>
    <rect width="100%" height="100%" fill="url(#sky)"/>
    ${dot(moonX,moonY,66,"url(#glow)")}${dot(moonX,moonY,rail ? 13 : 19,"#fff4d1")}
    ${repeat(9,i => pos(rand()*w,rand()*130+12,.45+rand()*.7,'<path fill="#ffe5ab" d="M0-6L1-1L5 0L1 1L0 6L-1 1L-5 0L-1-1Z"/>'))}
    ${ridge(191,56,"#557575")}${ridge(209,56,"#48686a")}
    ${wood(228,.8,"#35595b")}${wood(244,1.03,"#264b4d")}
    <path fill="#b1cecc" d="M0 231Q${w*.35} 261 ${w} 214V320H0Z"/>
    ${rail ? "" : pos(w*.57, 223 - (narrow?26:38),narrow ? .3 : .44,lodge)}
    <path fill="url(#snowbank)" d="M0 247Q${w*.4} 206 ${w} 251V320H0Z"/>
    ${fence}
    <path fill="url(#snowbank)" d="M0 287Q${w*.48} 252 ${w} 254V320H0Z"/>
    ${pinetree(0,288,rail?116:141,"#163f3e")}${pinetree(.075*w,287,88,"#22504d")}
    ${pinetree(w,275,144,"#214b46")}
    ${pinetree(treeX,285,treeSize,"#103e35",true)}
    <g data-standing>${pos(horseX,293-152*horseSize,horseSize,horse)}</g>
    <path fill="#eef3e8" d="M0 299Q${w*.25} 329 ${w*.57} 295T${w} 301V320H0Z"/>
    ${snow}
    </svg>`;
}

class WinterPaddock extends HTMLElement {
  static get observedAttributes() { return ["still"]; }
  attributeChangedCallback() { this.ride?.sync(); }
  connectedCallback() {
    const root = this.shadowRoot || this.attachShadow({mode:"open"});
    this.setAttribute("aria-hidden", "true");
    const variant=this.getAttribute("variant");
    this.size = new ResizeObserver(([entry]) => {
      const {width,height} = entry.contentRect;
      if (!width || !height) return;
      if (this.ride && variant==="cover") return this.ride.resize(width,height);
      root.innerHTML = `<style>
        :host {display:block;overflow:hidden;pointer-events:none}
        svg {width:100%;height:100%;display:block}
        @keyframes drift {
          0% {transform:translate(0,0)}
          32% {transform:translate(10px,102.4px)}
          70% {transform:translate(-9px,224px)}
          100% {transform:translate(0,320px)}
        }
        @keyframes flurry {0%,65%,100%{opacity:.98} 77%,89%{opacity:.12}}
        @keyframes light {50%{opacity:.67}}
        .fall {animation:drift var(--time) linear infinite}
        svg {isolation:isolate}
        .fall:last-child use, .fall:last-child > g {animation:flurry 26s ease-in-out infinite}
        .shine {animation:light 3s ease-in-out infinite}
        :host([still]) * { animation-play-state:paused !important }
        @media (prefers-reduced-motion: reduce) { * {animation:none!important} }
      </style>${landscape(width/height, variant, width)}`;
      this.ride?.resize(width,height);
    });
    this.size.observe(this);
    this.toggleAttribute("still", paused || document.hidden);
    if (variant==="cover" || variant==="upload") {
      // Keep the SVG fallback if graphics support or the optional module is unavailable.
      const observer=this.size;
      import("./winter-ride.js").then(({mountRide,mountMeadow})=>{
        if (this.isConnected && observer===this.size) this.ride=variant==="cover" ? mountRide(this) : mountMeadow(this);
      }).catch(error=>console.warn("冬夜动画未能载入，保留静态马场",error));
    }
  }
  disconnectedCallback() {
    this.size?.disconnect();
    this.ride?.destroy();
    this.ride=null;
  }
}

let paused = false;
try { paused = localStorage.getItem("equivision-snow") === "off"; } catch {}
const toggle = document.getElementById("snow-toggle");
function setMotion() {
  document.querySelectorAll("winter-paddock").forEach(scene =>
    scene.toggleAttribute("still", paused || document.hidden));
  if (toggle) {
    toggle.setAttribute("aria-pressed", String(!paused));
    toggle.setAttribute("aria-label", "冬日动画");
    toggle.title = paused ? "开启动画" : "暂停动画";
    toggle.querySelector("span").textContent = toggle.title;
  }
}
customElements.define("winter-paddock", WinterPaddock);
toggle?.addEventListener("click", () => {
  paused = !paused;
  try { localStorage.setItem("equivision-snow", paused ? "off" : "on"); } catch {}
  setMotion();
});
document.addEventListener("visibilitychange", setMotion);
setMotion();
