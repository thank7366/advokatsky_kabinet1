let csrf='',leads=[],messages=[],history=[],selected=0,onlyUnread=false,loading=false,lastLoadedAt=null;
let knownClientMessageIds=new Set(),hasLoadedMessages=false,incomingNoticeTimer=0;
const $=id=>document.getElementById(id);
async function api(url,data){
 const r=await fetch(url,{method:data?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});
 let j={};try{j=await r.json()}catch{throw Error('Сервер вернул некорректный ответ. Обновите страницу.')}
 if(!r.ok)throw Error(j.error||'Ошибка запроса ('+r.status+')');return j
}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function unreadFor(id){return messages.filter(m=>m.lead_id===id&&m.sender==='client'&&!m.seen).length}
function statusClass(s){return s==='Завершена'?'done':s==='Ожидает клиента'?'wait':s==='В работе'?'work':''}
function showIncomingNotice(message){
 let notice=$('incomingNotice');
 if(!notice){
  const style=document.createElement('style');
  style.textContent='#incomingNotice{position:fixed;z-index:60;right:20px;bottom:20px;max-width:min(420px,calc(100vw - 40px));padding:15px 18px;border:1px solid #b9c2cc88;border-radius:8px;background:#101418;color:#eef2f6;box-shadow:0 16px 50px #0009;text-align:left;cursor:pointer}#incomingNotice strong{display:block;color:#b8d8ea;margin-bottom:4px}#incomingNotice span{display:block;color:#cbd2d9;font-size:13px;overflow-wrap:anywhere}#incomingNotice[hidden]{display:none!important}';
  document.head.append(style);
  notice=document.createElement('button');notice.type='button';notice.id='incomingNotice';notice.setAttribute('aria-live','polite');
  const title=document.createElement('strong');title.textContent='Новое сообщение клиента';
  const detail=document.createElement('span');notice.append(title,detail);
  notice.addEventListener('click',()=>{const id=Number(notice.dataset.lead);notice.hidden=true;if(id)openLead(id)});
  document.body.append(notice);
 }
 const lead=leads.find(item=>item.id===message.lead_id);
 notice.dataset.lead=message.lead_id;
 notice.querySelector('span').textContent='Заявка №'+message.lead_id+(lead?' · '+lead.name:'')+': '+String(message.body||'Вложение').slice(0,110);
 notice.hidden=false;
 clearTimeout(incomingNoticeTimer);
 incomingNoticeTimer=setTimeout(()=>{notice.hidden=true},9000);
}
function render(){
 const total=messages.filter(m=>m.sender==='client'&&!m.seen).length;
 $('unreadTotal').textContent=total?total+' новых':'Нет новых сообщений';$('unreadTotal').classList.toggle('has-unread',total>0);
 $('statAll').textContent=leads.length;$('statNew').textContent=total;
 $('statWork').textContent=leads.filter(l=>l.status==='В работе').length;
 $('statDone').textContent=leads.filter(l=>l.status==='Завершена').length;
 const q=$('search').value.trim().toLocaleLowerCase('ru'),st=$('statusFilter').value;
 const visible=leads.filter(l=>{
  const hay=[l.id,l.name,l.email,l.contact,l.topic,l.message,l.status].join(' ').toLocaleLowerCase('ru');
  return (!q||hay.includes(q))&&(!st||l.status===st)&&(!onlyUnread||unreadFor(l.id)>0)
 });
 $('filterUnread').textContent=onlyUnread?'Показать все заявки':'Только непрочитанные';
 $('shownCount').textContent=visible.length+' из '+leads.length;
 $('leads').innerHTML='';
 if(!visible.length){$('leads').innerHTML='<div class="empty">По заданным условиям заявки не найдены.</div>'}
 visible.forEach(l=>{
  const count=unreadFor(l.id),e=document.createElement('div');e.className='item'+(selected===l.id?' active':'');
  e.innerHTML='<div class="item-head"><b>№'+l.id+' · '+esc(l.name)+'</b>'+(count?'<span class="unread-badge">'+count+' новых</span>':'')+'</div><div class="item-topic">'+esc(l.topic)+'</div><div class="toolbar"><span class="status '+statusClass(l.status)+'">'+esc(l.status)+'</span><small>'+new Date(l.created*1000).toLocaleString('ru-RU')+'</small></div>';
  e.onclick=()=>openLead(l.id);$('leads').append(e)
 });
 const l=leads.find(x=>x.id===selected);
 if(!l){$('title').textContent='Выберите заявку';$('details').textContent='Откройте обращение слева, чтобы увидеть данные клиента и переписку.';$('chat').innerHTML='';$('reply').classList.add('hidden');$('quickActions').classList.add('hidden');return}
 $('title').textContent='Заявка №'+l.id+' · '+l.name;
 $('quickActions').classList.remove('hidden');$('quickStatus').value=l.status;$('statusNotice').textContent='';
 $('details').innerHTML='<div class="toolbar" style="margin-bottom:10px"><a class="btn secondary" href="/account?admin_preview=1&user_id='+encodeURIComponent(l.user_id)+'" target="_blank" rel="noopener">Открыть личный кабинет клиента</a></div><div class="detail-grid"><div class="detail"><span>EMAIL</span><b>'+esc(l.email)+'</b></div><div class="detail"><span>КОНТАКТ</span><b>'+esc(l.contact)+'</b></div><div class="detail"><span>ТЕМА</span><b>'+esc(l.topic)+'</b></div><div class="detail"><span>СТАТУС</span><b>'+esc(l.status)+'</b></div></div><div class="detail" style="margin-top:8px"><span>ПЕРВОНАЧАЛЬНОЕ ОБРАЩЕНИЕ</span>'+esc(l.message)+'</div>';
 $('chat').innerHTML='';
 const events=history.filter(h=>h.lead_id===selected);
 const timeline=document.createElement('div');timeline.className='status-timeline';timeline.innerHTML='<b>История статуса</b>'+(events.length?events.map(h=>'<div class="status-event"><span>'+esc(h.old_status||'Создана')+' → '+esc(h.new_status)+'</span><small>'+new Date(h.created*1000).toLocaleString('ru-RU')+'</small></div>').join(''):'<small>Изменений пока нет.</small>');$('chat').append(timeline);
 const thread=messages.filter(m=>m.lead_id===selected);
 if(!thread.length){const empty=document.createElement('div');empty.className='empty';empty.textContent='Сообщений пока нет.';$('chat').append(empty)}
 thread.forEach(m=>{
  const e=document.createElement('div');e.className='msg '+(m.sender==='client'?'client':'');
  const media=m.attachment_id?(m.attachment_mime&&m.attachment_mime.startsWith('video/')?'<video controls preload="metadata" src="/api/attachment?id='+encodeURIComponent(m.attachment_id)+'"></video>':'<a target="_blank" rel="noopener" href="/api/attachment?id='+encodeURIComponent(m.attachment_id)+'"><img loading="lazy" src="/api/attachment?id='+encodeURIComponent(m.attachment_id)+'" alt="Вложение"></a><div><a target="_blank" rel="noopener" href="/api/attachment?id='+encodeURIComponent(m.attachment_id)+'">'+esc(m.attachment_name||'Открыть файл')+'</a></div>'):'';
  e.innerHTML='<small>'+(m.sender==='admin'?'Вы':'Клиент')+' · '+new Date(m.created*1000).toLocaleString('ru-RU')+'</small><div>'+esc(m.body)+'</div>'+media;$('chat').append(e)
 });
 $('reply').classList.remove('hidden');$('reply').elements.status.value=l.status==='Новая'?'В работе':l.status;
}
async function load(silent=false){
 if(loading)return;loading=true;$('refresh').disabled=true;
 try{const d=await api('/api/admin/data');leads=d.leads||[];messages=d.messages||[];history=d.history||[];const incoming=messages.filter(m=>m.sender==='client');if(hasLoadedMessages){const fresh=incoming.filter(m=>!knownClientMessageIds.has(m.id));if(fresh.length)showIncomingNotice(fresh[fresh.length-1])}knownClientMessageIds=new Set(incoming.map(m=>m.id));hasLoadedMessages=true;render();lastLoadedAt=new Date();$('updated').textContent='Обновлено: '+lastLoadedAt.toLocaleTimeString('ru-RU');updateSettings(true)}
 catch(e){updateSettings(false,e.message);if(!silent)$('notice').textContent=e.message}
 finally{loading=false;$('refresh').disabled=false}
}
async function openLead(id){
 selected=id;
 try{await api('/api/admin/seen',{lead_id:id,csrf});await load()}
 catch(e){render();$('notice').textContent=e.message}
}
$('login').onsubmit=async e=>{e.preventDefault();try{const d=await api('/api/admin/login',Object.fromEntries(new FormData(e.target)));csrf=d.csrf;$('auth').classList.add('hidden');$('panel').classList.remove('hidden');await load()}catch(x){$('err').textContent=x.message}};
$('reply').onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;try{const d=Object.fromEntries(new FormData(e.target));await api('/api/admin/reply',{...d,lead_id:selected,csrf});$('notice').textContent='Ответ отправлен клиенту.';e.target.elements.body.value='';await load()}catch(x){$('notice').textContent=x.message}finally{button.disabled=false}};
$('filterUnread').onclick=()=>{onlyUnread=!onlyUnread;render()};
$('search').oninput=render;$('statusFilter').onchange=render;
$('clearFilters').onclick=()=>{$('search').value='';$('statusFilter').value='';onlyUnread=false;render();$('search').focus()};
$('nextUnread').onclick=()=>{
 const pending=leads.filter(l=>unreadFor(l.id)>0);
 if(!pending.length){$('notice').textContent='Непрочитанных сообщений нет.';return}
 const index=pending.findIndex(l=>l.id===selected);
 const next=pending[(index+1)%pending.length];
 $('search').value='';$('statusFilter').value='';onlyUnread=true;render();openLead(next.id);
};
$('refresh').onclick=()=>load();
document.addEventListener('keydown',e=>{
 if(e.key==='/'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)){e.preventDefault();$('search').focus()}
 if(e.key==='Escape'&&document.activeElement===$('search')){$('search').value='';render();$('search').blur()}
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='r'){e.preventDefault();load()}
});
$('logout').onclick=async()=>{try{await api('/api/logout',{csrf})}finally{location.reload()}};
setInterval(()=>{if(document.visibilityState==='visible'&&!$('panel').classList.contains('hidden'))load(true)},15000);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&!$('panel').classList.contains('hidden'))load(true)});
function updateSettings(serverOk,error=''){const s=$('siteStatus');if(!s)return;s.textContent=serverOk?'Доступен':'Нет связи';s.style.color=serverOk?'#9cdbbd':'#ffaaa3';$('sessionStatus').textContent=serverOk?'Активна':'Проверка';$('dataStatus').textContent=lastLoadedAt?lastLoadedAt.toLocaleTimeString('ru-RU'):'Нет данных';$('browserStatus').textContent=navigator.onLine?'В сети':'Офлайн';$('browserStatus').style.color=navigator.onLine?'#9cdbbd':'#ffaaa3';if(serverOk&&$('settingsPanel')&&!$('settingsPanel').classList.contains('hidden'))api('/api/admin/audit').then(d=>{$('backupInfo').textContent=d.backup.available?'Есть · '+d.backup.count+' коп.':'Ожидает первой копии';const e=(d.events||[])[0];$('auditInfo').textContent=e?((e.success?'Успешный':'Неудачный')+' · '+new Date(e.created*1000).toLocaleString('ru-RU')):'Событий пока нет'}).catch(()=>{$('backupInfo').textContent='Нет данных';$('auditInfo').textContent='Нет данных'})}
$('settingsToggle').onclick=()=>{$('settingsPanel').classList.toggle('hidden');if(!$('settingsPanel').classList.contains('hidden'))updateSettings(true)};
$('settingsClose').onclick=()=>$('settingsPanel').classList.add('hidden');
addEventListener('online',()=>updateSettings(!!lastLoadedAt));addEventListener('offline',()=>updateSettings(false,'Нет соединения'));


function csvCell(value){const raw=String(value??'');const first=raw.trimStart()[0]||'';const safe='=+-@'.includes(first)?"'"+raw:raw;return '"'+safe.replace(/"/g,'""')+'"'}
function exportCsv(){
 const q=$('search').value.trim().toLocaleLowerCase('ru'),st=$('statusFilter').value;
 const rows=leads.filter(l=>{
  const hay=[l.id,l.name,l.email,l.contact,l.topic,l.message,l.status].join(' ').toLocaleLowerCase('ru');
  return (!q||hay.includes(q))&&(!st||l.status===st)&&(!onlyUnread||unreadFor(l.id)>0)
 });
 const columns=['Номер','Дата','Имя','Email','Контакт','Тема','Статус','Обращение'];
 const data=rows.map(l=>[l.id,new Date(l.created*1000).toLocaleString('ru-RU'),l.name,l.email,l.contact,l.topic,l.status,l.message]);
 const csv='\uFEFF'+[columns,...data].map(row=>row.map(csvCell).join(';')).join('\r\n');
 const blob=new Blob([csv],{type:'text/csv;charset=utf-8'});
 const url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download='obrashcheniya-'+new Date().toISOString().slice(0,10)+'.csv';
 document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
 $('notice').textContent='Выгружено заявок: '+rows.length;
}
$('exportCsv').onclick=exportCsv;

function printSelectedLead(){
 const lead=leads.find(item=>item.id===selected);
 if(!lead){$('notice').textContent='Сначала выберите заявку.';return}
 const thread=messages.filter(m=>m.lead_id===selected).sort((a,b)=>a.created-b.created);
 const events=history.filter(h=>h.lead_id===selected).sort((a,b)=>a.created-b.created);
 const lines=thread.map(m=>'<article><small>'+esc(m.sender==='admin'?'Адвокат':'Клиент')+' · '+new Date(m.created*1000).toLocaleString('ru-RU')+'</small><p>'+esc(m.body||'Вложение')+'</p></article>').join('');
 const changes=events.map(h=>'<li>'+esc(h.old_status||'Создана')+' → '+esc(h.new_status)+' · '+new Date(h.created*1000).toLocaleString('ru-RU')+'</li>').join('');
 const w=window.open('','_blank','width=900,height=700');
 if(!w){$('statusNotice').textContent='Разрешите всплывающие окна для печати.';return}
 w.document.write('<!doctype html><html lang="ru"><meta charset="utf-8"><title>Заявка №'+lead.id+'</title><style>body{font:15px/1.55 Arial,sans-serif;color:#20242a;margin:36px}h1{font-size:24px}h2{font-size:18px;margin-top:28px}dl{display:grid;grid-template-columns:150px 1fr;gap:8px}dt{color:#555}dd{margin:0;white-space:pre-wrap}article{border-top:1px solid #ccc;padding:12px 0;white-space:pre-wrap}small{color:#666}p{white-space:pre-wrap}@media print{body{margin:15mm}}</style><h1>Заявка №'+lead.id+'</h1><p>Сформировано: '+new Date().toLocaleString('ru-RU')+'</p><dl><dt>Клиент</dt><dd>'+esc(lead.name)+'</dd><dt>Email</dt><dd>'+esc(lead.email)+'</dd><dt>Контакт</dt><dd>'+esc(lead.contact)+'</dd><dt>Тема</dt><dd>'+esc(lead.topic)+'</dd><dt>Статус</dt><dd>'+esc(lead.status)+'</dd><dt>Дата обращения</dt><dd>'+new Date(lead.created*1000).toLocaleString('ru-RU')+'</dd></dl><h2>Первоначальное обращение</h2><p>'+esc(lead.message)+'</p><h2>История статуса</h2><ul>'+(changes||'<li>Изменений нет</li>')+'</ul><h2>Переписка</h2>'+(lines||'<p>Сообщений нет</p>')+'<script>window.onload=()=>window.print()<\/script></html>');
 w.document.close();
}
$('printLead').onclick=printSelectedLead;
$('copyLead').onclick=async()=>{
 const lead=leads.find(item=>item.id===selected);
 if(!lead){$('statusNotice').textContent='Сначала выберите заявку.';return}
 const text=['Заявка №'+lead.id,'Клиент: '+lead.name,'Email: '+lead.email,'Контакт: '+lead.contact,'Тема: '+lead.topic,'Статус: '+lead.status,'Дата: '+new Date(lead.created*1000).toLocaleString('ru-RU'),'Обращение:',lead.message].join('\\n');
 try{
  if(navigator.clipboard&&window.isSecureContext)await navigator.clipboard.writeText(text);
  else{const area=document.createElement('textarea');area.value=text;area.style.position='fixed';area.style.opacity='0';document.body.append(area);area.select();const copied=document.execCommand('copy');area.remove();if(!copied)throw Error('Копирование недоступно')}
  $('statusNotice').textContent='Данные заявки скопированы.';
 }catch(e){$('statusNotice').textContent='Не удалось скопировать. Проверьте разрешение браузера.'}
};

$('saveQuickStatus').onclick=async()=>{
 if(!selected)return;
 const button=$('saveQuickStatus');button.disabled=true;$('statusNotice').textContent='Сохранение…';
 try{
  await api('/api/admin/status',{lead_id:selected,status:$('quickStatus').value,csrf});
  $('statusNotice').textContent='Статус сохранён.';await load();
 }catch(e){$('statusNotice').textContent=e.message}
 finally{button.disabled=false}
};

(async()=>{
 try{
  const me=await api('/api/me');
  if(me.authenticated&&me.admin){
   // Require the administrator to enter the password again on every fresh visit to /admin.
   await api('/api/logout',{csrf:me.csrf});
   csrf='';
  }
 }catch(e){
  if(e.message&&!e.message.includes('401'))$('err').textContent=e.message;
 }
})();
