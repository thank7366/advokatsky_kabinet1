#!/usr/bin/env python3
# Только стандартная библиотека Python 3.9+
import os,sys,html,json,time,re,hmac,sqlite3,hashlib,secrets,getpass,threading,datetime as dt,urllib.request
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from urllib.parse import urlparse,parse_qs
ROOT=os.path.dirname(os.path.abspath(__file__))
# На Railway заявки и копии лежат на постоянном диске
DATA=os.getenv('RAILWAY_VOLUME_MOUNT_PATH') or ROOT;DB=DATA+'/data.db'
RAILWAY=bool(os.getenv('RAILWAY_ENVIRONMENT_ID'))
FILES={'/':'index.html','/site.js':'site.js','/admin':'admin.html','/admin.js':'admin.js','/robots.txt':'robots.txt','/sitemap.xml':'sitemap.xml'}
SESS,HITS,LOCK={},{},threading.Lock()
def q(sql,*a):
    c=sqlite3.connect(DB,timeout=10);c.row_factory=sqlite3.Row
    try:
        with c: return [dict(r) for r in c.execute(sql,a)]
    finally: c.close()
def get(k,d=''): r=q('select v from cfg where k=?',k);return r[0]['v'] if r else d
def put(k,v): q('insert or replace into cfg values(?,?)',k,v)
def log(t): q('insert into log values(?,?)',dt.datetime.now().isoformat(' ','seconds'),t)
def digest(code,salt): return hashlib.scrypt(code.encode(),salt=bytes.fromhex(salt),n=2**14,r=8,p=1).hex()
def set_code(code):
    if len(code)<10: sys.exit('Пароль: минимум 10 символов')
    salt=secrets.token_hex(16);put('code',salt+':'+digest(code,salt))
def limited(key,n,sec,add=True):
    with LOCK:
        h=HITS[key]=[t for t in HITS.get(key,[]) if t>time.time()-sec]
        if len(h)>=n: return True
        if add: h.append(time.time())
    return False
ST=['новая','просмотрена','в работе','ожидает ответа','завершена','архивная']
def site(): return json.loads(get('site','{}'))
def num(r): r['num']=f"АК-{r['created'][:4]}-{r['id']:04}";return r
class H(BaseHTTPRequestHandler):
    server_version='web';sys_version=''
    def log_message(self,*a): pass
    def ip(self):
        if RAILWAY and self.headers.get('X-Real-IP'): return self.headers['X-Real-IP'].strip()
        f=self.headers.get('X-Forwarded-For')
        return f.split(',')[-1].strip() if f and os.getenv('TRUST_PROXY') else self.client_address[0]
    def send(self,code,body,kind='application/json',cookie=None):
        if not isinstance(body,bytes): body=json.dumps(body,ensure_ascii=False).encode()
        self.send_response(code)
        for k,v in {'Content-Type':kind+'; charset=utf-8','Content-Length':str(len(body)),'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'same-origin','Strict-Transport-Security':'max-age=31536000','Cache-Control':'no-store','Set-Cookie':cookie}.items():
            if v: self.send_header(k,v)
        if self.path.startswith('/admin'): self.send_header('Content-Security-Policy',"default-src 'none';script-src 'self';connect-src 'self';img-src data:;style-src 'unsafe-inline';frame-ancestors 'none'")
        else: self.send_header('Content-Security-Policy',"frame-ancestors 'none'")
        self.end_headers();self.wfile.write(body)
    def session(self):
        m=re.search(r'sid=([\w-]+)',self.headers.get('Cookie',''));s=SESS.get(m[1]) if m else None
        if s and time.time()-s[1]<900: return s
    def do_GET(self):
        u=urlparse(self.path)
        if u.path in FILES and os.path.isfile(f'{ROOT}/{FILES[u.path]}'):
            f=FILES[u.path];data=open(f'{ROOT}/{f}','rb').read()
            if u.path=='/':
                q('insert into visits values(?,1) on conflict(day) do update set n=n+1',str(dt.date.today()));s=site();t=data.decode()
                if s.get('seoTitle'): t=re.sub(r'<title>.*?</title>',lambda m:'<title>'+html.escape(s['seoTitle'])+'</title>',t,count=1)
                if s.get('seoDesc'): t=re.sub(r'(<meta name="description" content=")[^"]*',lambda m:m[1]+html.escape(s['seoDesc']),t,count=1)
                data=t.encode()
            return self.send(200,data,{'js':'text/javascript','html':'text/html','xml':'application/xml'}.get(f.split('.')[-1],'text/plain'))
        if u.path=='/api/site': return self.send(200,site())
        if u.path=='/api/admin':
            s=self.session()
            if not s: return self.send(401,{'error':'Войдите'})
            if 'poll' not in u.query: s[1]=time.time()
            return self.send(200,{'csrf':s[0],'site':site(),'leads':[num(r) for r in q('select * from leads order by id desc limit 2000')],'events':q('select * from events order by rowid desc limit 3000'),'log':q('select * from log order by rowid desc limit 100'),'visits':q('select * from visits order by day desc limit 30')})
        self.send(404,{'error':'Не найдено'})
    def do_POST(self):
        try:
            p=self.path;n=int(self.headers.get('Content-Length',0));o=self.headers.get('Origin');s=self.session()
            if not 0<n<=(900000 if p=='/api/site' and s else 20000) or self.headers.get('Content-Type')!='application/json' or (o and urlparse(o).netloc!=self.headers.get('Host')): return self.send(400,{'error':'Неверный запрос'})
            d=json.loads(self.rfile.read(n));v=lambda k,m=100:str(d.get(k,'')).strip()[:m];ip=self.ip();now=dt.datetime.now().isoformat(' ','minutes')
            if p=='/api/leads':
                if limited('lead'+ip,5,3600): return self.send(429,{'error':'Слишком много заявок. Позвоните нам.'})
                if v('website'): return self.send(400,{'error':'Заявка отклонена'})
                if len(v('name'))<2: return self.send(400,{'error':'Укажите ФИО'})
                if not re.fullmatch(r'\+?[\d ()-]{10,20}',v('phone')): return self.send(400,{'error':'Проверьте номер телефона'})
                if v('email') and not re.fullmatch(r'[^@\s]+@[^@\s]+\.\w{2,}',v('email')): return self.send(400,{'error':'Проверьте электронную почту'})
                if len(v('text',3000))<10 or d.get('agree') is not True: return self.send(400,{'error':'Опишите ситуацию и дайте согласие'})
                q("insert into leads(created,name,phone,email,subject,category,text,method,status) values(?,?,?,?,?,?,?,?,'новая')",now,v('name'),v('phone'),v('email'),v('subject'),v('category'),v('text',3000),v('method'))
                r=num(q('select * from leads order by id desc limit 1')[0]);return self.send(201,{'num':r['num']})
            if p=='/api/login':
                if limited(ip,5,900,False) or limited('all',30,900,False): return self.send(429,{'error':'Вход заблокирован на 15 минут'})
                salt,h=get('code').split(':')
                if not hmac.compare_digest(digest(v('password',200),salt),h):
                    limited(ip,5,900);limited('all',30,900);log('Неудачный вход: '+ip);return self.send(401,{'error':'Неверный пароль'})
                t=secrets.token_urlsafe(32);SESS[t]=[secrets.token_urlsafe(24),time.time()];log('Вход: '+ip)
                return self.send(200,{},cookie=f'sid={t}; HttpOnly; Secure; SameSite=Strict; Path=/')
            if not s or not hmac.compare_digest(self.headers.get('X-CSRF','').encode(),s[0].encode()): return self.send(403,{'error':'Нет доступа'})
            s[1]=time.time()
            if p=='/api/update':
                i=int(d['id'])
                if v('status') in ST: q('update leads set status=? where id=?',v('status'),i);q('insert into events values(?,?,?)',i,now,'Статус: '+v('status'))
                if v('note',1000): q('insert into events values(?,?,?)',i,now,'Заметка: '+v('note',1000))
            elif p=='/api/delete': q('delete from leads where id=?',int(d['id']));q('delete from events where lead=?',int(d['id']))
            elif p=='/api/site' and isinstance(d.get('site'),dict): put('site',json.dumps(d['site'],ensure_ascii=False))
            elif p=='/api/password':
                salt,h=get('code').split(':')
                if not hmac.compare_digest(digest(v('old',200),salt),h) or len(v('new',200))<10: return self.send(400,{'error':'Неверный старый пароль или новый короче 10 символов'})
                set_code(v('new',200));SESS.clear()
            elif p=='/api/logout': SESS.clear()
            else: return self.send(400,{'error':'Проверьте данные'})
            log(p[5:]+' '+str(d.get('id','')));self.send(200,{})
        except Exception as e:
            log('Ошибка сервера: '+type(e).__name__);self.send(500,{'error':'Ошибка сервера'})
def backup():
    while True:
        os.makedirs(DATA+'/backups',exist_ok=True)
        a,b=sqlite3.connect(DB),sqlite3.connect(f'{DATA}/backups/{dt.date.today()}.db');a.backup(b);a.close();b.close()
        for f in sorted(os.listdir(DATA+'/backups'))[:-14]: os.remove(DATA+'/backups/'+f)
        time.sleep(86400)
if __name__=='__main__':
    os.umask(0o077)
    for t in ('cfg(k primary key,v)','leads(id integer primary key autoincrement,created,name,phone,email,subject,category,text,method,status)','events(lead,ts,text)','log(ts,text)','visits(day primary key,n)'): q('create table if not exists '+t)
    if 'reset' in sys.argv or not get('code'):
        if not os.getenv('ADMIN_PASSWORD'): sys.exit('Задайте переменную окружения ADMIN_PASSWORD')
        set_code(os.environ['ADMIN_PASSWORD'])
    threading.Thread(target=backup,daemon=True).start()
    ThreadingHTTPServer((os.getenv('HOST','0.0.0.0' if RAILWAY else '127.0.0.1'),int(os.getenv('PORT','8000'))),H).serve_forever()
