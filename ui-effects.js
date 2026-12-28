(()=>{"use strict";
const reduce=matchMedia("(prefers-reduced-motion: reduce)").matches;
const css=document.createElement("style");
css.textContent=`
:where(button,.btn,.attach-btn,a[role=button]){transition:transform .18s ease,filter .18s ease,box-shadow .18s ease,border-color .18s ease}
@media (hover:hover) and (prefers-reduced-motion:no-preference){:where(button,.btn,.attach-btn,a[role=button]):hover{transform:translateY(-2px);filter:brightness(1.12)}}
:where(button,.btn,.attach-btn,a[role=button]):active{transform:translateY(1px) scale(.985)}
.fx-ripple{position:relative;overflow:hidden;isolation:isolate}
.fx-observe{opacity:0;transform:translateY(12px);transition:opacity .45s ease,transform .45s ease}.fx-observe.fx-visible{opacity:1;transform:none}
.fx-ripple-wave{position:absolute;border-radius:50%;pointer-events:none;background:currentColor;opacity:.16;transform:scale(0);animation:fx-ripple .55s ease-out forwards;z-index:0}
@keyframes fx-ripple{to{transform:scale(1);opacity:0}}
.fx-sound-toggle{position:fixed;z-index:9999;right:16px;bottom:16px;width:44px;height:44px;border-radius:50%;border:1px solid #b9c2cc88;background:#111418f2;color:#eef2f6;box-shadow:0 8px 26px #0005;backdrop-filter:blur(12px);font:500 18px/1 system-ui;cursor:pointer}
.fx-sound-toggle[aria-pressed=false]{opacity:.68}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{scroll-behavior:auto!important;animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}}
`;
document.head.append(css);
let enabled=true;try{enabled=localStorage.getItem("cabinet_ui_sound")!=="off"}catch{}
let audio=null,lastSound=0;
function getAudio(){
 const C=window.AudioContext||window.webkitAudioContext;
 if(!C)return null;
 try{if(!audio)audio=new C();return audio}catch{return null}
}
function unlockAudio(){
 const ctx=getAudio();if(!ctx)return;
 if(ctx.state==="suspended")ctx.resume().catch(()=>{});
}
function sequence(notes){
 const ctx=getAudio();if(!ctx)return;
 const schedule=()=>{
  const base=ctx.currentTime+.012;
  for(const [freq,offset,duration,volume,wave] of notes){
   try{
    const osc=ctx.createOscillator(),gain=ctx.createGain();
    osc.type=wave||"sine";osc.frequency.setValueAtTime(freq,base+offset);
    gain.gain.setValueAtTime(.0001,base+offset);
    gain.gain.exponentialRampToValueAtTime(volume,base+offset+.012);
    gain.gain.exponentialRampToValueAtTime(.0001,base+offset+duration);
    osc.connect(gain);gain.connect(ctx.destination);
    osc.start(base+offset);osc.stop(base+offset+duration+.02);
   }catch{}
  }
 };
 if(ctx.state==="running")schedule();
 else ctx.resume().then(()=>{if(enabled&&ctx.state==="running")schedule()}).catch(()=>{});
}
function play(kind){
 if(!enabled)return;
 const now=performance.now();if(now-lastSound<70)return;lastSound=now;
 if(kind==="submit")sequence([[523.25,0,.13,.07],[659.25,.075,.15,.06],[783.99,.15,.18,.05]]);
 else if(kind==="nav")sequence([[440,0,.09,.055],[587.33,.055,.12,.05]]);
 else if(kind==="toggle")sequence([[392,0,.08,.055,"triangle"],[523.25,.05,.11,.05,"triangle"]]);
 else sequence([[587.33,0,.075,.06],[698.46,.05,.1,.05]]);
}
function init(){
 if(document.querySelector(".fx-sound-toggle"))return;
 const toggle=document.createElement("button");toggle.type="button";toggle.className="fx-sound-toggle";
 toggle.setAttribute("aria-label",enabled?"Выключить звуки кнопок":"Включить звуки кнопок");
 toggle.setAttribute("aria-pressed",String(enabled));toggle.textContent=enabled?"♪":"♫̸";
 document.body.append(toggle);
 toggle.addEventListener("click",()=>{
  enabled=!enabled;try{localStorage.setItem("cabinet_ui_sound",enabled?"on":"off")}catch{}
  toggle.textContent=enabled?"♪":"♫̸";
  toggle.setAttribute("aria-pressed",String(enabled));
  toggle.setAttribute("aria-label",enabled?"Выключить звуки кнопок":"Включить звуки кнопок");
  if(enabled){unlockAudio();play("toggle")}
 });
 document.addEventListener("pointerdown",()=>{if(enabled)unlockAudio()},{passive:true});
 document.addEventListener("keydown",e=>{if(enabled&&(e.key==="Enter"||e.key===" "))unlockAudio()});
 document.addEventListener("click",e=>{
  const el=e.target.closest("button,.btn,.attach-btn,a[role=button],summary");
  if(!el||el===toggle)return;
  if(enabled)unlockAudio();
  el.classList.add("fx-ripple");
  const kind=el.matches("form button[type=submit],form button:not([type]),button[type=submit]")?"submit":el.matches("a")?"nav":el.matches("[aria-pressed]")?"toggle":"tap";
  play(kind);
  if(reduce)return;
  const r=el.getBoundingClientRect(),size=Math.max(r.width,r.height)*1.5;
  const wave=document.createElement("i");wave.className="fx-ripple-wave";wave.style.width=wave.style.height=size+"px";
  wave.style.left=((e.clientX||r.left+r.width/2)-r.left-size/2)+"px";
  wave.style.top=((e.clientY||r.top+r.height/2)-r.top-size/2)+"px";
  el.append(wave);wave.addEventListener("animationend",()=>wave.remove(),{once:true});
 },{passive:true});
 const prep=()=>document.querySelectorAll("img").forEach(img=>{if(!img.hasAttribute("loading"))img.loading="lazy";img.decoding="async"});
 if("requestIdleCallback"in window)requestIdleCallback(prep,{timeout:1200});else setTimeout(prep,250);
 if(!reduce&&"IntersectionObserver"in window){
  const io=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add("fx-visible");io.unobserve(entry.target)}}),{rootMargin:"120px 0px"});
  document.querySelectorAll("main .panel,main .box,main section").forEach(el=>{el.classList.add("fx-observe");io.observe(el)});
 }
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init,{once:true});else init();
})();