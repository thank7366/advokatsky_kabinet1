let csrf='',leads=[],messages=[],history=[],selected=0,adminPreview=false,adminUserId=0;
const unreadByLead=new Set();
let knownAdminMessageIds=new Set(),firstRefresh=true,toastTimer=0;
const $=id=>document.getElementById(id);
async function api(url,data){const r=await fetch(url,{method:data?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});let j={};try{j=await r.json()}catch{throw Error('Сервер вернул некорректный ответ. Обновите страницу и повторите попытку.')}if(!r.ok)throw Error(j.error||'Ошибка запроса ('+r.status+')');return j}
function installNotice(){
  if($('replyNotice'))return;
  const style=document.createElement('style');
  style.textContent='#replyNotice{position:fixed;z-index:50;right:20px;bottom:20px;max-width:min(420px,calc(100vw - 40px));padding:16px 18px;border:1px solid #b8d8ea88;border-radius:6px;background:#101418;color:#fff;box-shadow:0 16px 50px #0008;display:none;cursor:pointer}#replyNotice strong{display:block;color:#b8d8ea;margin-bottom:4px}#replyNotice.show{display:block;animation:replyIn .25s ease-out}@keyframes replyIn{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}.unreadMark{display:inline-block;margin-left:6px;padding:2px 7px;border-radius:20px;background:#d8b46a;color:#172235;font-size:11px;font-weight:700}';
  document.head.append(style);
  const notice=document.createElement('button');
  notice.type='button';notice.id='replyNotice';notice.setAttribute('aria-live','polite');
  notice.innerHTML='<strong>Новый ответ адвоката</strong><span></span>';
  notice.onclick=()=>{const id=Number(notice.dataset.lead);if(id){selected=id;renderLeads();renderChat();$('chatTitle').scrollIntoView({behavior:'smooth',block:'center'})}hideNotice()};
  document.body.append(notice);
}
function showNotice(leadId,body){
  installNotice();const n=$('replyNotice');n.dataset.lead=leadId;
  n.querySelector('span').textContent='Заявка №'+leadId+': '+String(body).slice(0,120)+(String(body).length>120?'…':'');
  n.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(hideNotice,9000);
}
function hideNotice(){const n=$('replyNotice');if(n)n.classList.remove('show')}
function show(mode){$('login').classList.toggle('hidden',mode!=='login');$('register').classList.toggle('hidden',mode!=='register');$('showLogin').classList.toggle('alt',mode!=='login');$('showReg').classList.toggle('alt',mode!=='register');$('authError').textContent=''}
$('showLogin').onclick=()=>show('login');$('showReg').onclick=()=>show('register');
function showAccessKey(code,intro){
 const panel=$('keyPanel'),value=$('keyCode'),copy=$('copyKey');
 if(!code){$('authError').textContent='Сервер не вернул новый ключ. Обновите страницу и повторите попытку.';return}
 $('keyIntro').textContent=intro||'Сохраните ключ в надёжном месте. Он показывается только один раз.';
 value.textContent=String(code);copy.textContent='Скопировать ключ';
 panel.classList.remove('hidden');panel.style.cssText+=';display:block!important;position:fixed!important;z-index:99999!important;left:50%!important;top:50%!important;transform:translate(-50%,-50%)!important;width:min(560px,calc(100vw - 28px))!important;max-height:calc(100vh - 28px)!important;overflow:auto!important;margin:0!important;background:#171b20!important;box-shadow:0 24px 90px #000d!important;border:1px solid #b9c2cc!important';
 panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');
 panel.scrollIntoView({behavior:'smooth',block:'center'});
}
$('copyKey').onclick=async()=>{try{await navigator.clipboard.writeText($('keyCode').textContent);$('copyKey').textContent='Скопировано'}catch(e){$('keyIntro').textContent='Выделите ключ и скопируйте его вручную.'}};
$('hideKey').onclick=()=>{$('keyPanel').classList.add('hidden');$('keyPanel').style.cssText='';$('keyPanel').removeAttribute('role');$('keyPanel').removeAttribute('aria-modal')};
async function enter(){const me=await api('/api/me');const params=new URLSearchParams(location.search);const preview=params.get('admin_preview')==='1';if(preview&&me.authenticated&&me.admin){
 csrf=me.csrf;adminPreview=true;adminUserId=Number(params.get('user_id'));$('consultationClientPanel')?.classList.add('hidden');
 if(!Number.isSafeInteger(adminUserId)||adminUserId<=0)throw Error('Не указан клиент для просмотра.');
 const data=await api('/api/admin/client-preview?user_id='+encodeURIComponent(adminUserId));
 leads=data.leads||[];messages=data.messages||[];history=data.history||[];
 $('auth').classList.add('hidden');$('cabinet').classList.remove('hidden');
 $('welcome').textContent='Администрирование профиля: '+data.user.name+' · '+data.user.email;
 $('logout').textContent='Вернуться в админ-панель';$('logout').onclick=()=>location.href='/admin';
 const notice=document.createElement('div');notice.className='panel';notice.style.borderLeft='3px solid #b9c2cc';
 notice.innerHTML='<b>Полный доступ администратора</b><p class="muted" style="margin:6px 0 0">Вы работаете с аккаунтом клиента через защищённую админ-сессию. Все действия выполняются от имени администратора и записываются в журнал. Сообщения не маскируются под клиента.</p>';
 $('cabinet').prepend(notice);
 const tools=document.createElement('section');tools.className='panel';tools.id='adminProfileTools';
 tools.innerHTML='<h2>Управление профилем клиента</h2><form id="adminProfileForm"><label class="field"><span>Имя</span><input name="name" maxlength="100" required></label><label class="field"><span>Email</span><input name="email" type="email" maxlength="190" required></label><label class="field"><span>Контакт</span><input name="contact" maxlength="120" required></label><button class="btn" type="submit">Сохранить профиль</button><span id="adminProfileNotice" class="muted"></span></form><div class="attach-actions" style="margin-top:14px"><button id="adminBanToggle" class="btn" type="button"></button><button id="adminArchiveToggle" class="btn" type="button"></button><button id="adminRefreshProfile" class="btn" type="button">Обновить профиль</button></div><div class="status-timeline"><b>Статус доступа</b><span id="adminProfileStatus"></span></div>';
 $('cabinet').prepend(tools);
 $('adminProfileForm').elements.name.value=data.user.name;$('adminProfileForm').elements.email.value=data.user.email;$('adminProfileForm').elements.contact.value=data.user.contact;
 function updateAdminProfileState(user){$('adminBanToggle').textContent=user.banned?'Разблокировать клиента':'Заблокировать клиента';$('adminBanToggle').disabled=!!user.archived;$('adminArchiveToggle').textContent=user.archived?'Восстановить из архива':'Переместить в архив';$('adminProfileStatus').textContent=user.archived?'В архиве':(user.banned?'Заблокирован: '+(user.ban_reason||'причина не указана'):'Активен');}
 updateAdminProfileState(data.user);
 $('adminProfileForm').onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;try{const fields=Object.fromEntries(new FormData(e.target));await api('/api/admin/client-update',{...fields,user_id:adminUserId,csrf});$('adminProfileNotice').textContent='Профиль сохранён.';await refresh(false)}catch(x){$('adminProfileNotice').textContent=x.message}finally{button.disabled=false}};
 $('adminBanToggle').onclick=async()=>{const banning=!data.user.banned;let reason='';if(banning){reason=prompt('Причина блокировки клиента:','Ограничение доступа администратором')||'';if(!reason.trim())return}if(!confirm(banning?'Заблокировать аккаунт клиента?':'Разблокировать аккаунт клиента?'))return;try{await api('/api/admin/client-status',{user_id:adminUserId,banned:banning,reason,csrf});const updated=await api('/api/admin/client-preview?user_id='+adminUserId);data.user=updated.user;updateAdminProfileState(data.user);$('adminProfileNotice').textContent=banning?'Клиент заблокирован.':'Клиент разблокирован.'}catch(x){$('adminProfileNotice').textContent=x.message}};
 $('adminArchiveToggle').onclick=async()=>{const archiving=!data.user.archived;let reason='';if(archiving){reason=prompt('Причина переноса в архив:','Обращение завершено')||'';if(!reason.trim())return}if(!confirm(archiving?'Переместить аккаунт в архив?':'Восстановить аккаунт из архива?'))return;try{await api('/api/admin/client-archive',{user_id:adminUserId,archived:archiving,reason,csrf});const updated=await api('/api/admin/client-preview?user_id='+adminUserId);data.user=updated.user;updateAdminProfileState(data.user);$('adminProfileNotice').textContent=archiving?'Аккаунт помещён в архив.':'Аккаунт восстановлен.'}catch(x){$('adminProfileNotice').textContent=x.message}};
 $('adminRefreshProfile').onclick=async()=>{try{const updated=await api('/api/admin/client-preview?user_id='+adminUserId);data.user=updated.user;leads=updated.leads||[];messages=updated.messages||[];history=updated.history||[];$('adminProfileForm').elements.name.value=data.user.name;$('adminProfileForm').elements.email.value=data.user.email;$('adminProfileForm').elements.contact.value=data.user.contact;updateAdminProfileState(data.user);renderLeads();if(selected)renderChat();if(!adminPreview)loadConsultationSlots();$('adminProfileNotice').textContent='Данные обновлены.'}catch(x){$('adminProfileNotice').textContent=x.message}};
 $('newLead').classList.remove('hidden');$('newLead').querySelector('h2')?.replaceWith(Object.assign(document.createElement('h2'),{textContent:'Создать заявку в аккаунте клиента'}));
 $('sendMessage').classList.remove('hidden');$('keyPanel').classList.add('hidden');
 await refresh(false);return
}if(!me.authenticated||me.admin)return;csrf=me.csrf;$('auth').classList.add('hidden');$('cabinet').classList.remove('hidden');$('welcome').textContent=`Здравствуйте, ${me.user.name}. Здесь находятся ваши заявки и ответы.`;await refresh(false);const pending=sessionStorage.getItem('pendingLead');if(pending){sessionStorage.removeItem('pendingLead');try{const d=JSON.parse(pending);await api('/api/leads',{topic:d.topic,message:`Имя: ${d.name}\nКонтакт: ${d.contact}\n\n${d.message||'Прошу связаться со мной.'}`,csrf});$('leadNotice').textContent='Заявка с главной страницы отправлена.';await refresh(false)}catch(e){$('leadNotice').textContent=e.message}}}
async function loadConsultationSlots(){const select=$('consultationSlot');if(!select||adminPreview)return;try{const [d,my]=await Promise.all([api('/api/consultation-slots'),api('/api/client/consultations')]);const slots=d.slots||[];const own=my.slots||[];$('consultationMyList').innerHTML=own.length?'<b>Ваши консультации</b>'+own.map(x=>'<div class="status-event"><span>'+new Date(x.starts_at*1000).toLocaleString('ru-RU',{dateStyle:'medium',timeStyle:'short'})+' · '+x.duration+' мин. · '+(x.status==='requested'?'Ожидает подтверждения':x.status==='confirmed'?'Подтверждена':x.status==='completed'?'Завершена':'Отменена')+'</span></div>').join(''):'Ваших записей пока нет.';select.innerHTML='<option value="">'+(slots.length?'Выберите время':'Свободного времени пока нет')+'</option>'+slots.map(x=>'<option value="'+x.id+'">'+new Date(x.starts_at*1000).toLocaleString('ru-RU',{dateStyle:'medium',timeStyle:'short'})+' · '+x.duration+' мин.</option>').join('');select.disabled=!slots.length}catch(e){select.innerHTML='<option value="">Не удалось загрузить время</option>';select.disabled=true}}
$('consultationBooking')?.addEventListener('submit',async e=>{e.preventDefault();const f=e.target,v=Object.fromEntries(new FormData(f));if(!v.slot_id)return;const b=f.querySelector('button');b.disabled=true;$('consultationClientNotice').textContent='Отправляем запрос…';try{await api('/api/consultation-booking',{slot_id:Number(v.slot_id),message:v.message,csrf});f.reset();$('consultationClientNotice').textContent='Запрос отправлен. Администратор подтвердит время.';await loadConsultationSlots();await refresh(false)}catch(x){$('consultationClientNotice').textContent=x.message;await loadConsultationSlots()}finally{b.disabled=false}});
async function refresh(detect=true){
  const params=new URLSearchParams(location.search);
  const d=params.get('admin_preview')==='1'
    ?await api('/api/admin/client-preview?user_id='+encodeURIComponent(params.get('user_id')||''))
    :await api('/api/client');
  leads=d.leads||[];messages=d.messages||[];history=d.history||[];
  const adminMessages=messages.filter(m=>m.sender==='admin');
  if(firstRefresh){knownAdminMessageIds=new Set(adminMessages.map(m=>m.id));firstRefresh=false}
  else if(detect){
    const fresh=adminMessages.filter(m=>!knownAdminMessageIds.has(m.id));
    fresh.forEach(m=>{unreadByLead.add(m.lead_id);showNotice(m.lead_id,m.body)});
    adminMessages.forEach(m=>knownAdminMessageIds.add(m.id));
  }
  renderLeads();if(selected)renderChat();
}
function renderLeads(){
  const unread=messages.filter(m=>m.sender==='admin'&&!m.seen).length;
  $('clientStatAll').textContent=leads.length;
  $('clientStatWork').textContent=leads.filter(l=>l.status==='В работе'||l.status==='Ожидает клиента').length;
  $('clientStatDone').textContent=leads.filter(l=>l.status==='Завершена').length;
  $('clientStatUnread').textContent=unread;
  const search=($('clientLeadSearch')?.value||'').trim().toLocaleLowerCase('ru');
  const status=$('clientLeadFilter')?.value||'';
  const visible=leads.filter(l=>(!status||l.status===status)&&(!search||(''+l.id+' '+l.topic+' '+l.message+' '+l.status).toLocaleLowerCase('ru').includes(search)));
  $('leadList').innerHTML='';
  if(!leads.length){$('leadList').innerHTML='<div class="portal-empty">Заявок пока нет. Создайте первое обращение через форму выше.</div>';return}
  if(!visible.length){$('leadList').innerHTML='<div class="portal-empty">По выбранным условиям заявки не найдены.</div>';return}
  visible.forEach(l=>{
    const el=document.createElement('div');el.className='lead'+(selected===l.id?' active':'');
    const count=messages.filter(m=>m.lead_id===l.id&&m.sender==='admin'&&!m.seen).length;
    el.innerHTML=`<b>Заявка №${l.id}</b>${count?' <span class="unreadMark">Новый ответ</span>':''}<br>${esc(l.topic)}<br><small>${esc(l.status)} · ${new Date(l.created*1000).toLocaleDateString('ru-RU')}</small>`;
    el.onclick=()=>{selected=l.id;unreadByLead.delete(l.id);renderLeads();renderChat()};
    $('leadList').append(el);
  });
}
function renderChat(){
  const l=leads.find(x=>x.id===selected);if(!l)return;
  unreadByLead.delete(l.id);renderLeads();
  $('chatTitle').textContent=`Заявка №${l.id} · ${l.topic} · ${l.status}`;$('chat').innerHTML='';
  if(adminPreview){
    const controls=document.createElement('div');controls.className='attach-actions';
    const select=document.createElement('select');select.id='adminLeadStatus';
    ['Новая','В работе','Ожидает клиента','Завершена'].forEach(value=>{const option=document.createElement('option');option.value=value;option.textContent=value;select.append(option)});
    select.value=l.status;
    const save=document.createElement('button');save.type='button';save.className='btn';save.textContent='Изменить статус';
    save.onclick=async()=>{save.disabled=true;try{await api('/api/admin/status',{lead_id:selected,status:select.value,csrf});$('chatNotice').textContent='Статус заявки обновлён.';await refresh(false)}catch(e){$('chatNotice').textContent=e.message}finally{save.disabled=false}};
    controls.append(select,save);$('chat').append(controls);
  }
  const events=history.filter(h=>h.lead_id===selected);const timeline=document.createElement('div');timeline.className='status-timeline';timeline.innerHTML='<b>История статуса</b>'+(events.length?events.map(h=>'<div class="status-event"><span>'+esc(h.old_status||'Создана')+' → '+esc(h.new_status)+'</span><small>'+new Date(h.created*1000).toLocaleString('ru-RU')+'</small></div>').join(''):'<small>Изменений пока нет.</small>');$('chat').append(timeline);
  messages.filter(m=>m.lead_id===selected).forEach(m=>{
    const e=document.createElement('div');e.className='msg '+(m.sender==='admin'?'admin':'');
    const media=m.attachment_id?(m.attachment_mime&&m.attachment_mime.startsWith('video/')?'<video controls preload="metadata" src="/api/attachment?id='+encodeURIComponent(m.attachment_id)+'"></video>':'<a target="_blank" rel="noopener" href="/api/attachment?id='+encodeURIComponent(m.attachment_id)+'"><img loading="lazy" src="/api/attachment?id='+encodeURIComponent(m.attachment_id)+'" alt="Вложение"></a><div><a target="_blank" rel="noopener" href="/api/attachment?id='+encodeURIComponent(m.attachment_id)+'">'+esc(m.attachment_name||'Открыть файл')+'</a></div>'):'';
    e.innerHTML=`<small>${m.sender==='admin'?'Адвокатский кабинет':'Вы'} · ${new Date(m.created*1000).toLocaleString()}</small><div>${esc(m.body)}</div>`+media;
    $('chat').append(e);
  });
  $('sendMessage').classList.remove('hidden');
}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function rememberEmail(email,enabled){
  try{if(enabled)localStorage.setItem('cabinet_saved_email',email);else localStorage.removeItem('cabinet_saved_email')}catch(e){}
}
try{const saved=localStorage.getItem('cabinet_saved_email');if(saved){$('loginEmail').value=saved;$('registerEmail').value=saved}}catch(e){}
let recoveryTicket='',recoveryEmail='';
$('forgotAccessKey')?.addEventListener('click',()=>{
 // recoveryPanel is inside #auth, so keep its parent visible.
 $('auth').classList.remove('hidden');
 $('login').classList.add('hidden');
 $('register').classList.add('hidden');
 document.querySelector('.tabs')?.classList.add('hidden');
 $('recoveryPanel').classList.remove('hidden');
 $('recoveryChat').classList.add('hidden');
 $('recoveryForm').classList.remove('hidden');
 $('recoveryNotice').textContent='';
 $('recoveryForm').elements.email.value=$('loginEmail').value||'';
 $('recoveryForm').elements.contact.value='';
 $('recoveryForm').elements.message.value='';
});
$('cancelRecovery')?.addEventListener('click',()=>{
 $('recoveryPanel').classList.add('hidden');
 document.querySelector('.tabs')?.classList.remove('hidden');
 $('auth').classList.remove('hidden');
 show('login');
});
$('recoveryForm')?.addEventListener('submit',async e=>{
 e.preventDefault();
 const button=e.target.querySelector('button[type="submit"]');button.disabled=true;
 $('recoveryNotice').textContent='Отправка заявки…';
 try{
  const data=Object.fromEntries(new FormData(e.target));
  const result=await api('/api/access-recovery',data);
  recoveryTicket=result.ticket;recoveryEmail=data.email.trim().toLowerCase();
  $('recoveryTicket').textContent=recoveryTicket;
  $('recoveryChat').classList.remove('hidden');
  $('recoveryForm').classList.add('hidden');
  $('recoveryNotice').textContent=result.message||'Запрос отправлен.';
  $('recoveryReply').textContent='Ожидается ответ администратора…';
 }catch(x){$('recoveryNotice').textContent=x.message}
 finally{button.disabled=false}
});
$('copyRecoveryTicket')?.addEventListener('click',async()=>{
 try{await navigator.clipboard.writeText(recoveryTicket);$('recoveryNotice').textContent='Код заявки скопирован.'}
 catch(e){$('recoveryNotice').textContent='Выделите код заявки и скопируйте вручную.'}
});
async function checkRecoveryReply(showLoading=false){
 if(!recoveryTicket||!recoveryEmail)return;
 if(showLoading)$('recoveryReply').textContent='Проверяем ответ…';
 try{
  const result=await api('/api/access-recovery-status?ticket='+encodeURIComponent(recoveryTicket)+'&email='+encodeURIComponent(recoveryEmail));
  if(result.reply){
   $('recoveryReply').textContent=result.reply;
   $('recoveryReply').style.borderColor='#b9c2cc';
   $('recoveryReply').style.background='#b9c2cc18';
  }else $('recoveryReply').textContent='Статус заявки: '+result.status+'. Ответа пока нет.';
 }catch(x){if(showLoading)$('recoveryReply').textContent=x.message}
}
$('checkRecovery')?.addEventListener('click',()=>checkRecoveryReply(true));
// Keep the recovery mini-chat current while the page is open.
setInterval(()=>{
 if(!$('recoveryChat')?.classList.contains('hidden'))checkRecoveryReply(false);
},8000);
$('login').onsubmit=async e=>{e.preventDefault();try{
 const d=Object.fromEntries(new FormData(e.target));d.remember=$('rememberEmail').checked;
 rememberEmail(d.email,$('rememberEmail').checked);
 await api('/api/login',d);await enter()
}catch(x){$('authError').textContent=x.message}};
$('register').onsubmit=async e=>{e.preventDefault();try{
 const d=Object.fromEntries(new FormData(e.target));d.remember=$('rememberRegisterEmail').checked;
 rememberEmail(d.email,$('rememberRegisterEmail').checked);
 const result=await api('/api/register',d);await enter();showAccessKey(result.access_code,'Это ваш персональный ключ. Скопируйте и сохраните его сейчас: повторно показать этот же ключ система не сможет.');
}catch(x){$('authError').textContent=x.message}};
$('newLead').onsubmit=async e=>{e.preventDefault();try{const d=Object.fromEntries(new FormData(e.target));if(adminPreview){await api('/api/admin/client-lead-create',{...d,user_id:adminUserId,csrf});e.target.reset();$('leadNotice').textContent='Заявка создана в аккаунте клиента от имени администратора.'}else{await api('/api/leads',{...d,csrf});e.target.reset();$('leadNotice').textContent='Заявка отправлена.'}await refresh(false)}catch(x){$('leadNotice').textContent=x.message}};
function showSelectedFile(input){const f=input.files[0];if(f){$('photoFile').value=input.id==='photoFile'?input.value:'';$('videoFile').value=input.id==='videoFile'?input.value:'';$('selectedFile').textContent=f.name+' · '+(f.size/1024/1024).toFixed(2)+' МБ'}else $('selectedFile').textContent='Файл не выбран'}
$('photoComingSoon').onclick=()=>{$('chatNotice').textContent='Данная функция разрабатывается и в скором времени будет реализована.'};
$('photoFile').onchange=()=>showSelectedFile($('photoFile'));
$('videoFile').onchange=()=>showSelectedFile($('videoFile'));
$('sendMessage').onsubmit=async e=>{e.preventDefault();try{
 const d=Object.fromEntries(new FormData(e.target));
 if(adminPreview){
  if(!selected)throw Error('Сначала выберите заявку клиента.');
  const current=leads.find(item=>item.id===selected);if(!current)throw Error('Заявка не найдена.');
  await api('/api/admin/reply',{lead_id:selected,body:d.body||'',status:current.status==='Новая'?'В работе':current.status,csrf});
  e.target.reset();$('chatNotice').textContent='Ответ отправлен клиенту от имени администратора.';await refresh(false);return;
 }
 const file=$('photoFile').files[0]||$('videoFile').files[0];let attachment=null;
 if(file){if(file.size>50*1024*1024)throw Error('Максимальный размер файла — 50 МБ.');const ext=(file.name.split('.').pop()||'').toLowerCase();const byExt={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp',heic:'image/heic',heif:'image/heic',avif:'image/avif',mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime',m4v:'video/mp4'};const supported=['image/jpeg','image/png','image/gif','image/webp','image/heic','video/mp4','video/webm','video/quicktime'];const mime=supported.includes(file.type)?file.type:(byExt[ext]||'');if(!mime)throw Error('Формат не поддерживается. Выберите JPG, PNG, GIF, WEBP, HEIC, MP4, WEBM или MOV.');attachment={name:file.name,mime,data:await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>{const result=String(r.result||'');const comma=result.indexOf(',');if(comma<0)return reject(Error('Браузер не смог подготовить файл к отправке.'));resolve('data:'+mime+';base64,'+result.slice(comma+1))};r.onerror=()=>reject(Error('Браузер не смог прочитать файл. Попробуйте выбрать его ещё раз.'));r.onabort=()=>reject(Error('Чтение файла было прервано.'));try{r.readAsDataURL(file)}catch(err){reject(Error('Не удалось открыть файл: '+(err.message||'ошибка чтения')))}})}}
 if(!String(d.body||'').trim()&&!attachment)throw Error('Напишите сообщение или прикрепите фото/видео.');
 await api('/api/messages',{body:d.body||'',attachment,lead_id:selected,csrf});e.target.reset();$('selectedFile').textContent='Файл не выбран';$('chatNotice').textContent='Сообщение отправлено.';await refresh(false)
 }catch(x){$('chatNotice').textContent=x.message}};
$('logout').onclick=async()=>{if(adminPreview){location.href='/admin';return}await api('/api/logout',{csrf});location.reload()};
const keyButton=document.createElement('button');keyButton.type='button';keyButton.className='btn';keyButton.textContent='Выпустить новый ключ доступа';keyButton.onclick=async()=>{const preview=new URLSearchParams(location.search).get('admin_preview')==='1';if(!confirm(preview?'Выпустить новый ключ этому клиенту? Его прежний ключ и активные сеансы перестанут работать.':'Старый пароль или ключ перестанет работать. Выпустить новый ключ?'))return;keyButton.disabled=true;keyButton.textContent='Создаём ключ…';try{const result=preview?await api('/api/admin/client-access-key',{user_id:Number(new URLSearchParams(location.search).get('user_id')),csrf}):await api('/api/access-key',{csrf});showAccessKey(result.access_code,preview?'Новый ключ клиента выпущен. Предыдущий ключ больше не действует. Передайте этот ключ клиенту безопасным способом.':'Новый ключ выпущен. Старый пароль/ключ больше не действует. Сохраните новый ключ сейчас.')}catch(e){$('authError').textContent=e.message;alert('Не удалось выпустить ключ: '+e.message)}finally{keyButton.disabled=false;keyButton.textContent='Выпустить новый ключ доступа'}};
$('welcome').after(keyButton);
(async()=>{try{await enter()}catch(e){if(!$('cabinet').classList.contains('hidden'))$('leadNotice').textContent=e.message;else $('authError').textContent=e.message}})();
setInterval(()=>{if(document.visibilityState==='visible'&&!$('cabinet').classList.contains('hidden')){refresh().catch(()=>{});if(!$('clientSupportPanel')?.classList.contains('hidden'))loadClientSupport().catch(()=>{})}},15000);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&!$('cabinet').classList.contains('hidden'))refresh().catch(()=>{})});

// Live search and status filter for the Client Portal 2.0.
$('clientLeadSearch')?.addEventListener('input',renderLeads);
$('clientLeadFilter')?.addEventListener('change',renderLeads);

let supportTickets=[],supportMessages=[],supportSelected=0;
function escSupport(v){return String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))}
const supportDate=v=>v?new Date(Number(v)*1000).toLocaleString('ru-RU',{dateStyle:'medium',timeStyle:'short'}):'';
function renderClientSupport(){
 const list=$('clientSupportTickets'),chat=$('clientSupportChat');if(!list||!chat)return;
 list.innerHTML=supportTickets.length?supportTickets.map(t=>'<button type="button" class="lead '+(Number(t.id)===supportSelected?'selected':'')+'" data-support-ticket="'+t.id+'" style="width:100%;text-align:left"><b>#'+t.id+' · '+escSupport(t.topic)+'</b><span class="status">'+escSupport(t.status)+'</span><small>'+supportDate(t.updated)+(Number(t.unread)>0?' · Новых ответов: '+t.unread:'')+'</small></button>').join(''):'<p class="muted">Обращений пока нет. Создайте первое обращение выше.</p>';
 const ticket=supportTickets.find(t=>Number(t.id)===supportSelected),rows=supportMessages.filter(m=>Number(m.ticket_id)===supportSelected);
 $('clientSupportTitle').textContent=ticket?'Обращение №'+ticket.id+' · '+ticket.topic:'Переписка с поддержкой';
 chat.innerHTML=ticket?(rows.length?rows.map(m=>'<div class="msg '+(m.sender==='client'?'mine':'')+'"><b>'+(m.sender==='client'?'Вы':'Администрация')+'</b><p>'+escSupport(m.body)+'</p><small>'+supportDate(m.created)+'</small></div>').join(''):'<p class="muted">Сообщений пока нет.</p>'):'<p class="muted">Выберите обращение слева, чтобы открыть чат.</p>';
 $('clientSupportReply').classList.toggle('hidden',!ticket);
}
async function loadClientSupport(){if(adminPreview)return;try{const d=await api('/api/support');supportTickets=d.tickets||[];supportMessages=d.messages||[];if(!supportSelected&&supportTickets.length)supportSelected=Number(supportTickets[0].id);if(supportSelected&&!supportTickets.some(t=>Number(t.id)===supportSelected))supportSelected=supportTickets.length?Number(supportTickets[0].id):0;renderClientSupport()}catch(e){$('clientSupportTickets').textContent=e.message}}
$('supportOpen')?.addEventListener('click',()=>{const p=$('clientSupportPanel');const opening=p.classList.contains('hidden');p.classList.toggle('hidden',!opening);$('supportOpen').textContent=opening?'Закрыть поддержку':'Центр поддержки';if(opening){p.scrollIntoView({behavior:'smooth',block:'start'});loadClientSupport()}});
$('supportRefresh')?.addEventListener('click',loadClientSupport);
$('clientSupportTickets')?.addEventListener('click',e=>{const b=e.target.closest('[data-support-ticket]');if(!b)return;supportSelected=Number(b.dataset.supportTicket);renderClientSupport()});
$('supportCreateForm')?.addEventListener('submit',async e=>{e.preventDefault();const f=e.target,v=Object.fromEntries(new FormData(f)),b=f.querySelector('button');b.disabled=true;$('supportCreateNotice').textContent='Отправляем обращение…';try{const d=await api('/api/support/tickets',{topic:v.topic,body:v.body,csrf});f.reset();supportSelected=Number(d.ticket_id);$('supportCreateNotice').textContent='Обращение создано. Администрация увидит его в панели поддержки.';await loadClientSupport()}catch(x){$('supportCreateNotice').textContent=x.message}finally{b.disabled=false}});
$('clientSupportReply')?.addEventListener('submit',async e=>{e.preventDefault();if(!supportSelected)return;const f=e.target,v=Object.fromEntries(new FormData(f)),b=f.querySelector('button');b.disabled=true;try{await api('/api/support/message',{ticket_id:supportSelected,body:v.body,csrf});f.reset();$('clientSupportNotice').textContent='Сообщение отправлено.';await loadClientSupport()}catch(x){$('clientSupportNotice').textContent=x.message}finally{b.disabled=false}});
