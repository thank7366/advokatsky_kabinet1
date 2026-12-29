let csrf='',leads=[],messages=[],history=[],selected=0;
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
async function enter(){const me=await api('/api/me');const params=new URLSearchParams(location.search);const preview=params.get('admin_preview')==='1';if(preview&&me.authenticated&&me.admin){csrf=me.csrf;const userId=params.get('user_id');if(!/^[1-9][0-9]*$/.test(userId||''))throw Error('Не указан клиент для просмотра.');const data=await api('/api/admin/client-preview?user_id='+encodeURIComponent(userId));leads=data.leads||[];messages=data.messages||[];history=data.history||[];$('auth').classList.add('hidden');$('cabinet').classList.remove('hidden');$('welcome').textContent='Просмотр аккаунта клиента: '+data.user.name+' · '+data.user.email+' (только чтение)';$('newLead').classList.add('hidden');$('sendMessage').classList.add('hidden');$('keyPanel').classList.add('hidden');$('logout').textContent='Вернуться в админ-панель';$('logout').onclick=()=>location.href='/admin';const notice=document.createElement('div');notice.className='panel';notice.style.borderLeft='3px solid #b9c2cc';notice.textContent='Режим администратора: просмотр заявок и переписки без возможности отправлять сообщения или изменять данные клиента.';$('cabinet').prepend(notice);await refresh(false);return}if(!me.authenticated||me.admin)return;csrf=me.csrf;$('auth').classList.add('hidden');$('cabinet').classList.remove('hidden');$('welcome').textContent=`Здравствуйте, ${me.user.name}. Здесь находятся ваши заявки и ответы.`;await refresh(false);const pending=sessionStorage.getItem('pendingLead');if(pending){sessionStorage.removeItem('pendingLead');try{const d=JSON.parse(pending);await api('/api/leads',{topic:d.topic,message:`Имя: ${d.name}\nКонтакт: ${d.contact}\n\n${d.message||'Прошу связаться со мной.'}`,csrf});$('leadNotice').textContent='Заявка с главной страницы отправлена.';await refresh(false)}catch(e){$('leadNotice').textContent=e.message}}}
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
  $('leadList').innerHTML='';
  if(!leads.length){$('leadList').textContent='Заявок пока нет.';return}
  leads.forEach(l=>{
    const el=document.createElement('div');el.className='lead'+(selected===l.id?' active':'');
    el.innerHTML=`<b>Заявка №${l.id}</b>${unreadByLead.has(l.id)?' <span class="unreadMark">Новый ответ</span>':''}<br>${esc(l.topic)}<br><small>${esc(l.status)}</small>`;
    el.onclick=()=>{selected=l.id;unreadByLead.delete(l.id);renderLeads();renderChat()};
    $('leadList').append(el);
  });
}
function renderChat(){
  const l=leads.find(x=>x.id===selected);if(!l)return;
  unreadByLead.delete(l.id);renderLeads();
  $('chatTitle').textContent=`Заявка №${l.id} · ${l.topic} · ${l.status}`;$('chat').innerHTML='';
  const events=history.filter(h=>h.lead_id===selected);const timeline=document.createElement('div');timeline.className='status-timeline';timeline.innerHTML='<b>История статуса</b>'+(events.length?events.map(h=>'<div class="status-event"><span>'+esc(h.old_status||'Создана')+' → '+esc(h.new_status)+'</span><small>'+new Date(h.created*1000).toLocaleString('ru-RU')+'</small></div>').join(''):'<small>Изменений пока нет.</small>');$('chat').append(timeline);
  messages.filter(m=>m.lead_id===selected).forEach(m=>{
    const e=document.createElement('div');e.className='msg '+(m.sender==='admin'?'admin':'');
    const media=m.attachment_id?(m.attachment_mime&&m.attachment_mime.startsWith('video/')?'<video controls preload="metadata" src="/api/attachment?id='+encodeURIComponent(m.attachment_id)+'"></video>':'<a target="_blank" rel="noopener" href="/api/attachment?id='+encodeURIComponent(m.attachment_id)+'"><img loading="lazy" src="/api/attachment?id='+encodeURIComponent(m.attachment_id)+'" alt="Вложение"></a><div><a target="_blank" rel="noopener" href="/api/attachment?id='+encodeURIComponent(m.attachment_id)+'">'+esc(m.attachment_name||'Открыть файл')+'</a></div>'):'';
    e.innerHTML=`<small>${m.sender==='admin'?'Адвокатский кабинет':'Вы'} · ${new Date(m.created*1000).toLocaleString()}</small><div>${esc(m.body)}</div>`+media;
    $('chat').append(e);
  });
  if(new URLSearchParams(location.search).get('admin_preview')!=='1')$('sendMessage').classList.remove('hidden');
}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function rememberEmail(email,enabled){
  try{if(enabled)localStorage.setItem('cabinet_saved_email',email);else localStorage.removeItem('cabinet_saved_email')}catch(e){}
}
try{const saved=localStorage.getItem('cabinet_saved_email');if(saved){$('loginEmail').value=saved;$('registerEmail').value=saved}}catch(e){}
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
$('newLead').onsubmit=async e=>{e.preventDefault();try{const d=Object.fromEntries(new FormData(e.target));await api('/api/leads',{...d,csrf});e.target.reset();$('leadNotice').textContent='Заявка отправлена.';await refresh(false)}catch(x){$('leadNotice').textContent=x.message}};
function showSelectedFile(input){const f=input.files[0];if(f){$('photoFile').value=input.id==='photoFile'?input.value:'';$('videoFile').value=input.id==='videoFile'?input.value:'';$('selectedFile').textContent=f.name+' · '+(f.size/1024/1024).toFixed(2)+' МБ'}else $('selectedFile').textContent='Файл не выбран'}
$('photoComingSoon').onclick=()=>{$('chatNotice').textContent='Данная функция разрабатывается и в скором времени будет реализована.'};
$('photoFile').onchange=()=>showSelectedFile($('photoFile'));
$('videoFile').onchange=()=>showSelectedFile($('videoFile'));
$('sendMessage').onsubmit=async e=>{e.preventDefault();try{
 const d=Object.fromEntries(new FormData(e.target));const file=$('photoFile').files[0]||$('videoFile').files[0];let attachment=null;
 if(file){if(file.size>50*1024*1024)throw Error('Максимальный размер файла — 50 МБ.');const ext=(file.name.split('.').pop()||'').toLowerCase();const byExt={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp',heic:'image/heic',heif:'image/heic',avif:'image/avif',mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime',m4v:'video/mp4'};const supported=['image/jpeg','image/png','image/gif','image/webp','image/heic','video/mp4','video/webm','video/quicktime'];const mime=supported.includes(file.type)?file.type:(byExt[ext]||'');if(!mime)throw Error('Формат не поддерживается. Выберите JPG, PNG, GIF, WEBP, HEIC, MP4, WEBM или MOV.');attachment={name:file.name,mime,data:await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>{const result=String(r.result||'');const comma=result.indexOf(',');if(comma<0)return reject(Error('Браузер не смог подготовить файл к отправке.'));resolve('data:'+mime+';base64,'+result.slice(comma+1))};r.onerror=()=>reject(Error('Браузер не смог прочитать файл. Попробуйте выбрать его ещё раз.'));r.onabort=()=>reject(Error('Чтение файла было прервано.'));try{r.readAsDataURL(file)}catch(err){reject(Error('Не удалось открыть файл: '+(err.message||'ошибка чтения')))}})}}
 if(!String(d.body||'').trim()&&!attachment)throw Error('Напишите сообщение или прикрепите фото/видео.');
 await api('/api/messages',{body:d.body||'',attachment,lead_id:selected,csrf});e.target.reset();$('selectedFile').textContent='Файл не выбран';$('chatNotice').textContent='Сообщение отправлено.';await refresh(false)
 }catch(x){$('chatNotice').textContent=x.message}};
$('logout').onclick=async()=>{await api('/api/logout',{csrf});location.reload()};
const keyButton=document.createElement('button');keyButton.type='button';keyButton.className='btn';keyButton.textContent='Выпустить новый ключ доступа';keyButton.onclick=async()=>{const preview=new URLSearchParams(location.search).get('admin_preview')==='1';if(!confirm(preview?'Выпустить новый ключ этому клиенту? Его прежний ключ и активные сеансы перестанут работать.':'Старый пароль или ключ перестанет работать. Выпустить новый ключ?'))return;keyButton.disabled=true;keyButton.textContent='Создаём ключ…';try{const result=preview?await api('/api/admin/client-access-key',{user_id:Number(new URLSearchParams(location.search).get('user_id')),csrf}):await api('/api/access-key',{csrf});showAccessKey(result.access_code,preview?'Новый ключ клиента выпущен. Предыдущий ключ больше не действует. Передайте этот ключ клиенту безопасным способом.':'Новый ключ выпущен. Старый пароль/ключ больше не действует. Сохраните новый ключ сейчас.')}catch(e){$('authError').textContent=e.message;alert('Не удалось выпустить ключ: '+e.message)}finally{keyButton.disabled=false;keyButton.textContent='Выпустить новый ключ доступа'}};
$('welcome').after(keyButton);
(async()=>{try{await enter()}catch(e){if(!$('cabinet').classList.contains('hidden'))$('leadNotice').textContent=e.message;else $('authError').textContent=e.message}})();
setInterval(()=>{if(document.visibilityState==='visible'&&!$('cabinet').classList.contains('hidden'))refresh().catch(()=>{})},15000);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&!$('cabinet').classList.contains('hidden'))refresh().catch(()=>{})});
