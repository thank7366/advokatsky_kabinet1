let csrf='',leads=[],messages=[],history=[],clients=[],selected=0,selectedClient=0,onlyUnread=false,loading=false,lastLoadedAt=null;
let knownClientMessageIds=new Set(),hasLoadedMessages=false,knownLeadIds=new Set(),hasLoadedLeads=false,incomingNoticeTimer=0,loadedLeadNotesFor=0;
const $=id=>document.getElementById(id);
async function api(url,data){
 const r=await fetch(url,{method:data?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});
 let j={};try{j=await r.json()}catch{throw Error('Сервер вернул некорректный ответ. Обновите страницу.')}
 if(!r.ok)throw Error(j.error||'Ошибка запроса ('+r.status+')');return j
}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function unreadFor(id){return messages.filter(m=>m.lead_id===id&&m.sender==='client'&&!m.seen).length}
function statusClass(s){return s==='Завершена'?'done':s==='Ожидает клиента'?'wait':s==='В работе'?'work':''}
function priorityLabel(p){return p==='Срочная'?'СРОЧНАЯ':p==='Высокая'?'ВЫСОКАЯ':'ОБЫЧНАЯ'}
function showIncomingNotice(message,kind='message'){
 let notice=$('incomingNotice');
 if(!notice){
  const style=document.createElement('style');
  style.textContent='#incomingNotice{position:fixed;z-index:60;right:20px;bottom:20px;max-width:min(420px,calc(100vw - 40px));padding:15px 18px;border:1px solid #b9c2cc88;border-radius:8px;background:#101418;color:#eef2f6;box-shadow:0 16px 50px #0009;text-align:left;cursor:pointer}#incomingNotice strong{display:block;color:#b8d8ea;margin-bottom:4px}#incomingNotice span{display:block;color:#cbd2d9;font-size:13px;overflow-wrap:anywhere}#incomingNotice[hidden]{display:none!important}';
  document.head.append(style);
  notice=document.createElement('button');notice.type='button';notice.id='incomingNotice';notice.setAttribute('aria-live','polite');
  const title=document.createElement('strong');title.textContent=kind==='lead'?'Новая заявка поступила':'Новое сообщение клиента';
  const detail=document.createElement('span');notice.append(title,detail);
  notice.addEventListener('click',()=>{const id=Number(notice.dataset.lead);notice.hidden=true;if(id)openLead(id)});
  document.body.append(notice);
 }
 const lead=leads.find(item=>item.id===message.lead_id);
 notice.dataset.lead=message.lead_id;
 notice.querySelector('strong').textContent=kind==='lead'?'Новая заявка поступила':'Новое сообщение клиента';
 notice.querySelector('span').textContent='Заявка №'+message.lead_id+(lead?' · '+lead.name:'')+': '+String(message.body||message.topic||'Открыть карточку заявки').slice(0,110);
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
 const weekAgo=Date.now()/1000-7*86400;
 $('statWeek').textContent=leads.filter(l=>l.created>=weekAgo).length;
 $('statUrgent').textContent=leads.filter(l=>l.priority==='Высокая'||l.priority==='Срочная').length;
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
  e.innerHTML='<div class="item-head"><b>№'+l.id+' · '+esc(l.name)+'</b>'+(count?'<span class="unread-badge">'+count+' новых</span>':'')+'</div><div class="item-topic">'+esc(l.topic)+'</div><div class="toolbar"><span class="status '+statusClass(l.status)+'">'+esc(l.status)+'</span><span class="status">'+priorityLabel(l.priority||'Обычная')+'</span><small>'+new Date(l.created*1000).toLocaleString('ru-RU')+'</small></div>';
  e.onclick=()=>openLead(l.id);$('leads').append(e)
 });
 const l=leads.find(x=>x.id===selected);
 if(!l){loadedLeadNotesFor=0;$('leadNotesPanel').classList.add('hidden');$('title').textContent='Выберите заявку';$('details').textContent='Откройте обращение слева, чтобы увидеть данные клиента и переписку.';$('chat').innerHTML='';$('reply').classList.add('hidden');$('quickActions').classList.add('hidden');return}
 $('title').textContent='Заявка №'+l.id+' · '+l.name;
 $('quickActions').classList.remove('hidden');$('quickStatus').value=l.status;$('quickPriority').value=l.priority||'Обычная';$('statusNotice').textContent='';
 $('details').innerHTML='<div class="toolbar" style="margin-bottom:10px"><a class="btn secondary" href="/account?admin_preview=1&user_id='+encodeURIComponent(l.user_id)+'" target="_blank" rel="noopener">Открыть личный кабинет клиента</a>'+(l.topic==='Восстановление ключа доступа'?' <button id="issueLeadAccessKey" type="button" class="btn">Отправить новый ключ доступа клиенту</button>':'')+'</div><div class="detail-grid"><div class="detail"><span>EMAIL</span><b>'+esc(l.email)+'</b></div><div class="detail"><span>КОНТАКТ</span><b>'+esc(l.contact)+'</b></div><div class="detail"><span>ТЕМА</span><b>'+esc(l.topic)+'</b></div><div class="detail"><span>СТАТУС</span><b>'+esc(l.status)+'</b></div><div class="detail"><span>ПРИОРИТЕТ</span><b>'+priorityLabel(l.priority||'Обычная')+'</b></div></div><div class="detail" style="margin-top:8px"><span>ПЕРВОНАЧАЛЬНОЕ ОБРАЩЕНИЕ</span>'+esc(l.message)+'</div>';
 if(l.topic==='Восстановление ключа доступа'){
  $('issueLeadAccessKey').onclick=async()=>{
   if(!confirm('Выпустить новый ключ? Старый ключ перестанет работать, а активные сеансы клиента будут завершены. Новый ключ появится у клиента в окне восстановления доступа.'))return;
   const button=$('issueLeadAccessKey');button.disabled=true;button.textContent='Выпускаем ключ…';
   try{const result=await api('/api/admin/lead-access-key',{lead_id:l.id,csrf});$('statusNotice').textContent=result.message||'Новый ключ отправлен клиенту.';button.textContent='Ключ отправлен клиенту';await load(true)}
   catch(error){$('statusNotice').textContent=error.message;button.disabled=false;button.textContent='Отправить новый ключ доступа клиенту'}
  };
 }
 $('chat').innerHTML='';
 $('leadNotesPanel').classList.remove('hidden');loadLeadNotes(l.id);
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
let recoveryRequests=[],selectedRecovery=null;
async function loadRecoveryRequests(){
 const target=$('recoveryRequests');if(!target)return;
 try{
  const d=await api('/api/admin/access-recovery');recoveryRequests=d.requests||[];
  const pending=recoveryRequests.filter(r=>r.status==='Ожидает проверки'||r.status==='Проверяется').length;$('tabClients').textContent=pending?'Клиенты и аккаунты · '+pending+' запрос(ов)':'Клиенты и аккаунты';
  target.innerHTML='';
  if(!recoveryRequests.length){target.innerHTML='<div class="empty">Новых запросов нет.</div>';return}
  recoveryRequests.forEach(r=>{
   const b=document.createElement('button');b.type='button';b.className='item';b.style.cssText='display:block;width:100%;text-align:left;color:inherit;background:transparent;font:inherit;margin-bottom:8px';
   b.innerHTML='<div class="item-head"><b>'+esc(r.name)+'</b><span class="status">'+esc(r.status)+'</span></div><div class="item-topic">'+esc(r.email)+'</div><small>Запрос №'+r.id+' · '+new Date(r.created*1000).toLocaleString('ru-RU')+'</small>';
   b.onclick=()=>selectRecoveryRequest(r.id);target.append(b);
  });
  if(selectedRecovery){const current=recoveryRequests.find(r=>r.id===selectedRecovery.id);if(current)selectRecoveryRequest(current.id)}
 }catch(e){target.innerHTML='<div class="empty">'+esc(e.message)+'</div>'}
}
function selectRecoveryRequest(id){
 const r=recoveryRequests.find(x=>x.id===id);if(!r)return;selectedRecovery=r;
 $('recoveryDetails').classList.remove('hidden');
 $('recoveryClientTitle').textContent='Запрос №'+r.id+' · '+r.name;
 $('recoveryClientInfo').innerHTML='<div class="detail"><span>EMAIL</span><b>'+esc(r.email)+'</b></div><div class="detail"><span>КОНТАКТ</span><b>'+esc(r.contact)+'</b></div><div class="detail"><span>АККАУНТ</span><b>'+(r.archived?'В архиве':(r.banned?'Заблокирован':'Активен'))+'</b></div><div class="detail"><span>СТАТУС ЗАПРОСА</span><b>'+esc(r.status)+'</b></div>';
 $('recoveryClientMessage').textContent=r.message?'Комментарий клиента: '+r.message:'Клиент не добавил комментарий.';
 $('recoveryOpenProfile').href='/account?admin_preview=1&user_id='+encodeURIComponent(r.user_id);
 $('recoveryAdminNotice').textContent='';
 $('recoveryReplyForm').elements.message.value='';
 $('recoveryReplyForm').querySelector('button').disabled=!!r.archived||!!r.banned||r.status==='Ответ отправлен';
}
$('refreshRecovery')?.addEventListener('click',loadRecoveryRequests);
$('recoveryReplyForm')?.addEventListener('submit',async e=>{
 e.preventDefault();if(!selectedRecovery)return;
 const r=selectedRecovery;
 if(r.archived||r.banned){$('recoveryAdminNotice').textContent='Нельзя выдать ключ архивному или заблокированному аккаунту.';return}
 if(!confirm('Выпустить новый ключ для '+r.name+'? Старый ключ перестанет работать, активные сессии завершатся.'))return;
 const b=e.target.querySelector('button');b.disabled=true;$('recoveryAdminNotice').textContent='Выпуск ключа и отправка…';
 try{
  const data=Object.fromEntries(new FormData(e.target));
  await api('/api/admin/access-recovery-reply',{request_id:r.id,message:data.message,csrf});
  $('recoveryAdminNotice').textContent='Новый ключ отправлен в мини-чат заявки. Клиент сможет увидеть его по коду заявки.';
  await loadRecoveryRequests();
 }catch(x){$('recoveryAdminNotice').textContent=x.message;b.disabled=false}
});
async function load(silent=false){
 if(loading)return;loading=true;$('refresh').disabled=true;
 try{const d=await api('/api/admin/data');leads=d.leads||[];messages=d.messages||[];history=d.history||[];try{const cd=await api('/api/admin/clients');clients=cd.clients||[];window.adminClients=clients;renderClients()}catch(clientError){$('clientList').innerHTML='<div class="empty">Не удалось загрузить список клиентов: '+esc(clientError.message)+'</div>'}if(hasLoadedLeads){const freshLeads=leads.filter(l=>!knownLeadIds.has(l.id));if(freshLeads.length){const latest=freshLeads.sort((a,b)=>b.created-a.created)[0];showIncomingNotice({lead_id:latest.id,topic:latest.topic,body:latest.message},'lead')}}knownLeadIds=new Set(leads.map(l=>l.id));hasLoadedLeads=true;const incoming=messages.filter(m=>m.sender==='client');if(hasLoadedMessages){const fresh=incoming.filter(m=>!knownClientMessageIds.has(m.id));if(fresh.length)showIncomingNotice(fresh[fresh.length-1])}knownClientMessageIds=new Set(incoming.map(m=>m.id));hasLoadedMessages=true;render();lastLoadedAt=new Date();$('updated').textContent='Обновлено: '+lastLoadedAt.toLocaleTimeString('ru-RU');updateSettings(true)}
 catch(e){updateSettings(false,e.message);if(!silent)$('notice').textContent=e.message}
 finally{loading=false;$('refresh').disabled=false}
}
async function openLead(id){
 selected=id;loadedLeadNotesFor=0;
 try{await api('/api/admin/seen',{lead_id:id,csrf});await load()}
 catch(e){render();$('notice').textContent=e.message}
}
$('login').onsubmit=async e=>{e.preventDefault();try{const d=await api('/api/admin/login',Object.fromEntries(new FormData(e.target)));csrf=d.csrf;window.adminCsrf=csrf;window.dispatchEvent(new Event('admin-authenticated'));$('auth').classList.add('hidden');$('panel').classList.remove('hidden');await load()}catch(x){$('err').textContent=x.message}};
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
$('secretCenterOpenHeader').onclick=()=>{if(!$('panel').classList.contains('hidden'))window.dispatchEvent(new Event('secret-center-open'))};
$('logout').onclick=async()=>{try{await api('/api/logout',{csrf})}finally{location.reload()}};
setInterval(()=>{if(document.visibilityState==='visible'&&!$('panel').classList.contains('hidden'))load(true)},15000);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&!$('panel').classList.contains('hidden'))load(true)});
function updateSettings(serverOk,error=''){const s=$('siteStatus');if(!s)return;s.textContent=serverOk?'Доступен':'Нет связи';s.style.color=serverOk?'#9cdbbd':'#ffaaa3';$('sessionStatus').textContent=serverOk?'Активна':'Проверка';$('dataStatus').textContent=lastLoadedAt?lastLoadedAt.toLocaleTimeString('ru-RU'):'Нет данных';$('browserStatus').textContent=navigator.onLine?'В сети':'Офлайн';$('browserStatus').style.color=navigator.onLine?'#9cdbbd':'#ffaaa3';if(serverOk&&$('settingsPanel')&&!$('settingsPanel').classList.contains('hidden'))api('/api/admin/audit').then(d=>{$('backupInfo').textContent=d.backup.available?'Есть · '+d.backup.count+' коп.':'Ожидает первой копии';const e=(d.events||[])[0];$('auditInfo').textContent=e?((e.success?'Успешный':'Неудачный')+' · '+new Date(e.created*1000).toLocaleString('ru-RU')):'Событий пока нет'}).catch(()=>{$('backupInfo').textContent='Нет данных';$('auditInfo').textContent='Нет данных'})}
async function loadSiteState(){
 try{
  const state=await api('/api/admin/site-state');
  const label=state.mode==='open'?'Сайт открыт':(state.mode==='maintenance'?'Технические работы':'Сайт закрыт');
  $('siteControlStatus').textContent=label;
  $('siteControlStatus').style.color=state.mode==='open'?'#9cdbbd':'#ffaaa3';
  $('siteControlReason').value=state.reason||'';
  $('siteControlNotice').textContent=state.updated?'Последнее изменение: '+new Date(state.updated*1000).toLocaleString('ru-RU'):'Состояние ещё не менялось.';
 }catch(e){$('siteControlStatus').textContent='Не удалось загрузить';$('siteControlNotice').textContent=e.message}
}
async function changeSiteState(mode,defaultReason=''){
 const reason=mode==='open'?'':($('siteControlReason').value.trim()||defaultReason);
 if(mode!=='open'&&!reason){$('siteControlNotice').textContent='Укажите причину закрытия сайта.';$('siteControlReason').focus();return}
 const promptText=mode==='open'?'Открыть сайт для всех клиентов?':(mode==='maintenance'?'Закрыть сайт для клиентов на время технических работ?':'Закрыть сайт для всех клиентов по указанной причине?');
 if(!confirm(promptText))return;
 const buttons=[$('siteTechnicalClose'),$('siteOtherClose'),$('siteOpen')];buttons.forEach(button=>button.disabled=true);
 $('siteControlNotice').textContent='Сохраняем состояние сайта…';
 try{
  const state=await api('/api/admin/site-state',{mode,reason,csrf});
  $('siteControlStatus').textContent=state.mode==='open'?'Сайт открыт':(state.mode==='maintenance'?'Технические работы':'Сайт закрыт');
  $('siteControlStatus').style.color=state.mode==='open'?'#9cdbbd':'#ffaaa3';
  $('siteControlReason').value=state.reason||'';
  $('siteControlNotice').textContent=state.mode==='open'?'Сайт снова доступен клиентам.':'Сайт закрыт для клиентов. Их данные сохранены.';
 }catch(e){$('siteControlNotice').textContent=e.message}
 finally{buttons.forEach(button=>button.disabled=false)}
}
$('siteTechnicalClose').onclick=()=>changeSiteState('maintenance','Проводятся технические работы. Пожалуйста, зайдите позже.');
$('siteOtherClose').onclick=()=>changeSiteState('closed','Доступ временно ограничен администрацией.');
$('siteOpen').onclick=()=>changeSiteState('open');
$('settingsToggle').onclick=()=>{$('settingsPanel').classList.toggle('hidden');if(!$('settingsPanel').classList.contains('hidden')){updateSettings(true);loadSiteState()}};
$('settingsClose').onclick=()=>$('settingsPanel').classList.add('hidden');
addEventListener('online',()=>updateSettings(!!lastLoadedAt));addEventListener('offline',()=>updateSettings(false,'Нет соединения'));



async function loadLeadNotes(leadId,force=false){
 const target=$('leadNotes');if(!target)return;
 if(loadedLeadNotesFor===leadId&&!force)return;
 loadedLeadNotesFor=leadId;target.innerHTML='<div class="empty">Загрузка заметок…</div>';
 try{const d=await api('/api/admin/lead-notes?lead_id='+encodeURIComponent(leadId));if(leadId!==selected)return;const rows=d.notes||[];target.innerHTML=rows.length?rows.map(n=>'<article class="msg"><small>'+esc(n.admin_label)+' · '+new Date(n.created*1000).toLocaleString('ru-RU')+'</small><div>'+esc(n.body)+'</div></article>').join(''):'<div class="empty">Заметок по этой заявке пока нет.</div>'}
 catch(e){target.innerHTML='<div class="empty">'+esc(e.message)+'</div>'}
}
$('leadNoteForm').onsubmit=async e=>{
 e.preventDefault();if(!selected)return;const body=e.target.elements.body.value.trim();if(body.length<2)return;
 const button=e.target.querySelector('button[type="submit"]');button.disabled=true;$('leadNoteNotice').textContent='Сохраняем заметку…';
 try{await api('/api/admin/lead-note',{lead_id:selected,body,csrf});e.target.reset();$('leadNoteNotice').textContent='Заметка сохранена.';loadedLeadNotesFor=0;await loadLeadNotes(selected,true)}
 catch(error){$('leadNoteNotice').textContent=error.message}
 finally{button.disabled=false}
};
$('revokeAdminSessions').onclick=async()=>{
 if(!confirm('Завершить все другие активные сессии администратора? Текущая сессия останется активной.'))return;
 const button=$('revokeAdminSessions');button.disabled=true;$('sessionActionNotice').textContent='Завершаем другие сессии…';
 try{const d=await api('/api/admin/revoke-sessions',{csrf});$('sessionActionNotice').textContent='Завершено сессий: '+d.revoked+'. Текущая сессия сохранена.'}
 catch(error){$('sessionActionNotice').textContent=error.message}
 finally{button.disabled=false}
};
function clientDate(value){return value?new Date(value*1000).toLocaleDateString('ru-RU'):'—'}
function renderClients(){
 const q=$('clientSearch').value.trim().toLocaleLowerCase('ru'),sort=$('clientSort').value,state=$('clientStateFilter').value;
 let rows=clients.filter(c=>(state==='all'||(state==='archived'?!!c.archived:!c.archived))&&[c.id,c.name,c.email,c.contact].join(' ').toLocaleLowerCase('ru').includes(q));
 if(sort==='active')rows.sort((a,b)=>(b.last_lead||0)-(a.last_lead||0));
 else if(sort==='unread')rows.sort((a,b)=>b.unread_count-a.unread_count||b.created-a.created);
 else if(sort==='many')rows.sort((a,b)=>b.lead_count-a.lead_count||b.created-a.created);
 else rows.sort((a,b)=>b.created-a.created);
 $('clientTotal').textContent=clients.length;
 $('clientWithLeads').textContent=clients.filter(c=>c.lead_count>0).length;
 $('clientArchived').textContent=clients.filter(c=>c.archived).length;
 $('clientUnread').textContent=clients.reduce((n,c)=>n+c.unread_count,0);
 const week=Date.now()/1000-7*86400;
 $('clientNew').textContent=clients.filter(c=>c.created>=week).length;
 $('clientList').innerHTML='';
 if(!rows.length){$('clientList').innerHTML='<div class="empty">Клиенты не найдены.</div>';return}
 rows.forEach(c=>{
  const e=document.createElement('button');e.type='button';e.className='item'+(selectedClient===c.id?' active':'');e.style.cssText='display:block;width:100%;text-align:left;color:inherit;background:transparent;font:inherit';
  e.innerHTML='<div class="item-head"><b>'+esc(c.name)+'</b>'+(c.archived?'<span class="status">АРХИВ</span>':(c.banned?'<span class="status">ЗАБЛОКИРОВАН</span>':(c.unread_count?'<span class="unread-badge">'+c.unread_count+' новых</span>':'')))+'</div><div class="item-topic">'+esc(c.email)+'</div><div class="toolbar"><small>№'+c.id+' · '+c.lead_count+' заявок · регистрация '+clientDate(c.created)+'</small></div>';
  e.onclick=()=>selectClient(c.id);$('clientList').append(e);
 });
 const c=clients.find(x=>x.id===selectedClient);
 if(!c){$('clientEmpty').classList.remove('hidden');$('clientDetails').classList.add('hidden');return}
 $('clientEmpty').classList.add('hidden');$('clientDetails').classList.remove('hidden');
 $('clientTitle').textContent='Клиент: '+c.name+' · №'+c.id;
 $('clientMeta').innerHTML='<div class="detail"><span>EMAIL</span><b>'+esc(c.email)+'</b></div><div class="detail"><span>КОНТАКТ</span><b>'+esc(c.contact)+'</b></div><div class="detail"><span>РЕГИСТРАЦИЯ</span><b>'+clientDate(c.created)+'</b></div><div class="detail"><span>ПОСЛЕДНЯЯ ЗАЯВКА</span><b>'+clientDate(c.last_lead)+'</b></div><div class="detail"><span>ЗАЯВОК</span><b>'+c.lead_count+'</b></div><div class="detail"><span>НЕПРОЧИТАННЫХ СООБЩЕНИЙ</span><b>'+c.unread_count+'</b></div><div class="detail"><span>АКТИВНЫХ СЕССИЙ</span><b>'+c.active_sessions+'</b></div><div class="detail"><span>СОСТОЯНИЕ АККАУНТА</span><b>'+(c.archived?'В архиве':(c.banned?'Заблокирован':'Активен'))+'</b></div>';
 $('clientTitle').textContent='Клиент: '+c.name+' · №'+c.id+(c.banned?' · ЗАБЛОКИРОВАН':'');
 $('toggleClientBan').textContent=c.banned?'Разблокировать клиента':'Заблокировать клиента';
 $('toggleClientBan').classList.toggle('danger',!c.banned);
 $('toggleClientBan').disabled=!!c.archived;
 $('toggleClientArchive').textContent=c.archived?'Вернуть из архива':'Переместить в архив';
 $('toggleClientArchive').classList.toggle('danger',!c.archived);
 if(c.banned){const note=document.createElement('div');note.className='detail';note.innerHTML='<span>СТАТУС ДОСТУПА</span><b>Заблокирован · '+esc(c.ban_reason||'Причина не указана')+'</b>';$('clientMeta').append(note)}
 if(c.archived){const note=document.createElement('div');note.className='detail';note.innerHTML='<span>АРХИВ</span><b>'+esc(c.archived_reason||'Причина не указана')+'</b>';$('clientMeta').append(note)}
 loadClientHistory(c.id);

 const f=$('clientEdit');f.elements.name.value=c.name;f.elements.email.value=c.email;f.elements.contact.value=c.contact;
 $('clientPreview').href='/account?admin_preview=1&user_id='+encodeURIComponent(c.id);
 loadClientNotes(c.id);
 $('clientLeads').innerHTML='';
 const own=leads.filter(l=>l.user_id===c.id);
 if(!own.length)$('clientLeads').innerHTML='<div class="empty">У клиента пока нет заявок.</div>';
 own.forEach(l=>{
  const e=document.createElement('button');e.type='button';e.className='item';e.style.cssText='display:block;width:100%;text-align:left;color:inherit;background:transparent;font:inherit';
  e.innerHTML='<b>Заявка №'+l.id+' · '+esc(l.topic)+'</b><div class="toolbar"><span class="status '+statusClass(l.status)+'">'+esc(l.status)+'</span><small>'+clientDate(l.created)+'</small></div>';
  e.onclick=()=>{$('tabLeads').click();openLead(l.id)};$('clientLeads').append(e);
 });
}
function selectClient(id){selectedClient=id;$('clientNotice').textContent='';$('newClientKey').classList.add('hidden');renderClients()}
$('tabLeads').onclick=()=>{$('leadsPanel').classList.remove('hidden');$('clientsPanel').classList.add('hidden');$('tabLeads').classList.remove('secondary');$('tabClients').classList.add('secondary')};
$('tabClients').onclick=()=>{$('leadsPanel').classList.add('hidden');$('clientsPanel').classList.remove('hidden');$('tabClients').classList.remove('secondary');$('tabLeads').classList.add('secondary');renderClients()};
$('clientSearch').oninput=renderClients;$('clientSort').onchange=renderClients;$('clientStateFilter').onchange=renderClients;
$('clientCreate').onsubmit=async e=>{
 e.preventDefault();const button=e.target.querySelector('button[type="submit"]');button.disabled=true;$('createClientNotice').textContent='Создание аккаунта…';
 try{
  const data=Object.fromEntries(new FormData(e.target));
  const result=await api('/api/admin/client-create',{...data,csrf});
  const refreshed=await api('/api/admin/clients');clients=refreshed.clients||[];selectedClient=result.user_id;renderClients();
  $('newClientKeyValue').textContent=result.access_code;$('newClientKey').classList.remove('hidden');
  $('createClientNotice').textContent='Аккаунт создан. Ключ показан в карточке клиента — сохраните и передайте его по проверенному каналу.';
  e.target.reset();
 }catch(x){$('createClientNotice').textContent=x.message}
 finally{button.disabled=false}
};

$('refreshClients').onclick=async()=>{try{const d=await api('/api/admin/clients');clients=d.clients||[];renderClients();$('clientNotice').textContent='Список обновлён.'}catch(e){$('clientNotice').textContent=e.message}};
$('cancelClientEdit').onclick=()=>{const c=clients.find(x=>x.id===selectedClient);if(!c)return;$('clientEdit').elements.name.value=c.name;$('clientEdit').elements.email.value=c.email;$('clientEdit').elements.contact.value=c.contact;$('clientNotice').textContent='Изменения отменены.'};
$('clientEdit').onsubmit=async e=>{
 e.preventDefault();const c=clients.find(x=>x.id===selectedClient);if(!c)return;
 const button=e.target.querySelector('button[type="submit"]');button.disabled=true;$('clientNotice').textContent='Сохранение…';
 try{const d=Object.fromEntries(new FormData(e.target));await api('/api/admin/client-update',{...d,user_id:selectedClient,csrf});const result=await api('/api/admin/clients');clients=result.clients||[];renderClients();$('clientNotice').textContent='Данные клиента сохранены.'}
 catch(x){$('clientNotice').textContent=x.message}
 finally{button.disabled=false}
};
function askClientStatusAction(banning,client){
 return new Promise(resolve=>{
  document.getElementById('clientStatusMotion')?.remove();
  if(!document.getElementById('clientStatusMotionStyles')){
   const style=document.createElement('style');style.id='clientStatusMotionStyles';
   style.textContent=\`
   #clientStatusMotion{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:18px;background:rgba(3,7,12,.8);backdrop-filter:blur(9px);opacity:0;transition:opacity .22s ease}
   #clientStatusMotion.show{opacity:1}
   #clientStatusMotion .csm-card{width:min(480px,100%);background:#111820;color:#eef3f8;border:1px solid #ffffff24;border-radius:20px;padding:22px;box-shadow:0 24px 90px #000b;transform:translateY(16px) scale(.97);transition:transform .28s cubic-bezier(.2,.8,.2,1)}
   #clientStatusMotion.show .csm-card{transform:none}
   #clientStatusMotion .csm-stage{height:190px;position:relative;overflow:hidden;border-radius:15px;margin:14px 0 18px;background:radial-gradient(ellipse at 50% 100%,#263c4b 0,transparent 65%),linear-gradient(145deg,#17232d,#0b1118);display:flex;align-items:end;justify-content:center}
   #clientStatusMotion .csm-floor{position:absolute;bottom:20px;left:8%;right:8%;height:2px;background:#8ba3b655}
   #clientStatusMotion .csm-guard{position:absolute;z-index:2;left:9%;bottom:27px;font-size:58px;filter:drop-shadow(0 8px 7px #0008);animation:csmGuard .7s ease both}
   #clientStatusMotion .csm-person{position:absolute;z-index:2;left:42%;bottom:27px;font-size:58px;filter:drop-shadow(0 8px 7px #0008);transition:transform .9s cubic-bezier(.2,.8,.2,1),opacity .5s}
   #clientStatusMotion .csm-bars{position:absolute;z-index:3;left:35%;right:15%;bottom:20px;height:135px;display:flex;justify-content:space-around;align-items:stretch;pointer-events:none}
   #clientStatusMotion .csm-bars i{display:block;width:7px;border-radius:6px;background:linear-gradient(90deg,#7f98a9,#d4e0e8 45%,#62798a);box-shadow:0 0 12px #9dc5df22;transform-origin:bottom;transition:transform .8s cubic-bezier(.2,.8,.2,1),opacity .8s}
   #clientStatusMotion .csm-bars:before,#clientStatusMotion .csm-bars:after{content:'';position:absolute;left:0;right:0;height:7px;border-radius:5px;background:#9fb3c1;box-shadow:0 2px 6px #0008}
   #clientStatusMotion .csm-bars:before{top:0}#clientStatusMotion .csm-bars:after{bottom:0}
   #clientStatusMotion.locking .csm-person{transform:translateX(42px)}
   #clientStatusMotion.unlocking .csm-person{transform:translateX(150px)}
   #clientStatusMotion.unlocking .csm-bars i{transform:scaleY(.04) translateY(-110px);opacity:.2}
   #clientStatusMotion .csm-caption{text-align:center;color:#b8c7d2;font-size:13px;margin-top:8px}
   #clientStatusMotion .csm-title{font-size:20px;font-weight:750;margin:0}
   #clientStatusMotion .csm-input{width:100%;box-sizing:border-box;background:#0b1118;color:#fff;border:1px solid #ffffff30;border-radius:10px;padding:12px;margin:10px 0 4px;font:inherit}
   #clientStatusMotion .csm-actions{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;margin-top:16px}
   #clientStatusMotion .csm-actions button{border:1px solid #ffffff26;border-radius:10px;padding:11px 15px;font:inherit;font-weight:650;cursor:pointer}
   #clientStatusMotion .csm-cancel{background:#26323c;color:#e8eef3}
   #clientStatusMotion .csm-confirm{background:var(--csm-action,#9b3d45);color:white}
   #clientStatusMotion .csm-confirm:disabled{opacity:.45;cursor:not-allowed}
   @keyframes csmGuard{from{transform:translateX(-12px);opacity:.3}to{transform:none;opacity:1}}
   @media(prefers-reduced-motion:reduce){#clientStatusMotion,#clientStatusMotion .csm-card,#clientStatusMotion .csm-person,#clientStatusMotion .csm-bars i{transition:none!important;animation:none!important}}
   \`;
   document.head.append(style);
  }
  const overlay=document.createElement('div');overlay.id='clientStatusMotion';overlay.className=banning?'locking':'unlocking';
  overlay.style.setProperty('--csm-action',banning?'#9b3d45':'#287c62');
  overlay.innerHTML='<div class="csm-card" role="dialog" aria-modal="true" aria-labelledby="csmTitle"><h2 class="csm-title" id="csmTitle"></h2><div class="csm-stage"><div class="csm-floor"></div><div class="csm-guard" aria-hidden="true">👮</div><div class="csm-person" aria-hidden="true">🧍</div><div class="csm-bars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div></div><div class="csm-caption"></div><label class="csm-reason-label"></label><input class="csm-input" type="text" maxlength="250"><div class="csm-actions"><button type="button" class="csm-cancel">Отмена</button><button type="button" class="csm-confirm"></button></div></div>';
  const title=overlay.querySelector('.csm-title'),caption=overlay.querySelector('.csm-caption'),label=overlay.querySelector('.csm-reason-label'),input=overlay.querySelector('.csm-input'),confirmButton=overlay.querySelector('.csm-confirm');
  title.textContent=banning?'Заблокировать клиента?':'Разблокировать клиента?';
  caption.textContent=banning?'Охранник закрывает решётку. Доступ клиента будет приостановлен.':'Охранник открывает решётку, и клиент выходит. Доступ снова будет разрешён.';
  label.textContent=banning?'Причина блокировки':'';
  input.placeholder='Укажите причину блокировки';input.value=banning?'Нарушение правил использования кабинета':'';input.hidden=!banning;label.hidden=!banning;
  confirmButton.textContent=banning?'Закрыть доступ':'Открыть доступ';confirmButton.disabled=banning&&!input.value.trim();
  const close=value=>{overlay.classList.remove('show');setTimeout(()=>overlay.remove(),180);resolve(value)};
  overlay.querySelector('.csm-cancel').onclick=()=>close(null);
  confirmButton.onclick=()=>close(banning?input.value.trim():'');
  input.addEventListener('input',()=>confirmButton.disabled=!input.value.trim());
  overlay.addEventListener('click',e=>{if(e.target===overlay)close(null)});
  const onKey=e=>{if(e.key==='Escape'&&document.getElementById('clientStatusMotion')===overlay){document.removeEventListener('keydown',onKey);close(null)}};
  document.addEventListener('keydown',onKey);
  document.body.append(overlay);requestAnimationFrame(()=>overlay.classList.add('show'));
 });
}
$('toggleClientBan').onclick=async()=>{
 const c=clients.find(x=>x.id===selectedClient);if(!c)return;
 const banning=!c.banned;
 const reason=await askClientStatusAction(banning,c);
 if(reason===null)return;
 const button=$('toggleClientBan');button.disabled=true;$('clientNotice').textContent=banning?'Блокировка клиента…':'Разблокировка клиента…';
 try{
  await api('/api/admin/client-status',{user_id:selectedClient,banned:banning,reason,csrf});
  const refreshed=await api('/api/admin/clients');clients=refreshed.clients||[];renderClients();
  $('clientNotice').textContent=banning?'Клиент заблокирован. Его активные сессии завершены.':'Клиент разблокирован. Он снова может войти.';
 }catch(e){$('clientNotice').textContent=e.message}
 finally{button.disabled=false}
};
$('toggleClientArchive').onclick=async()=>{
 const c=clients.find(x=>x.id===selectedClient);if(!c)return;
 const archiving=!c.archived;
 let reason='';
 if(archiving){reason=prompt('Укажите причину переноса аккаунта в архив:', 'Обращение завершено')||'';if(!reason.trim()){$('clientNotice').textContent='Архивация отменена: укажите причину.';return}}
 if(!confirm(archiving?'Переместить аккаунт в архив? История, заявки и заметки сохранятся, вход клиента будет приостановлен.':'Вернуть аккаунт из архива и разрешить вход клиенту?'))return;
 const button=$('toggleClientArchive');button.disabled=true;$('clientNotice').textContent=archiving?'Перенос в архив…':'Восстановление аккаунта…';
 try{
  await api('/api/admin/client-archive',{user_id:selectedClient,archived:archiving,reason,csrf});
  const refreshed=await api('/api/admin/clients');clients=refreshed.clients||[];
  $('clientStateFilter').value=archiving?'archived':'active';
  renderClients();
  $('clientNotice').textContent=archiving?'Аккаунт помещён в архив. Все данные сохранены.':'Аккаунт восстановлен из архива.';
 }catch(e){$('clientNotice').textContent=e.message}
 finally{button.disabled=false}
};
async function loadClientHistory(userId){
 const target=$('clientHistory');if(!target)return;
 target.innerHTML='<div class="empty">Загрузка истории…</div>';
 try{
  const d=await api('/api/admin/client-history?user_id='+encodeURIComponent(userId));
  if(userId!==selectedClient)return;
  const rows=d.events||[];
  target.innerHTML=rows.length?rows.map(item=>'<article class="msg"><small>'+esc(item.admin_label)+' · '+new Date(item.created*1000).toLocaleString('ru-RU')+'</small><div><b>'+esc(item.action)+'</b>'+(item.reason?'<p>'+esc(item.reason)+'</p>':'')+'</div></article>').join(''):'<div class="empty">История блокировок и архивации пока пуста.</div>';
 }catch(e){target.innerHTML='<div class="empty">'+esc(e.message)+'</div>'}
}
$('resetClientKey').onclick=async()=>{
 const c=clients.find(x=>x.id===selectedClient);if(!c)return;
 if(!confirm('Выпустить новый ключ для '+c.name+'? Старый ключ перестанет работать, а все его сессии завершатся.'))return;
 const b=$('resetClientKey');b.disabled=true;$('clientNotice').textContent='Выпуск ключа…';
 try{const d=await api('/api/admin/client-access-key',{user_id:selectedClient,csrf});$('newClientKeyValue').textContent=d.access_code;$('newClientKey').classList.remove('hidden');$('clientNotice').textContent='Новый ключ создан. Сохраните его и передайте клиенту.';const refreshed=await api('/api/admin/clients');clients=refreshed.clients||[];renderClients();$('newClientKey').classList.remove('hidden');$('newClientKeyValue').textContent=d.access_code}
 catch(e){$('clientNotice').textContent=e.message}
 finally{b.disabled=false}
};
$('copyClient').onclick=async()=>{
 const c=clients.find(x=>x.id===selectedClient);if(!c)return;
 const value=['Клиент: '+c.name,'Email: '+c.email,'Контакт: '+c.contact,'ID: '+c.id].join('\n');
 try{await navigator.clipboard.writeText(value);$('clientNotice').textContent='Контакты скопированы.'}catch(e){$('clientNotice').textContent='Копирование недоступно в этом браузере.'}
};
async function loadClientNotes(userId){
 const target=$('clientNotes');if(!target)return;
 target.innerHTML='<div class="empty">Загрузка заметок…</div>';
 try{
  const d=await api('/api/admin/client-notes?user_id='+encodeURIComponent(userId));
  if(userId!==selectedClient)return;
  const rows=d.notes||[];
  target.innerHTML=rows.length?rows.map(n=>'<article class="msg"><small>'+esc(n.admin_label)+' · '+new Date(n.created*1000).toLocaleString('ru-RU')+'</small><div>'+esc(n.body)+'</div></article>').join(''):'<div class="empty">Внутренних заметок пока нет.</div>';
 }catch(e){target.innerHTML='<div class="empty">'+esc(e.message)+'</div>'}
}
$('clientNoteForm').onsubmit=async e=>{
 e.preventDefault();if(!selectedClient)return;
 const body=e.target.elements.body.value.trim();if(body.length<2)return;
 const b=e.target.querySelector('button[type="submit"]');b.disabled=true;$('clientNoteNotice').textContent='Сохранение…';
 try{
  await api('/api/admin/client-note',{user_id:selectedClient,body,csrf});
  e.target.reset();$('clientNoteNotice').textContent='Заметка сохранена.';await loadClientNotes(selectedClient);
 }catch(x){$('clientNoteNotice').textContent=x.message}
 finally{b.disabled=false}
};
$('copyClientKey').onclick=async()=>{try{await navigator.clipboard.writeText($('newClientKeyValue').textContent);$('clientNotice').textContent='Ключ скопирован.'}catch(e){$('clientNotice').textContent='Выделите ключ и скопируйте вручную.'}};

function csvCell(value){const raw=String(value??'');const first=raw.trimStart()[0]||'';const safe='=+-@'.includes(first)?"'"+raw:raw;return '"'+safe.replace(/"/g,'""')+'"'}
function exportCsv(){
 const q=$('search').value.trim().toLocaleLowerCase('ru'),st=$('statusFilter').value;
 const rows=leads.filter(l=>{
  const hay=[l.id,l.name,l.email,l.contact,l.topic,l.message,l.status].join(' ').toLocaleLowerCase('ru');
  return (!q||hay.includes(q))&&(!st||l.status===st)&&(!onlyUnread||unreadFor(l.id)>0)
 });
 const columns=['Номер','Дата','Имя','Email','Контакт','Тема','Статус','Приоритет','Обращение'];
 const data=rows.map(l=>[l.id,new Date(l.created*1000).toLocaleString('ru-RU'),l.name,l.email,l.contact,l.topic,l.status,l.priority||'Обычная',l.message]);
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
 const text=['Заявка №'+lead.id,'Клиент: '+lead.name,'Email: '+lead.email,'Контакт: '+lead.contact,'Тема: '+lead.topic,'Статус: '+lead.status,'Дата: '+new Date(lead.created*1000).toLocaleString('ru-RU'),'Обращение:',lead.message].join('\n');
 try{
  if(navigator.clipboard&&window.isSecureContext)await navigator.clipboard.writeText(text);
  else{const area=document.createElement('textarea');area.value=text;area.style.position='fixed';area.style.opacity='0';document.body.append(area);area.select();const copied=document.execCommand('copy');area.remove();if(!copied)throw Error('Копирование недоступно')}
  $('statusNotice').textContent='Данные заявки скопированы.';
 }catch(e){$('statusNotice').textContent='Не удалось скопировать. Проверьте разрешение браузера.'}
};

$('saveQuickPriority').onclick=async()=>{
 if(!selected)return;
 const button=$('saveQuickPriority');button.disabled=true;$('statusNotice').textContent='Сохраняем приоритет…';
 try{await api('/api/admin/priority',{lead_id:selected,priority:$('quickPriority').value,csrf});$('statusNotice').textContent='Приоритет сохранён.';await load()}
 catch(e){$('statusNotice').textContent=e.message}
 finally{button.disabled=false}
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
