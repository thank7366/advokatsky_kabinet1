(async()=>{const Q=s=>document.querySelector(s),E=(t,p={},...c)=>{const e=Object.assign(document.createElement(t),p);e.append(...c);return e};
let S;try{const r=await fetch("/api/site");if(!r.ok)return;S=await r.json()}catch{return}
for(const[k,s]of Object.entries({sub:".sub",quote:".quote",aboutTitle:"#about h3",about:"#about h3+p",footer:"#foot"}))if(S[k])Q(s).textContent=S[k];
if(S.phone){const n=S.phone.replace(/[^\d+]/g,"");const a=Q('a.big[href^="tel:"]');a.href="tel:"+n;a.textContent=S.phone;Q("#copy").onclick=e=>navigator.clipboard.writeText(n).then(()=>e.target.textContent="Номер скопирован")}
if(S.telegram){const a=Q('a.big[href*="t.me"]');a.href="https://t.me/"+S.telegram.replace(/\W/g,"");a.textContent="Telegram @"+S.telegram.replace(/\W/g,"")}
if(S.areas?.length)Q("#areas .r").replaceChildren(...S.areas.map(([t,x])=>E("details",{name:"a"},E("summary",{textContent:t}),E("p",{textContent:x}),E("a",{className:"btn",href:"#contacts",textContent:"Обсудить дело",onclick:()=>Q("#ftopic").value=t}))));
(S.blocks||[]).forEach(([t,x])=>Q("#contacts").before(E("section",{className:"in"},E("h2",{textContent:t}),E("p",{textContent:x}))));
(S.hidden||[]).forEach(i=>{const s=document.getElementById(i);if(s){s.hidden=true;document.querySelectorAll(`nav a[href="#${i}"]`).forEach(a=>a.hidden=true)}});
if(S.photo?.startsWith("data:image/"))Q("#about .two").append(E("img",{src:S.photo,alt:"Адвокатский кабинет",loading:"lazy",style:"width:100%;border-radius:6px"}));
// Полная форма обращения
const f=Q("#f"),lab=(t,el)=>E("label",{},t,el),c=Q("#fcontact");c.type="tel";c.parentNode.firstChild.textContent="Номер телефона";Q("#fname").parentNode.firstChild.textContent="ФИО";
const mail=E("input",{type:"email",maxLength:80}),cat=E("select"),way=E("select"),hp=E("input",{hidden:true,name:"website",tabIndex:-1}),msg=E("p",{role:"status"});
[...document.querySelectorAll("#areas summary")].map(x=>x.textContent).concat("Другое").forEach(x=>cat.add(new Option(x)));["Телефон","Telegram","Электронная почта","Личная встреча"].forEach(x=>way.add(new Option(x)));
[cat,way].forEach(x=>x.style.cssText="display:block;width:100%;padding:10px;background:#15191f;color:inherit;border:1px solid #b9c2cc55");
c.parentNode.after(lab("Электронная почта",mail),lab("Категория вопроса",cat),lab("Способ связи",way),hp);const go=f.querySelector("button");go.textContent="Отправить обращение";f.append(msg);Q("#ready").remove();f.oninput=null;
f.onsubmit=async e=>{e.preventDefault();go.disabled=true;try{const r=await fetch("/api/leads",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:Q("#fname").value,phone:c.value,email:mail.value,subject:Q("#ftopic").value,category:cat.value,method:way.value,text:Q("#ftext").value,agree:f.querySelector("[type=checkbox]").checked,website:hp.value})}),j=await r.json();if(!r.ok)throw Error(j.error);msg.textContent=`Обращение принято. Номер: ${j.num}`;f.reset()}catch(x){msg.textContent=x.message||"Не удалось отправить. Позвоните нам."}go.disabled=false}})();
