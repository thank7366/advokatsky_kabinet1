(()=>{"use strict";
const root=document.documentElement;
const reduce=matchMedia("(prefers-reduced-motion: reduce)").matches;
const css=document.createElement("style");
css.textContent=`
:where(button,.btn,.attach-btn,a[role=button]){transition:transform .18s ease,filter .18s ease,box-shadow .18s ease,border-color .18s ease}
@media (hover:hover) and (prefers-reduced-motion:no-preference){:where(button,.btn,.attach-btn,a[role=button]):hover{transform:translateY(-2px);filter:brightness(1.12)}}
:where(button,.btn,.attach-btn,a[role=button]):active{transform:translateY(1px) scale(.985)}
.fx-ripple{position:relative;overflow:hidden;isolation:isolate}\n.fx-observe{opacity:0;transform:translateY(12px);transition:opacity .45s ease,transform .45s ease}.fx-observe.fx-visible{opacity:1;transform:none}
.fx-ripple-wave{position:absolute;border-radius:50%;pointer-events:none;background:currentColor;opacity:.16;transform:scale(0);animation:fx-ripple .55s ease-out forwards;z-index:0}
@keyframes fx-ripple{to{transform:scale(1);opacity:0}}
.fx-sound-toggle{position:fixed;z-index:9999;right:16px;bottom:16px;width:42px;height:42px;border-radius:50%;border:1px solid #b9c2cc66;background:#111418eF;color:#eef2f6;box-shadow:0 8px 26px #0005;backdrop-filter:blur(12px);font:500 17px/1 system-ui;cursor:pointer}
.fx-sound-toggle[aria-pressed="false"]{opacity:.68}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{scroll-behavior:auto!important;animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}}
`;
document.head.append(css);
let enabled=true;try{enabled=localStorage.getItem("cabinet_ui_sound")!=="off"}catch{}
let audio=null,lastSound=0;
function unlockAudio(){
 try{const C=window.AudioContext||window.webkitAudioContext;if(!C)return false;audio=audio||new C();if(audio.state==="suspended")audio.resume().catch(()=>{});return true}catch{return false}
}
function tone(freq,start,duration,volume=.055,type="sine"){
 if(!enabled||!unlockAudio())return;
 try{
  const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime+Math.max(0,start);
  o.type=type;o.frequency.setValueAtTime(freq,t);
  g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(volume,t+.018);g.gain.exponentialRampToValueAtTime(.0001,t+duration);
  o.connect(g);g.connect(audio.destination);o.start(t);o.stop(t+duration+.035);
 }catch{}
}
function play(kind){
 const now=performance.now();if(now-lastSound<65)return;lastSound=now;
 if(kind==="submit"){tone(523.25,0,.12,.065);tone(659.25,.075,.16,.06);tone(783.99,.15,.19,.05)}
 else if(kind==="nav"){tone(440,0,.09,.055);tone(587.33,.055,.12,.045)}
 else if(kind==="toggle"){tone(392,0,.08,.05,"triangle");tone(523.25,.045,.1,.04,"triangle")}
 else{tone(587.33,0,.075,.05);tone(698.46,.045,.09,.04)}
}
const toggle=document.createElement("button");toggle.type="button";toggle.className="fx-sound-toggle";toggle.setAttribute("aria-label",enabled?"Выключить звуки кнопок":"Включить звуки кнопок");toggle.setAttribute("aria-pressed",String(enabled));toggle.textContent=enabled?"♪":"♫̸";
toggle.addEventListener("click",()=>{enabled=!enabled;try{localStorage.setItem("cabinet_ui_sound",enabled?"on":"off")}catch{};toggle.textContent=enabled?"♪":"♫̸";toggle.setAttribute("aria-pressed",String(enabled));toggle.setAttribute("aria-label",enabled?"Выключить звуки кнопок":"Включить звуки кнопок");if(enabled)play("toggle")});
document.addEventListener("DOMContentLoaded",()=>{
 document.body.append(toggle);
 document.addEventListener("pointerdown",()=>{if(enabled)unlockAudio()},{passive:true});\n document.addEventListener("touchstart",()=>{if(enabled)unlockAudio()},{passive:true,once:true});\n document.addEventListener("click",e=>{
  const el=e.target.closest("button,.btn,.attach-btn,a[role=button]");if(!el||el===toggle)return;
  el.classList.add("fx-ripple");
  const kind=el.matches("form button[type=submit],form button:not([type]),button[type=submit]")?"submit":el.matches("a")?"nav":el.matches("[aria-pressed]")?"toggle":"tap";
  play(kind);
  if(reduce)return;
  const r=el.getBoundingClientRect(),size=Math.max(r.width,r.height)*1.5;
  const wave=document.createElement("i");wave.className="fx-ripple-wave";wave.style.width=wave.style.height=size+"px";
  wave.style.left=(e.clientX-r.left-size/2)+"px";wave.style.top=(e.clientY-r.top-size/2)+"px";
  el.append(wave);wave.addEventListener("animationend",()=>wave.remove(),{once:true});
 },{passive:true});
 const imgs=[...document.images];const prep=()=>imgs.forEach(img=>{if(!img.hasAttribute("loading"))img.loading="lazy";img.decoding="async"});
 if("requestIdleCallback"in window)requestIdleCallback(prep,{timeout:1200});else setTimeout(prep,250);
 if(!reduce&&"IntersectionObserver"in window){
  const io=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add("fx-visible");io.unobserve(entry.target)}}),{rootMargin:"120px 0px"});
  document.querySelectorAll("main .panel,main .box,main section").forEach(el=>{el.classList.add("fx-observe");io.observe(el)});
 }
});
})();