(()=>{"use strict";
const reduce=window.matchMedia?.("(prefers-reduced-motion: reduce)").matches||false;
const fine=window.matchMedia?.("(hover:hover) and (pointer:fine)").matches||false;
const weak=(navigator.deviceMemory||8)<=4||(navigator.hardwareConcurrency||8)<=4||navigator.connection?.saveData;
const css=document.createElement("style");
css.textContent=`
:root{--fx-progress:0%;--fx-ease:cubic-bezier(.22,.7,.2,1);--fx-accent:var(--ice,var(--silver,#b9c2cc))}
#fx-progress{position:fixed;z-index:9999;top:0;left:0;width:100%;height:2px;transform:scaleX(var(--fx-scale,0));background:var(--fx-accent);pointer-events:none;transform-origin:left;box-shadow:0 0 10px color-mix(in srgb,var(--fx-accent) 35%,transparent)}
.fx-reveal{opacity:0;transform:translate3d(0,22px,0);transition:opacity .72s var(--fx-ease),transform .72s var(--fx-ease);transition-delay:var(--fx-delay,0ms)}
.fx-reveal.fx-in{opacity:1;transform:none}
.fx-cascade>*{--fx-delay:0ms}
.fx-cascade>*:nth-child(2){--fx-delay:65ms}.fx-cascade>*:nth-child(3){--fx-delay:130ms}.fx-cascade>*:nth-child(4){--fx-delay:195ms}.fx-cascade>*:nth-child(5){--fx-delay:260ms}.fx-cascade>*:nth-child(6){--fx-delay:325ms}
.fx-hero-ready .hero h1,.fx-hero-ready .hero .sub,.fx-hero-ready .hero .rule,.fx-hero-ready .hero .btn{animation:fx-rise .85s var(--fx-ease) both}
.fx-hero-ready .hero .sub{animation-delay:120ms}.fx-hero-ready .hero .btn{animation-delay:220ms}.fx-hero-ready .hero .rule{animation-delay:70ms}
@keyframes fx-rise{from{opacity:0;transform:translate3d(0,18px,0)}to{opacity:1;transform:none}}
.fx-header-scrolled header{backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);box-shadow:0 10px 28px #0002;transform:translateZ(0) scaleY(.96);transform-origin:top;transition:transform .28s ease,box-shadow .28s ease}
.fx-hover-lift{transition:transform .35s var(--fx-ease),box-shadow .35s var(--fx-ease)}
.fx-link-line{background-image:linear-gradient(currentColor,currentColor);background-size:0 1px;background-position:50% 100%;background-repeat:no-repeat;transition:background-size .28s ease}
.fx-shine{position:relative;overflow:hidden;isolation:isolate}
.fx-shine:after{content:"";position:absolute;inset:-1px auto -1px -60%;width:35%;background:linear-gradient(100deg,transparent,#ffffff24,transparent);transform:skewX(-18deg);transition:transform .75s ease;pointer-events:none}
.fx-image{filter:blur(12px);transform:scale(1.015);transition:filter .65s ease,transform .65s ease}
.fx-image.fx-loaded{filter:blur(0);transform:none}
.fx-spotlight{background-image:radial-gradient(300px circle at var(--fx-x,50%) var(--fx-y,50%),color-mix(in srgb,var(--fx-accent) 11%,transparent),transparent 72%),linear-gradient(150deg,#ffffff0e,#ffffff03)}
.fx-card-tilt{transform-style:preserve-3d;will-change:transform}
.fx-cursor-glow{position:fixed;z-index:1;left:0;top:0;width:240px;height:240px;border-radius:50%;pointer-events:none;opacity:0;background:radial-gradient(circle,color-mix(in srgb,var(--fx-accent) 10%,transparent),transparent 68%);filter:blur(10px);transform:translate3d(-50%,-50%,0);transition:opacity .25s}
.fx-preload{position:fixed;inset:0;z-index:10000;background:var(--black,#0a0b0d);pointer-events:none;clip-path:inset(0 0 0 0);transition:transform .75s cubic-bezier(.76,0,.24,1);transform-origin:top}
.fx-preload:before,.fx-preload:after{content:"";position:absolute;left:0;right:0;height:1px;background:var(--fx-accent);opacity:.5}
.fx-preload:before{top:50%}.fx-preload:after{top:calc(50% + 5px);opacity:.18}
.fx-preload.fx-done{transform:scaleY(0)}
.fx-preload span{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);font:500 11px/1.5 Inter,system-ui,sans-serif;letter-spacing:.22em;color:var(--silver,#b9c2cc);white-space:nowrap;transition:opacity .25s}
.fx-preload.fx-done span{opacity:0}
.fx-ripple{position:absolute;width:10px;height:10px;border-radius:50%;background:color-mix(in srgb,var(--fx-accent) 24%,transparent);pointer-events:none;transform:translate(-50%,-50%) scale(0);animation:fx-ripple .55s ease-out forwards}
@keyframes fx-ripple{to{transform:translate(-50%,-50%) scale(16);opacity:0}}
.fx-field-focus:focus-within{filter:drop-shadow(0 0 5px color-mix(in srgb,var(--fx-accent) 25%,transparent))}
.fx-field-error{animation:fx-shake .28s ease}
@keyframes fx-shake{25%{transform:translateX(-3px)}75%{transform:translateX(3px)}}
.fx-success-mark{display:inline-block;margin-left:8px;opacity:0;transform:scale(.7);transition:opacity .25s ease,transform .25s ease}
.fx-success-mark.fx-show{opacity:1;transform:scale(1)}
.fx-details summary:after{transition:transform .28s ease}
.fx-details[open] summary:after{transform:rotate(45deg)}
.fx-ring{stroke-dasharray:100;stroke-dashoffset:100;transition:stroke-dashoffset 1.1s var(--fx-ease)}
.fx-ring.fx-in{stroke-dashoffset:var(--fx-ring,0)}
@media(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference){.fx-hover-lift:hover{transform:translateY(-5px);box-shadow:0 18px 38px #0003}.fx-shine:hover:after{transform:translateX(470%) skewX(-18deg)}.fx-link-line:hover{background-size:100% 1px}.fx-card-tilt:hover{border-color:color-mix(in srgb,var(--fx-accent) 60%,transparent)}}
@media(prefers-reduced-motion:reduce){.fx-reveal{opacity:1;transform:none;transition:none}.fx-hero-ready .hero h1,.fx-hero-ready .hero .sub,.fx-hero-ready .hero .rule,.fx-hero-ready .hero .btn{animation:none}.fx-preload,.fx-cursor-glow{display:none}.fx-image{filter:none;transform:none;transition:none}.fx-ring{transition:none;stroke-dashoffset:var(--fx-ring,0)}.fx-hover-lift,.fx-link-line,.fx-shine:after,.fx-field-error{animation:none;transition:none}}
@media(max-width:700px){.fx-card-tilt{transform:none!important}}
`;
css.textContent+=`
/* Stronger, clearly visible motion pass; visual styling remains unchanged. */
.fx-reveal{transform:translate3d(0,34px,0) scale(.985);transition:opacity .9s cubic-bezier(.16,1,.3,1),transform .9s cubic-bezier(.16,1,.3,1);will-change:opacity,transform}
.fx-reveal.fx-in{opacity:1;transform:translate3d(0,0,0) scale(1)}
.fx-enter{animation:fx-enter .85s cubic-bezier(.16,1,.3,1) both}
@keyframes fx-enter{0%{opacity:0;transform:translate3d(0,24px,0) scale(.985);filter:blur(4px)}100%{opacity:1;transform:none;filter:blur(0)}}
.fx-hero-ready .hero h1 i{animation:fx-title .95s cubic-bezier(.16,1,.3,1) both}
.fx-hero-ready .hero h1 span+span i{animation-delay:.2s}
@keyframes fx-title{from{opacity:0;transform:translate3d(0,110%,0);filter:blur(8px)}to{opacity:1;transform:translate3d(0,0,0);filter:blur(0)}}
.fx-hero-ready .hero .btn{box-shadow:0 0 0 0 color-mix(in srgb,var(--fx-accent) 32%,transparent);animation:fx-rise .85s .28s both,fx-pulse 2.8s 1.2s ease-out infinite}
@keyframes fx-pulse{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--fx-accent) 28%,transparent)}65%{box-shadow:0 0 0 13px transparent}100%{box-shadow:0 0 0 0 transparent}}
.fx-header-scrolled header{transform:translateY(-1px) scaleY(.94);box-shadow:0 12px 35px #0005}
.fx-shine:after{width:48%;opacity:.8}
.fx-card-tilt{transition:transform .18s ease-out,border-color .3s,box-shadow .3s}
.fx-spotlight{background-image:radial-gradient(340px circle at var(--fx-x,50%) var(--fx-y,50%),color-mix(in srgb,var(--fx-accent) 18%,transparent),transparent 72%),linear-gradient(150deg,#ffffff0e,#ffffff03)}
.fx-cursor-glow{width:300px;height:300px;opacity:0;mix-blend-mode:screen}
.fx-reveal.fx-in,.fx-enter{will-change:auto}
@media(prefers-reduced-motion:reduce){.fx-enter{animation:none}.fx-hero-ready .hero .btn{animation:none}.fx-reveal{will-change:auto}}
`;\ndocument.head.append(css);
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>Array.from(r.querySelectorAll(s));
function preload(home){if(!home||reduce||document.readyState==="complete")return;const loader=document.createElement("div");loader.className="fx-preload";const label=document.createElement("span"),brand=$(".brand");label.textContent=brand?brand.textContent.trim().replace(/\s+/g," "):"АДВОКАТСКИЙ КАБИНЕТ";loader.append(label);document.body.append(loader);let ended=false;const done=()=>{if(ended)return;ended=true;loader.classList.add("fx-done");setTimeout(()=>loader.remove(),800)};addEventListener("load",done,{once:true});setTimeout(done,900)}
function scrollProgress(){let queued=false;const update=()=>{const max=document.documentElement.scrollHeight-innerHeight,p=max>0?Math.min(100,scrollY/max*100):0;document.documentElement.style.setProperty("--fx-scale",String(p/100));document.body.classList.toggle("fx-header-scrolled",scrollY>30);queued=false};const request=()=>{if(!queued){queued=true;requestAnimationFrame(update)}};addEventListener("scroll",request,{passive:true});addEventListener("resize",request,{passive:true});update()}
function reveal(root,selector){const targets=$$(selector,root);if(!targets.length)return;if(reduce||!("IntersectionObserver"in window)){targets.forEach(el=>el.classList.add("fx-in"));return}const io=new IntersectionObserver(entries=>entries.forEach(e=>{if(e.isIntersecting){e.target.classList.add("fx-in");io.unobserve(e.target)}}),{threshold:.08,rootMargin:"0px 0px -32px 0px"});targets.forEach(el=>{el.classList.add("fx-reveal");io.observe(el)})}
function images(root){$$("img",root).forEach(img=>{img.classList.add("fx-image");const done=()=>img.classList.add("fx-loaded");if(img.complete&&img.naturalWidth)done();else{img.addEventListener("load",done,{once:true});img.addEventListener("error",done,{once:true})}})}
function pointerEffects(home){if(!fine||reduce||weak)return;const glow=document.createElement("div");glow.className="fx-cursor-glow";document.body.append(glow);let x=0,y=0,gx=0,gy=0,raf=0;const tick=()=>{gx+=(x-gx)*.16;gy+=(y-gy)*.16;glow.style.transform="translate3d("+gx+"px,"+gy+"px,0) translate(-50%,-50%)";raf=0};addEventListener("pointermove",e=>{x=e.clientX;y=e.clientY;glow.style.opacity="1";if(!raf)raf=requestAnimationFrame(tick)},{passive:true});addEventListener("pointerleave",()=>glow.style.opacity="0");
if(home){const hero=$(".hero"),scene=$(".hero .scene");if(hero&&scene){let frame=0,px=0,py=0;hero.addEventListener("pointermove",e=>{const r=hero.getBoundingClientRect();px=(e.clientX-r.left)/r.width-.5;py=(e.clientY-r.top)/r.height-.5;if(!frame)frame=requestAnimationFrame(()=>{scene.style.transform="translate3d("+(-px*7)+"px,"+(-py*5)+"px,0)";frame=0})},{passive:true});hero.addEventListener("pointerleave",()=>scene.style.transform="")}}
$$(".cases article,.pr>div,.lead,.panel").forEach(card=>{if(card.closest("#keyPanel"))return;card.classList.add("fx-spotlight");card.addEventListener("pointermove",e=>{const r=card.getBoundingClientRect();card.style.setProperty("--fx-x",(e.clientX-r.left)+"px");card.style.setProperty("--fx-y",(e.clientY-r.top)+"px")},{passive:true})});
$$(".cases article,.pr>div").forEach(card=>{card.classList.add("fx-card-tilt");card.addEventListener("pointermove",e=>{if(card.matches(":hover")&&card.clientWidth>180){const r=card.getBoundingClientRect(),rx=((e.clientY-r.top)/r.height-.5)*-2,ry=((e.clientX-r.left)/r.width-.5)*2;card.style.transform="perspective(900px) rotateX("+rx+"deg) rotateY("+ry+"deg) translateY(-2px)"}},{passive:true});card.addEventListener("pointerleave",()=>{card.style.transform=""})});
$$(".btn,button").forEach(button=>{if(button.closest("#menu"))return;button.addEventListener("pointermove",e=>{if(button.disabled)return;const r=button.getBoundingClientRect(),dx=(e.clientX-r.left-r.width/2)*.08,dy=(e.clientY-r.top-r.height/2)*.08;button.style.translate=dx+"px "+dy+"px"},{passive:true});button.addEventListener("pointerleave",()=>button.style.translate="")})}
function clickRipples(){if(reduce)return;document.addEventListener("click",e=>{const target=e.target.closest("button,.btn");if(!target||target.disabled)return;const r=target.getBoundingClientRect(),dot=document.createElement("i");dot.className="fx-ripple";dot.style.left=(e.clientX-r.left)+"px";dot.style.top=(e.clientY-r.top)+"px";target.append(dot);setTimeout(()=>dot.remove(),600)},{passive:true})}
function initHome(){document.body.classList.add("fx-hero-ready");reveal(document,"main section,main .hero>div:first-child,main .cases article,main .pr>div,main details");$$(".cases,.pr").forEach(el=>el.classList.add("fx-cascade"));$$(".cases article,.pr>div").forEach(el=>el.classList.add("fx-hover-lift"));$$("a:not(.btn):not(.brand)").forEach(el=>el.classList.add("fx-link-line"));$$(".btn").forEach(el=>el.classList.add("fx-shine"));$$("details").forEach(el=>el.classList.add("fx-details"));$$("form label").forEach(el=>el.classList.add("fx-field-focus"));const form=$("#f"),note=$("#formNote");if(form&&note){const observer=new MutationObserver(()=>{if(/отправлен|успеш|принят/i.test(note.textContent)){let mark=$(".fx-success-mark",note);if(!mark){mark=document.createElement("span");mark.className="fx-success-mark";mark.textContent="✓";mark.setAttribute("aria-label","Успешно");note.append(mark)}requestAnimationFrame(()=>mark.classList.add("fx-show"))}});observer.observe(note,{childList:true,subtree:true,characterData:true})}}
function initAccount(){reveal(document,"main>.panel,main>#auth,main>#cabinet>.panel,main>#cabinet>.grid,main #consultationClientPanel,main #cabinet .grid>.panel");const root=$("#cabinet")||document;const observer=new MutationObserver(()=>{reveal(root,".lead:not(.fx-reveal):not(.fx-in),.msg:not(.fx-reveal):not(.fx-in)");images(root)});if(root!==document)observer.observe(root,{childList:true,subtree:true});$$(".btn,.tabs button,.attach-btn").forEach(el=>el.classList.add("fx-shine"));$$("form .field").forEach(el=>el.classList.add("fx-field-focus"))}
function init(){const home=!!$(".hero")&&!!$("main"),account=!!$("#auth")&&!!$("#cabinet");const bar=document.createElement("div");bar.id="fx-progress";document.body.append(bar);scrollProgress();preload(home);images(document);if(home)initHome();if(account)initAccount();\n// Reliable entry effects for initially rendered and asynchronously inserted cabinet content.\nconst enterTargets=()=>{$("main .panel,main .lead,main .msg,main .cases article,main .pr>div").forEach(el=>{if(!el.classList.contains("fx-enter")&&!el.classList.contains("fx-reveal")){el.classList.add("fx-enter");setTimeout(()=>el.classList.remove("fx-enter"),1000)}})};enterTargets();const enterObserver=new MutationObserver(enterTargets);enterObserver.observe(document.body,{childList:true,subtree:true});if(!weak)pointerEffects(home);clickRipples();$$("details").forEach(el=>el.classList.add("fx-details"));
$$("[data-fx-count]").forEach(el=>{if(reduce)return;const end=Number(el.dataset.fxCount);if(!Number.isFinite(end))return;let done=false;const io=new IntersectionObserver(entries=>entries.forEach(e=>{if(e.isIntersecting&&!done){done=true;const start=performance.now(),duration=900;const step=t=>{const p=Math.min(1,(t-start)/duration),v=Math.round(end*(1-Math.pow(1-p,3)));el.textContent=String(v);if(p<1)requestAnimationFrame(step)};requestAnimationFrame(step);io.disconnect()}}));io.observe(el)});
$$("[data-fx-ring]").forEach(el=>{const value=Math.max(0,Math.min(100,Number(el.dataset.fxRing)||0));el.style.setProperty("--fx-ring",String(100-value));el.classList.add("fx-ring");if(!reduce&&"IntersectionObserver"in window){const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){el.classList.add("fx-in");io.disconnect()}}));io.observe(el)}else el.classList.add("fx-in")})}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init,{once:true});else init();
})();