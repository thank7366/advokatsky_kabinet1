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
 if(!l){$('title').textContent='Выберите заявку';$('details').textContent='Откройте обращение слева, чтобы увидеть данные клиента и переписку.';$('chat').innerHTML='';$('reply').classList.add('hidden');return}
 $('title').textContent='Заявка №'+l.id+' · '+l.name;
 $('details').innerHTML='<div class="detail-grid"><div class="detail"><span>EMAIL</span><b>'+esc(l.email)+'</b></div><div class="detail"><span>КОНТАКТ</span><b>'+esc(l.contact)+'</b></div><div class="detail"><span>ТЕМА</span><b>'+esc(l.topic)+'</b></div><div class="detail"><span>СТАТУС</span><b>'+esc(l.status)+'</b></div></div><div class="detail" style="margin-top:8px"><span>ПЕРВОНАЧАЛЬНОЕ ОБРАЩЕНИЕ</span>'+esc(l.message)+'</div>';
 $('chat').innerHTML='';
 const attachments=messages.filter(m=>m.lead_id===selected&&m.attachment_id);
 if(attachments.length){
  const scan=document.createElement('div');scan.className='status-timeline';
  scan.innerHTML='<b>Проверка вложений</b><p class="sub">Сканирование серверным ClamAV. Если движок не установлен, результат будет «недоступно», а файл не будет помечен безопасным.</p>';
  attachments.forEach(m=>{
   const line=document.createElement('div');line.className='status-event';
   const label=document.createElement('span');label.textContent=m.attachment_name||'Вложение';
   const button=document.createElement('button');button.type='button';button.className='btn secondary';button.textContent='Проверить';
   const result=document.createElement('small');result.textContent='Не проверено';
   button.onclick=async()=>{button.disabled=true;result.textContent='Проверка…';try{const d=await api('/api/admin/scan-attachment',{attachment_id:m.attachment_id,csrf});result.textContent=d.message;result.style.color=d.status==='clean'?'#9cdbbd':d.status==='infected'?'#ffaaa3':'#d5c5a0'}catch(err){result.textContent=err.message;result.style.color='#ffaaa3'}finally{button.disabled=false}};
   line.append(label,button,result);scan.append(line);
  });
  $('chat').append(scan);
 }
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
$('login').onsubmit=async e=>{e.preventDefault();try{const d=await api('/api/admin/login',Object.fromEntries(new FormData(e.target)));csrf=d.csrf;$('auth').classList.add('hidden');$('panel').classList.remove('hidden');await load();await loadAntivirus()}catch(x){$('err').textContent=x.message}};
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

let avBusy=false,avTimer=null;
async function loadAntivirus(){
 try{
  const d=await api('/api/admin/antivirus');
  const latest=(d.runs||[])[0];
  if(document.activeElement!==$('avInterval'))$('avInterval').value=d.settings?.schedule_hours||'0';
  if(document.activeElement!==$('avEmail'))$('avEmail').value=d.settings?.alert_email||'';
  $('avSettingsNote').textContent=d.alert_email_configured?'SMTP настроен на сервере; уведомления будут отправляться при угрозах.':'SMTP ещё не настроен: добавь SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD и SMTP_FROM в Railway Variables.';
  const state=$('avState');
  if(latest){
   state.textContent=latest.status==='running'||latest.status==='queued'?'Проверка выполняется':latest.status==='completed'?'Завершена':latest.status;
   $('avProgress').style.width=(latest.progress||0)+'%';
   $('avProgressPct').textContent=(latest.progress||0)+'%';
   $('avProgressText').textContent=latest.status==='completed'?'Найдено: '+latest.findings:latest.status==='running'?'Проверяется '+latest.progress+'%':'Последняя проверка: '+latest.mode;
   avBusy=latest.status==='running'||latest.status==='queued';
  }else{$('avProgressText').textContent='Проверка не запускалась';}
  $('avCritical').textContent=d.counts?.critical||0;$('avHigh').textContent=d.counts?.high||0;$('avMedium').textContent=d.counts?.medium||0;$('avLow').textContent=d.counts?.low||0;
  $('avEngines').textContent='ClamAV: '+(d.engines.clamav?'доступен':'не установлен')+' · YARA: '+(d.engines.yara?'доступен':'нет движка или rules.yar')+' · pip-audit: '+(d.engines.pip_audit?'доступен':'не установлен');
  const wrap=$('avFindings');wrap.replaceChildren();
  if(!d.findings.length){const empty=document.createElement('div');empty.className='empty';empty.textContent='Открытых находок нет. Учитывай: это не гарантия отсутствия угроз.';wrap.append(empty)}
  for(const f of d.findings){
   const card=document.createElement('div');card.className='status-timeline';
   const head=document.createElement('div');head.className='toolbar';
   const name=document.createElement('b');name.textContent=f.file_path;
   const sev=document.createElement('span');sev.className='status';sev.textContent=f.severity.toUpperCase();
   head.append(name,sev);card.append(head);
   const why=document.createElement('p');why.textContent=f.reason;why.style.margin='8px 0';card.append(why);
   const code=document.createElement('pre');code.textContent=f.snippet||'';code.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;background:#0004;padding:9px;border-radius:4px;color:#cbd2d9;font-size:12px';card.append(code);
   const actions=document.createElement('div');actions.className='toolbar';
   const addAction=(label,action)=>{const b=document.createElement('button');b.type='button';b.className='btn secondary';b.textContent=label;b.onclick=async()=>{b.disabled=true;try{await api('/api/admin/antivirus/action',{finding_id:f.id,action,csrf});await loadAntivirus()}catch(e){alert(e.message)}finally{b.disabled=false}};actions.append(b)};
   if(f.status==='open'&&!f.file_path.startsWith('SQLite:')&&f.file_path!=='SHA-256 baseline')addAction('В карантин','quarantine');
   if(f.status==='quarantined')addAction('Восстановить','restore');
   if(f.status==='open')addAction('Ложное срабатывание','false_positive');
   card.append(actions);wrap.append(card);
  }
  $('avRuns').replaceChildren();
  if(!d.runs.length){$('avRuns').textContent='Проверок пока нет.'}
  d.runs.forEach(run=>{const line=document.createElement('div');line.className='status-event';const left=document.createElement('span');left.textContent=(run.mode==='full'?'Полная':'Быстрая')+' · '+run.status+' · находок: '+run.findings;const right=document.createElement('small');right.textContent=new Date(run.started*1000).toLocaleString('ru-RU');line.append(left,right);$('avRuns').append(line)});
  if(avBusy&&!avTimer)avTimer=setInterval(()=>loadAntivirus(),2500);
  if(!avBusy&&avTimer){clearInterval(avTimer);avTimer=null}
 }catch(e){$('avState').textContent='Ошибка загрузки';$('avProgressText').textContent=e.message}
}
async function startAntivirus(mode){
 if(avBusy)return;
 const b=mode==='full'?$ ('avFull'):$('avQuick');b.disabled=true;
 try{await api('/api/admin/antivirus/start',{mode,csrf});$('avState').textContent='Запущена';avBusy=true;await loadAntivirus()}catch(e){$('avProgressText').textContent=e.message}finally{b.disabled=false}
}
$('avQuick').onclick=()=>startAntivirus('quick');
$('avFull').onclick=()=>startAntivirus('full');
$('avRefresh').onclick=()=>loadAntivirus();

$('avSaveSettings').onclick=async()=>{
 const b=$('avSaveSettings');b.disabled=true;
 try{
  const result=await api('/api/admin/antivirus/settings',{interval_hours:Number($('avInterval').value),email:$('avEmail').value.trim(),csrf});
  $('avSettingsNote').textContent=result.message;
  await loadAntivirus();
 }catch(e){$('avSettingsNote').textContent=e.message}
 finally{b.disabled=false}
};
