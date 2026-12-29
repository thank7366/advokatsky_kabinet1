(()=>{
'use strict';
const $=id=>document.getElementById(id);
const call=async(url,data)=>{
 const r=await fetch(url,{method:data?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});
 let j={};try{j=await r.json()}catch{throw Error('Некорректный ответ сервера')}
 if(!r.ok)throw Error(j.error||'Ошибка запроса ('+r.status+')');
 return j;
};
let expires=0,tick=0;
const size=v=>v<1024*1024?(v/1024).toFixed(1)+' КБ':(v/1024/1024).toFixed(2)+' МБ';
const fmt=v=>v?new Date(v*1000).toLocaleString('ru-RU'):'Нет';
function lockView(){
 $('secretCenterContent')?.classList.add('hidden');
 $('secretCenterLocked')?.classList.remove('hidden');
 if($('secretCenterTimer'))$('secretCenterTimer').textContent='Заблокирован';
 expires=0;if(tick){clearInterval(tick);tick=0}
}
function show(){
 ['leadsPanel','clientsPanel','tasksPanel','documentsPanel','financePanel','consultationsPanel','analyticsPanel'].forEach(id=>$(id)?.classList.add('hidden'));
 $('settingsPanel')?.classList.add('hidden');
 $('secretCenterPanel')?.classList.remove('hidden');
}
function back(){
 $('secretCenterPanel')?.classList.add('hidden');
 $('leadsPanel')?.classList.remove('hidden');
}
async function refresh(){
 const d=await call('/api/admin/secure-center');
 if(!d.elevated){lockView();return}
 expires=d.expires;
 $('secretCenterLocked')?.classList.add('hidden');
 $('secretCenterContent')?.classList.remove('hidden');
 $('secretClients').textContent=d.clients;
 $('secretLeads').textContent=d.leads;
 $('secretClientSessions').textContent=d.client_sessions;
 $('secretAdminSessions').textContent=d.admin_sessions;
 $('secretSiteMode').textContent=d.site.mode==='open'?'Открыт':d.site.mode==='maintenance'?'Технические работы':'Закрыт';
 $('secretSiteReason').value=d.site.reason||'';
 $('secretBackupInfo').textContent=d.backup_count+' копий'+(d.latest_backup?' · последняя '+fmt(d.latest_backup):' · нет копий');
 $('secretDbSize').textContent=size(d.database_bytes);
 $('secretExpires').textContent=fmt(d.expires);
 $('secretCenterTimer').textContent='Доступ до '+new Date(d.expires*1000).toLocaleTimeString('ru-RU');
 if(!tick)tick=setInterval(()=>{if(Date.now()/1000>=expires){lockView();$('secretCenterUnlockNotice').textContent='Срок доступа истёк. Подтвердите пароль снова.'}},1000);
}
async function open(){
 show();
 $('secretCenterUnlockNotice').textContent='Проверяем доступ…';
 lockView();
 try{await refresh();if(!$('secretCenterContent').classList.contains('hidden'))$('secretCenterUnlockNotice').textContent=''}
 catch(e){lockView();$('secretCenterUnlockNotice').textContent=e.message}
}
async function action(name,payload={}){
 return call('/api/admin/secure-center/action',{action:name,...payload,csrf:window.adminCsrf});
}
const header=$('secretCenterOpenHeader'),settings=$('secretCenterOpen');
if(header)header.onclick=open;
if(settings)settings.onclick=open;
if($('secretCenterBack'))$('secretCenterBack').onclick=back;
if($('secretCenterLock'))$('secretCenterLock').onclick=async()=>{try{await call('/api/admin/secure-center/lock',{csrf:window.adminCsrf})}catch(e){}lockView()};
if($('secretCenterUnlock'))$('secretCenterUnlock').onsubmit=async e=>{
 e.preventDefault();const f=e.target,b=f.querySelector('button');b.disabled=true;
 $('secretCenterUnlockNotice').textContent='Проверяем пароль…';
 try{await call('/api/admin/secure-center/unlock',{password:f.elements.password.value,csrf:window.adminCsrf});f.reset();$('secretCenterUnlockNotice').textContent='';await refresh()}
 catch(x){$('secretCenterUnlockNotice').textContent=x.message}
 finally{b.disabled=false}
};
if($('secretIntegrity'))$('secretIntegrity').onclick=async()=>{
 const n=$('secretDiagnosticsNotice');n.textContent='Проверяем…';
 try{const d=await action('integrity_check');n.textContent=d.integrity==='ok'?'Проверка пройдена: база данных целостна.':'Обнаружена проблема: '+d.integrity}
 catch(e){n.textContent=e.message}
};
if($('secretBackup'))$('secretBackup').onclick=async()=>{
 if(!confirm('Создать новую резервную копию базы и вложений?'))return;
 const n=$('secretDiagnosticsNotice');n.textContent='Создаём копию…';
 try{const d=await action('backup_now');n.textContent='Копия создана: '+d.backup+' ('+size(d.bytes)+')';await refresh()}
 catch(e){n.textContent=e.message}
};
if($('secretRevokeClients'))$('secretRevokeClients').onclick=async()=>{
 if(!confirm('Завершить все активные сессии клиентов? Данные не удаляются, но клиентам потребуется войти снова.'))return;
 try{const d=await action('revoke_client_sessions');$('secretSessionNotice').textContent='Завершено сессий: '+d.revoked;await refresh()}
 catch(e){$('secretSessionNotice').textContent=e.message}
};
if($('secretRevokeAdmins'))$('secretRevokeAdmins').onclick=async()=>{
 if(!confirm('Завершить все другие сессии администратора? Текущая сессия останется активной.'))return;
 try{const d=await action('revoke_other_admin_sessions');$('secretSessionNotice').textContent='Завершено сессий: '+d.revoked;await refresh()}
 catch(e){$('secretSessionNotice').textContent=e.message}
};
async function site(mode){
 const reason=$('secretSiteReason').value.trim();
 if(mode!=='open'&&!reason){$('secretSiteNotice').textContent='Укажите причину.';return}
 if(!confirm(mode==='open'?'Открыть сайт для клиентов?':'Изменить режим доступа сайта?'))return;
 try{const d=await action('site_mode',{mode,reason});$('secretSiteNotice').textContent='Режим сайта изменён: '+d.mode;await refresh()}
 catch(e){$('secretSiteNotice').textContent=e.message}
}
if($('secretMaintenance'))$('secretMaintenance').onclick=()=>site('maintenance');
if($('secretClose'))$('secretClose').onclick=()=>site('closed');
if($('secretOpen'))$('secretOpen').onclick=()=>site('open');
})();