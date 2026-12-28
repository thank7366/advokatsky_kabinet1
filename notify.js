// Всплывающее уведомление клиенту об ответе администратора
(()=>{
const box=document.createElement('div');
box.setAttribute('role','status');
box.style.cssText='position:fixed;z-index:40;right:16px;bottom:16px;width:min(360px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:auto;display:grid;gap:10px';
document.body.append(box);
const shown=new Map();
const el=(tag,text,css)=>{const e=document.createElement(tag);e.textContent=text;e.style.cssText=css;return e};
function toast(m,csrf){
  const t=el('div','','position:relative;padding:14px 44px 14px 16px;border-radius:12px;background:#fff;color:#172235;border-left:4px solid #d8b46a;box-shadow:0 12px 36px #0007;font:14px/1.5 system-ui,sans-serif');
  const text=m.body.length>200?m.body.slice(0,200)+'…':m.body;
  const open=el('button','Открыть переписку','border:0;background:none;padding:6px 0 0;color:#8a6526;font:600 14px system-ui,sans-serif;cursor:pointer');
  const close=el('button','×','position:absolute;top:6px;right:8px;border:0;background:none;color:#667085;font-size:22px;cursor:pointer');
  close.setAttribute('aria-label','Закрыть уведомление');
  t.append(el('b',`Ответ адвоката · заявка №${m.lead_id}`,'display:block'),el('div',text,'white-space:pre-wrap;overflow-wrap:anywhere'),open,close);
  const seen=()=>{t.remove();return fetch('/api/seen',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:m.id,csrf}),keepalive:true}).catch(()=>{})};
  close.onclick=seen;
  open.onclick=()=>{seen();if(window.openLead)window.openLead(m.lead_id);else location.href=`/account?lead=${m.lead_id}`};
  shown.set(m.id,t);box.append(t);
}
async function check(){
  try{
    const me=await(await fetch('/api/me')).json();
    if(!me.authenticated||me.admin){box.replaceChildren();shown.clear();return}
    const r=await fetch('/api/client');if(!r.ok)return;
    (await r.json()).messages.filter(m=>m.sender==='admin'&&!m.seen&&!shown.has(m.id)).forEach(m=>toast(m,me.csrf));
  }catch(e){}
}
window.checkReplies=check;
check();setInterval(check,12000);
})();
