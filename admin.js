let csrf='',leads=[],messages=[],history=[],selected=0,onlyUnread=false,loading=false,lastLoadedAt=null;
const $=id=>document.getElementById(id);
async function api(url,data){
 const r=await fetch(url,{method:data?'POST':'GET',headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});
 const j=await r.json();if(!r.ok)throw Error(j.error||'Ошибка запроса');return j
}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function unreadFor(id){return messages.filter(m=>m.lead_id===id&&m.sender==='client'&&!m.seen).length}
function statusClass(s){return s==='Завершена'?'done':s==='Ожидает клиента'?'wait':s==='В работе'?'work':''}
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
 $('details').innerHTML='<div class="detail-grid"><div class="detail"><span>EMAIL</span><b>'+esc(l.email)+'</b></div><div class="detail"><span>КОНТАКТ</span><b>'+esc(l.contact)+'</b></div><div class="detail"><span>ТЕМА</span><b>'+esc(l.topic)+'</b></div><div class="detail"><span>СТАТУС</span><b>'+esc(l.status)+'</b></div></div><div class="detail" style="margin-top:8px"><span>ПЕРВОНАЧАЛЬНОЕ ОБРАЩЕНИЕ</span>'+esc(l.message)+'</div>';
 $('chat').innerHTML='';
 const attachments=messages.filter(m=>m.lead_id===selected&&m.attachment_id);
 if(attachments.length){const note=document.createElement('p');note.className='sub';note.textContent='Вложения доступны в переписке. Автоматическое антивирусное сканирование пока не подключено; не открывайте неизвестные файлы.';$('chat').append(note)}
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
 try{const d=await api('/api/admin/data');leads=d.leads||[];messages=d.messages||[];history=d.history||[];render();lastLoadedAt=new Date();$('updated').textContent='Обновлено: '+lastLoadedAt.toLocaleTimeString('ru-RU');updateSettings(true)}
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
$('refresh').onclick=()=>load();
$('logout').onclick=async()=>{try{await api('/api/logout',{csrf})}finally{location.reload()}};
setInterval(()=>{if(!$('panel').classList.contains('hidden'))load(true)},12000);
function updateSettings(serverOk,error=''){const s=$('siteStatus');if(!s)return;s.textContent=serverOk?'Доступен':'Нет связи';s.style.color=serverOk?'#9cdbbd':'#ffaaa3';$('sessionStatus').textContent=serverOk?'Активна':'Проверка';$('dataStatus').textContent=lastLoadedAt?lastLoadedAt.toLocaleTimeString('ru-RU'):'Нет данных';$('browserStatus').textContent=navigator.onLine?'В сети':'Офлайн';$('browserStatus').style.color=navigator.onLine?'#9cdbbd':'#ffaaa3';}
$('settingsToggle').onclick=()=>{$('settingsPanel').classList.toggle('hidden');if(!$('settingsPanel').classList.contains('hidden'))updateSettings(true)};
$('settingsClose').onclick=()=>$('settingsPanel').classList.add('hidden');
addEventListener('online',()=>updateSettings(!!lastLoadedAt));addEventListener('offline',()=>updateSettings(false,'Нет соединения'));


function csvCell(value){return '"'+String(value??'').replace(/"/g,'""')+'"'}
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
 document.body.append(a);a.click();a.remove();URL.revokeObjectURL(url);
 $('notice').textContent='Выгружено заявок: '+rows.length;
}
$('exportCsv').onclick=exportCsv;
$('saveQuickStatus').onclick=async()=>{
 if(!selected)return;
 const button=$('saveQuickStatus');button.disabled=true;$('statusNotice').textContent='Сохранение…';
 try{
  await api('/api/admin/status',{lead_id:selected,status:$('quickStatus').value,csrf});
  $('statusNotice').textContent='Статус сохранён.';await load();
 }catch(e){$('statusNotice').textContent=e.message}
 finally{button.disabled=false}
};
