(()=>{"use strict";
const reduce=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const css=document.createElement("style");
css.textContent=`
/* Reversible visual layer: all additions use fx-* classes and variables. */
:root{--fx-progress:0%;--fx-ease:cubic-bezier(.22,.7,.2,1)}
#fx-progress{position:fixed;z-index:9999;top:0;left:0;width:var(--fx-progress);height:2px;background:var(--silver,#b9c2cc);pointer-events:none;transform-origin:left;box-shadow:0 0 10px color-mix(in srgb,var(--silver,#b9c2cc) 35%,transparent)}
.fx-reveal{opacity:0;transform:translate3d(0,18px,0);transition:opacity .7s var(--fx-ease),transform .7s var(--fx-ease);transition-delay:var(--fx-delay,0ms)}
.fx-reveal.fx-in{opacity:1;transform:none}
.fx-cascade>*{--fx-delay:0ms}
.fx-cascade>*:nth-child(2){--fx-delay:70ms}.fx-cascade>*:nth-child(3){--fx-delay:140ms}.fx-cascade>*:nth-child(4){--fx-delay:210ms}.fx-cascade>*:nth-child(5){--fx-delay:280ms}.fx-cascade>*:nth-child(6){--fx-delay:350ms}
.fx-hero-ready .hero h1,.fx-hero-ready .hero .sub,.fx-hero-ready .hero .btn{animation:fx-rise .85s var(--fx-ease) both}
.fx-hero-ready .hero .sub{animation-delay:120ms}.fx-hero-ready .hero .btn{animation-delay:210ms}
@keyframes fx-rise{from{opacity:0;transform:translate3d(0,16px,0)}to{opacity:1;transform:none}}
.fx-header-scrolled header{backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px)}
.fx-header-scrolled header{box-shadow:0 10px 28px #0002}
.fx-hover-lift{transition:transform .35s var(--fx-ease),box-shadow .35s var(--fx-ease)}
@media(hover:hover) and (prefers-reduced-motion:no-preference){.fx-hover-lift:hover{transform:translateY(-5px);box-shadow:0 18px 38px #0003}}
.fx-link-line{background-image:linear-gradient(currentColor,currentColor);background-size:0 1px;background-position:0 100%;background-repeat:no-repeat;transition:background-size .28s ease}
@media(hover:hover){.fx-link-line:hover{background-size:100% 1px}}
.fx-shine{position:relative;overflow:hidden;isolation:isolate}
.fx-shine:after{content:"";position:absolute;inset:-1px auto -1px -60%;width:35%;background:linear-gradient(100deg,transparent,#ffffff24,transparent);transform:skewX(-18deg);transition:transform .75s ease;pointer-events:none}
@media(hover:hover) and (prefers-reduced-motion:no-preference){.fx-shine:hover:after{transform:translateX(470%) skewX(-18deg)}}
.fx-details summary{cursor:pointer}
.fx-details summary:after{transition:transform .28s ease}
.fx-details[open] summary:after{transform:rotate(180deg)}
#fx-top{position:fixed;right:20px;bottom:20px;z-index:80;width:44px;height:44px;border:1px solid var(--line,#b9c2cc2b);border-radius:50%;background:var(--black,#0a0b0d);color:var(--white,#eef2f6);opacity:0;pointer-events:none;transform:translateY(10px);transition:opacity .25s ease,transform .25s ease;cursor:pointer}
#fx-top.fx-show{opacity:1;pointer-events:auto;transform:none}
#fx-contact{position:fixed;right:20px;bottom:76px;z-index:79;display:grid;place-items:center;width:44px;height:44px;border:1px solid var(--line,#b9c2cc2b);border-radius:50%;background:var(--black,#0a0b0d);color:var(--white,#eef2f6);text-decoration:none;box-shadow:0 8px 26px #0003;transition:transform .25s ease,box-shadow .25s ease}
@media(hover:hover){#fx-contact:hover{transform:translateY(-3px);box-shadow:0 12px 30px #0004}}
.fx-field-focus:focus-within{filter:drop-shadow(0 0 5px #b9c2cc25)}
.fx-success-mark{display:inline-block;margin-left:8px;opacity:0;transform:scale(.7);transition:opacity .25s ease,transform .25s ease}
.fx-success-mark.fx-show{opacity:1;transform:scale(1)}
.fx-preload{position:fixed;inset:0;z-index:10000;display:grid;place-items:center;background:var(--black,#0a0b0d);opacity:1;transition:opacity .25s ease;pointer-events:none}
.fx-preload.fx-done{opacity:0}
.fx-preload span{font:500 11px/1.5 Inter,system-ui,sans-serif;letter-spacing:.22em;color:var(--silver,#b9c2cc)}
@media(prefers-reduced-motion:reduce){.fx-reveal{opacity:1;transform:none;transition:none}.fx-hero-ready .hero h1,.fx-hero-ready .hero .sub,.fx-hero-ready .hero .btn{animation:none}#fx-top,#fx-contact,.fx-hover-lift,.fx-link-line,.fx-shine:after{transition:none}}
`;
document.head.append(css);
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>Array.from(r.querySelectorAll(s));
function init(){
 const home=!!$(".hero")&&!!$("main");
 const bar=document.createElement("div");bar.id="fx-progress";document.body.append(bar);
 const top=document.createElement("button");top.id="fx-top";top.type="button";top.setAttribute("aria-label","Наверх");top.textContent="↑";document.body.append(top);
 top.addEventListener("click",()=>window.scrollTo({top:0,behavior:reduce?"auto":"smooth"}));
 const updateScroll=()=>{const max=document.documentElement.scrollHeight-innerHeight;const p=max>0?Math.min(100,scrollY/max*100):0;document.documentElement.style.setProperty("--fx-progress",p+"%");top.classList.toggle("fx-show",scrollY>500);document.body.classList.toggle("fx-header-scrolled",scrollY>30)};
 addEventListener("scroll",updateScroll,{passive:true});addEventListener("resize",updateScroll,{passive:true});updateScroll();
 if(home){
  document.body.classList.add("fx-hero-ready");
  const hero=$(".hero"),scene=$(".hero .scene");
  if(scene&&!reduce&&matchMedia("(pointer:fine)").matches){
   let frame=0,px=0,py=0;
   hero.addEventListener("pointermove",e=>{const r=hero.getBoundingClientRect();px=(e.clientX-r.left)/r.width-.5;py=(e.clientY-r.top)/r.height-.5;if(!frame)frame=requestAnimationFrame(()=>{scene.style.transform="translate3d("+(-px*7)+"px,"+(-py*5)+"px,0)";frame=0})},{passive:true});
   hero.addEventListener("pointerleave",()=>{scene.style.transform=""},{passive:true});
  }
  const contact=$('a[href^="tel:"]');
  if(contact){const link=document.createElement("a");link.id="fx-contact";link.href=contact.href;link.setAttribute("aria-label","Связаться по телефону");link.textContent="☎";document.body.append(link)}
  const revealTargets=$$("main section,main .hero>div:first-child,main .cases article,main .pr>div,main details");
  if(!reduce&&"IntersectionObserver"in window){
   const io=new IntersectionObserver(entries=>entries.forEach(e=>{if(e.isIntersecting){e.target.classList.add("fx-in");io.unobserve(e.target)}}),{threshold:.08,rootMargin:"0px 0px -35px 0px"});
   revealTargets.forEach(el=>{el.classList.add("fx-reveal");io.observe(el)});
  }else revealTargets.forEach(el=>el.classList.add("fx-in"));
  $$(".cases,.pr").forEach(el=>el.classList.add("fx-cascade"));
  $$("#areas details,#practice article,#principles .pr>div").forEach(el=>el.classList.add("fx-hover-lift"));
  $$("a:not(.btn):not(.brand)").forEach(el=>el.classList.add("fx-link-line"));
  $$(".btn").forEach(el=>el.classList.add("fx-shine"));
  $$("details").forEach(el=>el.classList.add("fx-details"));
  $$("form label").forEach(el=>el.classList.add("fx-field-focus"));
  const form=$("#f");
  if(form){
   const note=$("#formNote");
   const observer=new MutationObserver(()=>{if(note&&/отправлен|успеш|принят/i.test(note.textContent)){let mark=$(".fx-success-mark",note);if(!mark){mark=document.createElement("span");mark.className="fx-success-mark";mark.textContent="✓";mark.setAttribute("aria-label","Успешно");note.append(mark)}requestAnimationFrame(()=>mark.classList.add("fx-show"))}});
   if(note)observer.observe(note,{childList:true,subtree:true,characterData:true});
  }
  // Existing content has no verified review quotes, portrait image, or factual numerical counters.
  // Do not invent testimonials, statistics, or an attorney portrait.
 }
 // Lazy-load all existing images without overriding explicitly chosen loading modes.
 const lazy=()=>$$("img").forEach(img=>{if(!img.hasAttribute("loading"))img.loading="lazy";img.decoding="async"});
 if("requestIdleCallback"in window)requestIdleCallback(lazy,{timeout:1000});else setTimeout(lazy,200);
 // Short branded preloader; never delays the page longer than one second.
 if(home&&!reduce&&document.readyState!=="complete"){
  const loader=document.createElement("div");loader.className="fx-preload";const brand=$(".brand");const label=document.createElement("span");label.textContent=brand?brand.textContent.trim().replace(/\s+/g," "):"АДВОКАТСКИЙ КАБИНЕТ";loader.append(label);document.body.append(loader);
  const done=()=>{loader.classList.add("fx-done");setTimeout(()=>loader.remove(),280)};
  addEventListener("load",done,{once:true});setTimeout(done,850);
 }
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init,{once:true});else init();
})();