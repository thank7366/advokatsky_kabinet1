import os, re, json, time, hmac, hashlib, secrets, sqlite3, threading, base64, uuid, logging, shutil, subprocess
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse
from pathlib import Path
import antivirus as av

ROOT=Path(__file__).resolve().parent
DATA=Path(os.getenv('DATA_DIR','/data' if os.getenv('RAILWAY_ENVIRONMENT') else str(ROOT/'data')))
DATA.mkdir(parents=True,exist_ok=True)
DB=DATA/'cabinet.sqlite3'
UPLOADS=DATA/'uploads'
UPLOADS.mkdir(parents=True,exist_ok=True)
MAX_UPLOAD=50*1024*1024
ALLOWED_MEDIA={'image/jpeg':'.jpg','image/png':'.png','image/gif':'.gif','image/webp':'.webp','image/heic':'.heic','video/mp4':'.mp4','video/webm':'.webm','video/quicktime':'.mov'}
ADMIN_PASSWORD=os.getenv('ADMIN_PASSWORD','')
if os.getenv('RAILWAY_ENVIRONMENT') and len(ADMIN_PASSWORD)<12:
    raise SystemExit('Set ADMIN_PASSWORD in Railway Variables (at least 12 characters).')
SESSIONS={}; LOCK=threading.RLock(); RATE_CLEAN_AT=0
LOGGER=logging.getLogger('cabinet')
if not LOGGER.handlers:
    handler=logging.StreamHandler()
    handler.setFormatter(logging.Formatter('%(asctime)s %(levelname)s %(message)s'))
    LOGGER.addHandler(handler)
LOGGER.setLevel(logging.INFO if os.getenv('RAILWAY_ENVIRONMENT') else logging.WARNING)
LOGGER.propagate=False

def conn():
    c=sqlite3.connect(DB,timeout=20); c.row_factory=sqlite3.Row; c.execute('PRAGMA foreign_keys=ON'); c.execute('PRAGMA busy_timeout=20000'); return c
with conn() as c:
    c.executescript('''CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, contact TEXT NOT NULL, email TEXT NOT NULL UNIQUE, salt BLOB NOT NULL, pw BLOB NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS leads(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),topic TEXT NOT NULL,message TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'Новая',created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS status_history(id INTEGER PRIMARY KEY,lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,old_status TEXT,new_status TEXT NOT NULL,changed_by TEXT NOT NULL,created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY,lead_id INTEGER NOT NULL REFERENCES leads(id),sender TEXT NOT NULL,body TEXT NOT NULL,created INTEGER NOT NULL,seen INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER,admin INTEGER NOT NULL DEFAULT 0,csrf TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS attachments(id TEXT PRIMARY KEY,message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,filename TEXT NOT NULL,mime TEXT NOT NULL,path TEXT NOT NULL,size INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS rate_limits(key TEXT PRIMARY KEY,hits TEXT NOT NULL,updated INTEGER NOT NULL);''')
av.init_db(DB)

def pw_hash(password,salt): return hashlib.scrypt(password.encode(),salt=salt,n=2**14,r=8,p=1,dklen=32)
def make_access_code():
    alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    raw=''.join(secrets.choice(alphabet) for _ in range(24))
    return '-'.join(raw[i:i+4] for i in range(0,len(raw),4))
def clean(s,n): return str(s or '').strip()[:n]
def parse_positive_id(value):
    if isinstance(value,bool):
        return None
    if isinstance(value,int):
        result=value
    elif isinstance(value,str) and re.fullmatch(r"[1-9][0-9]*",value.strip()):
        try:
            result=int(value.strip())
        except (ValueError, OverflowError):
            return None
    else:
        return None
    return result if result>0 else None

def rate_ok(key,limit=8,period=300):
    # Persist counters in SQLite so limits survive restarts and are shared by workers using the same volume.
    global RATE_CLEAN_AT
    now=int(time.time()); digest=hashlib.sha256(str(key).encode()).hexdigest()
    try:
        with conn() as c:
            c.execute('BEGIN IMMEDIATE')
            row=c.execute('SELECT hits FROM rate_limits WHERE key=?',(digest,)).fetchone()
            try:
                stored=json.loads(row['hits']) if row else []
            except (TypeError, ValueError):
                stored=[]
            hits=[]
            if isinstance(stored,list):
                for value in stored:
                    if isinstance(value,bool):
                        continue
                    try:
                        timestamp=int(value)
                    except (TypeError, ValueError, OverflowError):
                        continue
                    if 0<timestamp<=now and now-timestamp<period:
                        hits.append(timestamp)
            if len(hits)>=limit:
                c.execute('UPDATE rate_limits SET hits=?,updated=? WHERE key=?',(json.dumps(hits),now,digest)); return False
            hits.append(now)
            c.execute('INSERT INTO rate_limits(key,hits,updated) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET hits=excluded.hits,updated=excluded.updated',(digest,json.dumps(hits),now))
            if now-RATE_CLEAN_AT>300:
                c.execute('DELETE FROM rate_limits WHERE updated<?',(now-86400,)); RATE_CLEAN_AT=now
            return True
    except sqlite3.Error:
        # Fail closed if the limiter database is unavailable.
        return False

class H(BaseHTTPRequestHandler):
    server_version='CabinetServer'
    def log_message(self,format,*args):
        # Keep access logs useful without recording request bodies, cookies or credentials.
        LOGGER.info('%s - %s',self.client_address[0],format % args)
    def reply(self,status,obj,ctype='application/json; charset=utf-8',cookie=None):
        b=obj if isinstance(obj,bytes) else json.dumps(obj,ensure_ascii=False).encode()
        self.send_response(status); self.send_header('Content-Type',ctype); self.send_header('Content-Length',str(len(b)))
        self.send_header('X-Content-Type-Options','nosniff'); self.send_header('X-Frame-Options','DENY'); self.send_header('Referrer-Policy','same-origin'); self.send_header('Permissions-Policy','camera=(), microphone=(), geolocation=()'); self.send_header('X-Permitted-Cross-Domain-Policies','none'); self.send_header('Cross-Origin-Resource-Policy','same-origin'); self.send_header('Cross-Origin-Opener-Policy','same-origin'); self.send_header('Cache-Control','no-store')
        if self.headers.get('X-Forwarded-Proto')=='https' or os.getenv('RAILWAY_ENVIRONMENT'): self.send_header('Strict-Transport-Security','max-age=31536000; includeSubDomains')
        home=urlparse(self.path).path=='/'
        styles=' https://fonts.googleapis.com' if home else ''
        scripts=' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net' if home else ''
        fonts="font-src 'self' https://fonts.gstatic.com; " if home else ''
        self.send_header('Content-Security-Policy',f"default-src 'self'; object-src 'none'; frame-src 'none'; img-src 'self' data:; media-src 'self' blob:; {fonts}style-src 'self' 'unsafe-inline'{styles}; script-src 'self' 'unsafe-inline'{scripts}; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
        if cookie: self.send_header('Set-Cookie',cookie)
        self.end_headers(); self.wfile.write(b)
    def setup(self):
        super().setup()
        self.connection.settimeout(15)
    def body(self):
        if self.headers.get('Transfer-Encoding'): raise ValueError('Transfer-Encoding не поддерживается')
        raw_length=self.headers.get('Content-Length','0')
        if not raw_length.isdigit(): raise ValueError('Некорректный размер запроса')
        n=int(raw_length)
        limit=72*1024*1024 if urlparse(self.path).path=='/api/messages' else 20000
        if n>limit: raise ValueError('Запрос слишком большой')
        if n and 'application/json' not in self.headers.get('Content-Type','').lower(): raise ValueError('Ожидался JSON')
        data=json.loads(self.rfile.read(n) or b'{}')
        if not isinstance(data,dict): raise ValueError('Ожидался JSON-объект')
        return data
    def session(self):
        token=''
        for part in self.headers.get('Cookie','').split(';'):
            if part.strip().startswith('cabinet_session='): token=part.strip().split('=',1)[1]
        if not token:return None
        with LOCK:
            cached=SESSIONS.get(token)
            if cached and cached['expires']>time.time():return cached
            SESSIONS.pop(token,None)
        with conn() as c:
            row=c.execute('SELECT user_id,admin,csrf,expires FROM sessions WHERE token=?',(token,)).fetchone()
        if not row or row['expires']<=int(time.time()):
            with conn() as c:c.execute('DELETE FROM sessions WHERE token=?',(token,))
            return None
        data={'user_id':row['user_id'],'admin':bool(row['admin']),'csrf':row['csrf'],'expires':row['expires']}
        with LOCK:SESSIONS[token]=data
        return data
    def require(self,admin=False):
        s=self.session()
        if not s or (admin and not s['admin']): self.reply(401,{'error':'Требуется вход'}); return None
        return s
    def create_session(self,user_id=None,admin=False,remember=False):
        token=secrets.token_urlsafe(36); csrf=secrets.token_urlsafe(24); lifetime=8*3600 if admin else 86400*(30 if remember else 7); expires=int(time.time()+lifetime); data={'user_id':user_id,'admin':admin,'csrf':csrf,'expires':expires}
        with conn() as c:c.execute('INSERT INTO sessions(token,user_id,admin,csrf,expires) VALUES(?,?,?,?,?)',(token,user_id,int(admin),csrf,expires))
        with LOCK:SESSIONS[token]=data
        secure='; Secure' if self.headers.get('X-Forwarded-Proto')=='https' or os.getenv('RAILWAY_ENVIRONMENT') else ''
        return data, f'cabinet_session={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age={lifetime}{secure}'
    def check_csrf(self,s,d):
        origin=self.headers.get('Origin')
        if origin and urlparse(origin).netloc.lower()!=self.headers.get('Host','').lower():
            self.reply(403,{'error':'Запрос с другого сайта запрещён'}); return False
        if self.headers.get('Sec-Fetch-Site','').lower()=='cross-site':
            self.reply(403,{'error':'Межсайтовый запрос запрещён'}); return False
        if not hmac.compare_digest(str(d.get('csrf','')),s['csrf']): self.reply(403,{'error':'Обновите страницу и повторите действие'}); return False
        return True
    def do_GET(self):
        path=urlparse(self.path).path
        if path.startswith('/api/'):
            cap,period=(120,60) if path=='/api/attachment' else (60,60)
            if not rate_ok('get:'+self.client_address[0]+':'+path,limit=cap,period=period):return self.reply(429,{'error':'Слишком много запросов. Попробуйте позже.'})
        files={'/':'index.html','/account':'account.html','/admin':'admin.html','/account.html':'account.html','/admin.html':'admin.html','/client.js':'client.js','/admin.js':'admin.js','/ui-effects.js':'ui-effects.js'}
        if path in files:
            f=ROOT/files[path]
            return self.reply(200,f.read_bytes(),'text/html; charset=utf-8' if f.suffix=='.html' else 'text/javascript; charset=utf-8')
        if path=='/api/attachment':
            s=self.require()
            if not s:return
            from urllib.parse import parse_qs, quote
            aid=parse_qs(urlparse(self.path).query).get('id',[''])[0]
            with conn() as c:
                row=c.execute('SELECT a.*,l.user_id FROM attachments a JOIN messages m ON m.id=a.message_id JOIN leads l ON l.id=m.lead_id WHERE a.id=?',(aid,)).fetchone()
            if not row or (not s['admin'] and row['user_id']!=s['user_id']):return self.reply(404,{'error':'Файл не найден'})
            try:data=Path(row['path']).read_bytes()
            except OSError:return self.reply(404,{'error':'Файл недоступен'})
            self.send_response(200);self.send_header('Content-Type',row['mime']);self.send_header('Content-Length',str(len(data)));self.send_header('X-Content-Type-Options','nosniff');self.send_header('X-Frame-Options','DENY');self.send_header('Content-Security-Policy',"default-src 'none'; sandbox");self.send_header('Content-Disposition',"inline; filename*=UTF-8''"+quote(row['filename']));self.send_header('Cache-Control','private, no-store');self.end_headers();self.wfile.write(data);return
        if path=='/api/me':
            s=self.session()
            if not s:return self.reply(200,{'authenticated':False})
            if s['admin']:return self.reply(200,{'authenticated':True,'admin':True,'csrf':s['csrf']})
            with conn() as c:u=c.execute('SELECT id,name,email,contact FROM users WHERE id=?',(s['user_id'],)).fetchone()
            return self.reply(200,{'authenticated':bool(u),'admin':False,'csrf':s['csrf'],'user':dict(u) if u else None})
        if path=='/api/client':
            s=self.require();
            if not s:return
            with conn() as c:
                leads=c.execute('SELECT id,topic,message,status,created FROM leads WHERE user_id=? ORDER BY id DESC',(s['user_id'],)).fetchall()
                history=c.execute('SELECT h.lead_id,h.old_status,h.new_status,h.changed_by,h.created FROM status_history h JOIN leads l ON l.id=h.lead_id WHERE l.user_id=? ORDER BY h.id',(s['user_id'],)).fetchall()
                msgs=c.execute('SELECT m.id,m.lead_id,m.sender,m.body,m.created,m.seen,a.id AS attachment_id,a.filename AS attachment_name,a.mime AS attachment_mime,a.size AS attachment_size FROM messages m JOIN leads l ON l.id=m.lead_id LEFT JOIN attachments a ON a.message_id=m.id WHERE l.user_id=? ORDER BY m.id',(s['user_id'],)).fetchall()
            return self.reply(200,{'leads':[dict(x) for x in leads],'messages':[dict(x) for x in msgs],'history':[dict(x) for x in history]})
        if path=='/api/admin/data':
            s=self.require(True)
            if not s:return
            with conn() as c:
                rows=c.execute('SELECT l.id,l.topic,l.message,l.status,l.created,u.name,u.email,u.contact FROM leads l JOIN users u ON u.id=l.user_id ORDER BY l.id DESC').fetchall()
                msgs=c.execute('SELECT m.*,a.id AS attachment_id,a.filename AS attachment_name,a.mime AS attachment_mime,a.size AS attachment_size FROM messages m LEFT JOIN attachments a ON a.message_id=m.id ORDER BY m.id').fetchall()
                history=c.execute('SELECT lead_id,old_status,new_status,changed_by,created FROM status_history ORDER BY id').fetchall()
            return self.reply(200,{'leads':[dict(x) for x in rows],'messages':[dict(x) for x in msgs],'history':[dict(x) for x in history]})
        if path=='/api/admin/antivirus':
            s=self.require(True)
            if not s:return
            av.init_db(DB)
            with av.connect(DB) as c:
                runs=[dict(x) for x in c.execute('SELECT id,mode,status,progress,total,findings,started,finished,engine FROM av_runs ORDER BY started DESC LIMIT 20')]
                findings=[dict(x) for x in c.execute("SELECT id,run_id,file_path,reason,severity,snippet,status,created FROM av_findings WHERE status!='false_positive' ORDER BY created DESC LIMIT 150")]
                counts={x['severity']:x['n'] for x in c.execute("SELECT severity,COUNT(*) n FROM av_findings WHERE status='open' GROUP BY severity")}
            settings={x['key']:x['value'] for x in c.execute("SELECT key,value FROM av_settings WHERE key IN ('schedule_hours','next_run','alert_email')")}
            return self.reply(200,{'runs':runs,'findings':findings,'counts':counts,'settings':settings,'alert_email_configured':bool(settings.get('alert_email') and os.getenv('SMTP_HOST')),'engines':{'clamav':bool(shutil.which('clamscan')),'yara':bool(shutil.which('yara') and (ROOT/'security'/'rules.yar').is_file()),'pip_audit':bool(shutil.which('pip-audit'))}})
        return self.reply(404,{'error':'Не найдено'})
    def do_POST(self):
        path=urlparse(self.path).path
        try:d=self.body()
        except Exception:return self.reply(400,{'error':'Некорректный запрос'})
        ip=self.client_address[0]
        if path in ('/api/register','/api/login','/api/admin/login') and not rate_ok('auth-ip:'+ip,limit=8,period=300):return self.reply(429,{'error':'Слишком много попыток входа. Попробуйте через 5 минут.'})
        limits={'/api/leads':(5,600),'/api/messages':(15,60),'/api/access-key':(3,3600),'/api/admin/reply':(60,60),'/api/admin/seen':(120,60),'/api/logout':(20,60)}
        if path in limits:
            cap,period=limits[path]
            if not rate_ok('api:'+ip+':'+path,limit=cap,period=period):return self.reply(429,{'error':'Слишком много запросов. Попробуйте позже.'})
        if path=='/api/register':
            name=clean(d.get('name'),100);contact=clean(d.get('contact'),120);email=clean(d.get('email'),190).lower()
            if len(name)<2 or len(contact)<3 or not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',email):return self.reply(400,{'error':'Проверьте имя, контакт и email.'})
            access_code=make_access_code();salt=secrets.token_bytes(16);digest=pw_hash(access_code,salt)
            try:
                with conn() as c:c.execute('INSERT INTO users(name,contact,email,salt,pw,created) VALUES(?,?,?,?,?,?)',(name,contact,email,salt,digest,int(time.time())));uid=c.execute('SELECT last_insert_rowid()').fetchone()[0]
            except sqlite3.IntegrityError:return self.reply(409,{'error':'Аккаунт с таким email уже существует.'})
            s,cookie=self.create_session(uid,remember=bool(d.get('remember')));return self.reply(200,{'ok':True,'csrf':s['csrf'],'access_code':access_code},cookie=cookie)
        if path=='/api/login':
            email=clean(d.get('email'),190).lower();password=str(d.get('credential',d.get('password','')))
            # Access keys are case-insensitive and tolerate spaces or missing group separators.
            compact=re.sub(r'[\s-]+','',password).upper()
            if re.fullmatch(r'[A-HJ-NP-Z2-9]{24}',compact):password='-'.join(compact[i:i+4] for i in range(0,24,4))
            if not rate_ok('login-email:'+hashlib.sha256(email.encode()).hexdigest(),limit=8,period=900):return self.reply(429,{'error':'Слишком много попыток для этого email. Попробуйте позже.'})
            with conn() as c:u=c.execute('SELECT * FROM users WHERE email=?',(email,)).fetchone()
            if not u or not hmac.compare_digest(pw_hash(password,u['salt']),u['pw']):return self.reply(401,{'error':'Неверный email или ключ доступа.'})
            s,cookie=self.create_session(u['id'],remember=bool(d.get('remember')));return self.reply(200,{'ok':True,'csrf':s['csrf']},cookie=cookie)
        if path=='/api/access-key':
            s=self.require()
            if not s:return
            if s['admin'] or not self.check_csrf(s,d):return
            access_code=make_access_code();salt=secrets.token_bytes(16);digest=pw_hash(access_code,salt)
            with conn() as c:c.execute('UPDATE users SET salt=?,pw=? WHERE id=?',(salt,digest,s['user_id']))
            return self.reply(200,{'ok':True,'access_code':access_code})
        if path=='/api/admin/login':
            if not ADMIN_PASSWORD:return self.reply(503,{'error':'Администраторский пароль не настроен в переменных сервера.'})
            if not hmac.compare_digest(str(d.get('password','')),ADMIN_PASSWORD):return self.reply(401,{'error':'Неверный пароль.'})
            s,cookie=self.create_session(admin=True);return self.reply(200,{'ok':True,'csrf':s['csrf']},cookie=cookie)
        if path=='/api/logout':
            s=self.session()
            if s and not self.check_csrf(s,d):return
            token=''
            for p in self.headers.get('Cookie','').split(';'):
                if p.strip().startswith('cabinet_session='):token=p.strip().split('=',1)[1]
            with LOCK:SESSIONS.pop(token,None)
            with conn() as c:c.execute('DELETE FROM sessions WHERE token=?',(token,))
            secure='; Secure' if self.headers.get('X-Forwarded-Proto')=='https' or os.getenv('RAILWAY_ENVIRONMENT') else ''
            return self.reply(200,{'ok':True},cookie='cabinet_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'+secure)
        if path=='/api/leads':
            s=self.session()
            topic=clean(d.get('topic'),100);message=clean(d.get('message'),4000)
            if not topic or len(message)<5:return self.reply(400,{'error':'Укажите тему и опишите вопрос (минимум 5 символов).'})
            if s and not s['admin']:
                if not self.check_csrf(s,d):return
                user_id=s['user_id']
            else:
                name=clean(d.get('name'),100);contact=clean(d.get('contact'),120)
                if len(name)<2 or len(contact)<5:return self.reply(400,{'error':'Укажите имя и контакт для ответа (минимум 5 символов).'})
                # Anonymous requests use an inaccessible internal account to preserve existing lead relations.
                guest_email='request-'+uuid.uuid4().hex+'@guest.invalid'
                salt=secrets.token_bytes(16);digest=pw_hash(secrets.token_urlsafe(32),salt)
                with conn() as c:
                    c.execute('INSERT INTO users(name,contact,email,salt,pw,created) VALUES(?,?,?,?,?,?)',(name,contact,guest_email,salt,digest,int(time.time())))
                    user_id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                message='Имя: '+name+'\nКонтакт: '+contact+'\n\n'+message
            with conn() as c:
                now=int(time.time());c.execute('INSERT INTO leads(user_id,topic,message,created) VALUES(?,?,?,?)',(user_id,topic,message,now));lead_id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                c.execute("INSERT INTO status_history(lead_id,old_status,new_status,changed_by,created) VALUES(?,NULL,'Новая','system',?)",(lead_id,now))
            return self.reply(200,{'ok':True,'lead_id':lead_id})
        if path=='/api/messages':
            s=self.require();
            if not s:return
            if not self.check_csrf(s,d):return
            body=clean(d.get('body'),4000);lead=parse_positive_id(d.get('lead_id'));upload=d.get('attachment')
            if lead is None:return self.reply(400,{'error':'Некорректная заявка'})
            if upload is not None and not isinstance(upload,dict):return self.reply(400,{'error':'Некорректный файл'})
            if not body and not upload:return self.reply(400,{'error':'Напишите сообщение или прикрепите файл'})
            file_data=None;filename='';mime=''
            if upload:
                try:
                    mime=str(upload.get('mime','')).lower();filename=clean(upload.get('name'),'180');raw=str(upload.get('data',''))
                    if mime not in ALLOWED_MEDIA or not filename or not raw.startswith('data:'+mime+';base64,'):return self.reply(400,{'error':'Поддерживаются только фото и видео'})
                    encoded=raw.split(',',1)[1]
                    if len(encoded)>((MAX_UPLOAD+2)//3)*4+8:return self.reply(413,{'error':'Файл больше 50 МБ'})
                    file_data=base64.b64decode(encoded,validate=True)
                    if len(file_data)>MAX_UPLOAD:return self.reply(413,{'error':'Файл больше 50 МБ'})
                    if mime=='image/jpeg' and not file_data.startswith(b'\xff\xd8\xff'):raise ValueError()
                    if mime=='image/png' and not file_data.startswith(b'\x89PNG\r\n\x1a\n'):raise ValueError()
                    if mime=='image/gif' and not file_data.startswith((b'GIF87a',b'GIF89a')):raise ValueError()
                    if mime=='image/webp' and not (file_data.startswith(b'RIFF') and file_data[8:12]==b'WEBP'):raise ValueError()
                    if mime=='video/mp4' and b'ftyp' not in file_data[:16]:raise ValueError()
                except Exception:return self.reply(400,{'error':'Файл повреждён, имеет неподдерживаемый формат или не прошёл проверку. Попробуйте JPG, PNG, GIF, WEBP, HEIC, MP4, WEBM или MOV до 50 МБ.'})
            with conn() as c:
                own=c.execute('SELECT id FROM leads WHERE id=? AND user_id=?',(lead,s['user_id'])).fetchone()
                if not own:return self.reply(404,{'error':'Заявка не найдена'})
                c.execute("INSERT INTO messages(lead_id,sender,body,created) VALUES(?,'client',?,?)",(lead,body,int(time.time())))
                mid=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                if file_data is not None:
                    aid=uuid.uuid4().hex;stored=UPLOADS/(aid+ALLOWED_MEDIA[mime]);stored.write_bytes(file_data)
                    c.execute('INSERT INTO attachments(id,message_id,filename,mime,path,size) VALUES(?,?,?,?,?,?)',(aid,mid,filename,mime,str(stored),len(file_data)))
            return self.reply(200,{'ok':True})
        if path=='/api/admin/scan-attachment':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            aid=clean(d.get('attachment_id'),64)
            if not re.fullmatch(r'[a-f0-9]{32}',aid):return self.reply(400,{'error':'Некорректное вложение'})
            with conn() as c:
                row=c.execute('SELECT a.path,a.filename,a.size FROM attachments a JOIN messages m ON m.id=a.message_id JOIN leads l ON l.id=m.lead_id WHERE a.id=?',(aid,)).fetchone()
            if not row:return self.reply(404,{'error':'Вложение не найдено'})
            scanner=shutil.which('clamscan')
            if not scanner:return self.reply(503,{'ok':False,'status':'unavailable','engine':'ClamAV','message':'Антивирусный движок ClamAV не установлен на сервере. Файл не объявлен безопасным.'})
            try:
                result=subprocess.run([scanner,'--no-summary','--infected',row['path']],capture_output=True,text=True,timeout=45,check=False)
            except subprocess.TimeoutExpired:return self.reply(503,{'ok':False,'status':'timeout','engine':'ClamAV','message':'Проверка превысила лимит времени. Повторите позже.'})
            if result.returncode==1:return self.reply(200,{'ok':True,'status':'infected','engine':'ClamAV','message':'Обнаружена угроза. Не скачивайте и не открывайте файл.'})
            if result.returncode==0:return self.reply(200,{'ok':True,'status':'clean','engine':'ClamAV','message':'ClamAV не обнаружил известных угроз в этом файле.'})
            return self.reply(503,{'ok':False,'status':'error','engine':'ClamAV','message':'Антивирус не смог завершить проверку. Файл не объявлен безопасным.'})
        if path=='/api/admin/seen':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            lead=parse_positive_id(d.get('lead_id'))
            if lead is None:return self.reply(400,{'error':'Некорректная заявка'})
            with conn() as c:
                if not c.execute('SELECT id FROM leads WHERE id=?',(lead,)).fetchone():return self.reply(404,{'error':'Заявка не найдена'})
                c.execute("UPDATE messages SET seen=1 WHERE lead_id=? AND sender='client' AND seen=0",(lead,))
            return self.reply(200,{'ok':True})
        if path=='/api/admin/reply':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            try:lead=int(d.get('lead_id',0))
            except:return self.reply(400,{'error':'Некорректная заявка'})
            body=clean(d.get('body'),4000);status=clean(d.get('status','В работе'),40)
            if status not in ('В работе','Ожидает клиента','Завершена'):return self.reply(400,{'error':'Недопустимый статус заявки'})
            if not body:return self.reply(400,{'error':'Введите ответ'})
            with conn() as c:
                if not c.execute('SELECT id FROM leads WHERE id=?',(lead,)).fetchone():return self.reply(404,{'error':'Заявка не найдена'})
                now=int(time.time());current=c.execute('SELECT status FROM leads WHERE id=?',(lead,)).fetchone()['status']
                c.execute("INSERT INTO messages(lead_id,sender,body,created) VALUES(?,'admin',?,?)",(lead,body,now))
                if current!=status:c.execute('INSERT INTO status_history(lead_id,old_status,new_status,changed_by,created) VALUES(?,?,?,?,?)',(lead,current,status,'admin',now))
                c.execute('UPDATE leads SET status=? WHERE id=?',(status,lead))
            return self.reply(200,{'ok':True})
        if path=='/api/admin/antivirus/start':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            mode=clean(d.get('mode'),'10')
            try:
                run_id=av.start_scan(DB,ROOT,DATA,UPLOADS,mode)
            except ValueError as exc:
                return self.reply(400,{'error':str(exc)})
            LOGGER.info('Antivirus scan started: %s (%s)',run_id,mode)
            return self.reply(202,{'ok':True,'run_id':run_id,'message':'Проверка запущена в фоновом режиме.'})
        if path=='/api/admin/antivirus/settings':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            try:hours=int(d.get('interval_hours',0))
            except (TypeError,ValueError):return self.reply(400,{'error':'Некорректный интервал'})
            if hours not in (0,6,12,24,48,168):return self.reply(400,{'error':'Выберите интервал из списка'})
            email=clean(d.get('email'),'190').lower()
            if email and not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',email):return self.reply(400,{'error':'Некорректный email'})
            with av.connect(DB) as c:
                c.execute("INSERT OR REPLACE INTO av_settings(key,value) VALUES('schedule_hours',?)",(str(hours),))
                c.execute("INSERT OR REPLACE INTO av_settings(key,value) VALUES('next_run',?)",(str(int(time.time()+hours*3600) if hours else 0),))
                c.execute("INSERT OR REPLACE INTO av_settings(key,value) VALUES('alert_email',?)",(email,))
            return self.reply(200,{'ok':True,'message':'Расписание сохранено. Для email-уведомлений также нужны SMTP-переменные Railway.'})
        if path=='/api/admin/antivirus/action':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            action_name=clean(d.get('action'),'32')
            finding_id=clean(d.get('finding_id'),'32')
            try:
                av.action(DB,finding_id,action_name,DATA/'quarantine','main-admin')
            except (ValueError,LookupError,FileExistsError) as exc:
                return self.reply(400,{'error':str(exc)})
            LOGGER.info('Antivirus action %s on finding %s by main admin',action_name,finding_id)
            return self.reply(200,{'ok':True,'message':'Действие записано в журнал.'})
        return self.reply(404,{'error':'Не найдено'})

if __name__=='__main__':
    av.start_scheduler(DB,ROOT,DATA,UPLOADS)
    ThreadingHTTPServer(('0.0.0.0',int(os.getenv('PORT','8000'))),H).serve_forever()
