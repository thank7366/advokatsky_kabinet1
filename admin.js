let csrf='',leads=[],messages=[],selected=0,onlyUnread=false;
const $=id=>document.getElementById(id);
async function api(url,data){
 const r=await fetch(url,{method:data?'POST':'GET',headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});
 const j=await r.json();if(!r.ok)throw Error(j.error||'Ошибка');return j
}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function unreadFor(id){return messages.filter(m=>m.lead_id===id&&m.sender==='client'&&!m.seen).length}
function render(){
 const total=messages.filter(m=>m.sender==='client'&&!m.seen).length;
 $('unreadTotal').textContent=total?String(total):'Нет новых сообщений';
 $('unreadTotal').classList.toggle('has-unread',total>0);
 $('leads').innerHTML='';
 const visibleLeads=onlyUnread?leads.filter(l=>unreadFor(l.id)>0):leads;
 $('filterUnread').textContent=onlyUnread?'Показать все заявки':'Только непрочитанные';
 if(!visibleLeads.length)$('leads').textContent=onlyUnread?'Непрочитанных сообщений нет.':'Заявок пока нет.';
 visibleLeads.forEach(l=>{
  const count=unreadFor(l.id),e=document.createElement('div');
  e.className='item'+(selected===l.id?' active':'');
  e.innerHTML=`<div class="item-head"><b>№${l.id} · ${esc(l.name)}</b>${count?`<span class="unread-badge">${count} новых</span>`:''}</div><br>${esc(l.topic)}<br><small>${esc(l.status)} · ${new Date(l.created*1000).toLocaleString()}</small>`;
  e.onclick=()=>openLead(l.id);$('leads').append(e)
 });
 const l=leads.find(x=>x.id===selected);
 if(!l){$('title').textContent='Выберите заявку';$('details').innerHTML='';$('chat').innerHTML='';$('reply').classList.add('hidden');return}
 $('title').textContent=`Заявка №${l.id} · ${l.name}`;
 $('details').innerHTML=`<p><b>Email:</b> ${esc(l.email)}<br><b>Контакт:</b> ${esc(l.contact)}<br><b>Тема:</b> ${esc(l.topic)}<br><b>Текст:</b> ${esc(l.message)}</p>`;
 $('chat').innerHTML='';
 messages.filter(m=>m.lead_id===selected).forEach(m=>{
  const e=document.createElement('div');e.className='msg '+(m.sender==='client'?'client':'');
  const media=m.attachment_id?(m.attachment_mime&&m.attachment_mime.startsWith('video/')?'<video controls preload="metadata" src="/api/attachment?id='+encodeURIComponent(m.attachment_id)+'"></video>':'<a target="_blank" rel="noopener" href="/api/attachment?id='+encodeURIComponent(m.attachment_id)+'"><img loading="lazy" src="/api/attachment?id='+encodeURIComponent(m.attachment_id)+'" alt="Вложение"></a><div><a target="_blank" rel="noopener" href="/api/attachment?id='+encodeURIComponent(m.attachment_id)+'">'+esc(m.attachment_name||'Открыть файл')+'</a></div>'):'';
  e.innerHTML=`<small>${m.sender==='admin'?'Вы':'Клиент'} · ${new Date(m.created*1000).toLocaleString()}</small><div>${esc(m.body)}</div>`+media;$('chat').append(e)
 });
 $('reply').classList.remove('hidden')
}
async function load(){const d=await api('/api/admin/data');leads=d.leads;messages=d.messages;render()}
async function openLead(id){
 selected=id;
 try{await api('/api/admin/seen',{lead_id:id,csrf});await load()}
 catch(e){selected=id;render();$('notice').textContent=e.message}
}
$('login').onsubmit=async e=>{e.preventDefault();try{const d=await api('/api/admin/login',Object.fromEntries(new FormData(e.target)));csrf=d.csrf;$('auth').classList.add('hidden');$('panel').classList.remove('hidden');await load()}catch(x){$('err').textContent=x.message}};
$('reply').onsubmit=async e=>{e.preventDefault();try{const d=Object.fromEntries(new FormData(e.target));await api('/api/admin/reply',{...d,lead_id:selected,csrf});$('notice').textContent='Ответ отправлен клиенту.';e.target.elements.body.value='';await load()}catch(x){$('notice').textContent=x.message}};
$('filterUnread').onclick=()=>{onlyUnread=!onlyUnread;render()};
$('logout').onclick=async()=>{await api('/api/logout',{csrf});location.reload()};
setInterval(()=>{if(!$('panel').classList.contains('hidden'))load().catch(()=>{})},12000);