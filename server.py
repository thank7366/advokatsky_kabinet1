import os, re, json, time, hmac, hashlib, secrets, sqlite3, threading, base64, uuid, logging, ipaddress, io, zipfile, smtplib
import urllib.request
from email.message import EmailMessage
from contextlib import contextmanager
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse
from pathlib import Path

ROOT=Path(__file__).resolve().parent
DATA=Path(os.getenv('DATA_DIR','/data' if os.getenv('RAILWAY_ENVIRONMENT') else str(ROOT/'data')))
DATA.mkdir(parents=True,exist_ok=True)
DB=DATA/'cabinet.sqlite3'
UPLOADS=DATA/'uploads'
UPLOADS.mkdir(parents=True,exist_ok=True)
BACKUPS=DATA/'backups'
BACKUPS.mkdir(parents=True,exist_ok=True)
MAX_UPLOAD=50*1024*1024
LEAD_STATUSES=('Новая','В работе','Ожидает клиента','Завершена')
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

@contextmanager
def conn():
    # Always close SQLite handles; the built-in connection context manager commits but does not close.
    c=sqlite3.connect(DB,timeout=20)
    try:
        c.row_factory=sqlite3.Row
        c.execute('PRAGMA foreign_keys=ON')
        c.execute('PRAGMA busy_timeout=20000')
        c.execute('PRAGMA synchronous=NORMAL')
        yield c
        c.commit()
    except Exception:
        c.rollback()
        raise
    finally:
        c.close()

with conn() as c:
    c.execute('PRAGMA journal_mode=WAL')
    c.executescript('''CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, contact TEXT NOT NULL, email TEXT NOT NULL UNIQUE, salt BLOB NOT NULL, pw BLOB NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS leads(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),topic TEXT NOT NULL,message TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'Новая',created INTEGER NOT NULL,priority TEXT NOT NULL DEFAULT 'Обычная');
    CREATE TABLE IF NOT EXISTS lead_notes(id INTEGER PRIMARY KEY,lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,admin_label TEXT NOT NULL DEFAULT 'Администратор',body TEXT NOT NULL,created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS status_history(id INTEGER PRIMARY KEY,lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,old_status TEXT,new_status TEXT NOT NULL,changed_by TEXT NOT NULL,created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY,lead_id INTEGER NOT NULL REFERENCES leads(id),sender TEXT NOT NULL,body TEXT NOT NULL,created INTEGER NOT NULL,seen INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER,admin INTEGER NOT NULL DEFAULT 0,csrf TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS admin_elevations(token_hash TEXT PRIMARY KEY,expires INTEGER NOT NULL,created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_admin_elevations_expires ON admin_elevations(expires);
    CREATE TABLE IF NOT EXISTS attachments(id TEXT PRIMARY KEY,message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,filename TEXT NOT NULL,mime TEXT NOT NULL,path TEXT NOT NULL,size INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS rate_limits(key TEXT PRIMARY KEY,hits TEXT NOT NULL,updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS admin_events(id INTEGER PRIMARY KEY, event TEXT NOT NULL, success INTEGER NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS admin_tasks(id INTEGER PRIMARY KEY,title TEXT NOT NULL,details TEXT NOT NULL DEFAULT '',due_at INTEGER,status TEXT NOT NULL DEFAULT 'Открыта',priority TEXT NOT NULL DEFAULT 'Обычная',lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_admin_tasks_due ON admin_tasks(status,due_at);\n    CREATE TABLE IF NOT EXISTS client_finances(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,kind TEXT NOT NULL CHECK(kind IN ('income','expense')),amount_cents INTEGER NOT NULL CHECK(amount_cents>0),description TEXT NOT NULL DEFAULT '',occurred_at INTEGER NOT NULL,created INTEGER NOT NULL);\n    CREATE INDEX IF NOT EXISTS idx_client_finances_date ON client_finances(occurred_at DESC,id DESC);\n    CREATE INDEX IF NOT EXISTS idx_client_finances_user ON client_finances(user_id,occurred_at DESC);\n    CREATE TABLE IF NOT EXISTS consultation_slots(id INTEGER PRIMARY KEY,starts_at INTEGER NOT NULL,duration INTEGER NOT NULL DEFAULT 60,status TEXT NOT NULL DEFAULT 'available',user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,message TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL,updated INTEGER NOT NULL,UNIQUE(starts_at));\n    CREATE INDEX IF NOT EXISTS idx_consultation_slots_status_date ON consultation_slots(status,starts_at);
    CREATE TABLE IF NOT EXISTS client_notes(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,admin_label TEXT NOT NULL,body TEXT NOT NULL,created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS access_recovery_requests(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,email TEXT NOT NULL,contact TEXT NOT NULL,ticket_hash TEXT NOT NULL UNIQUE,message TEXT NOT NULL DEFAULT '',reply TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'Ожидает проверки',created INTEGER NOT NULL,replied INTEGER);
    CREATE TABLE IF NOT EXISTS support_tickets(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,topic TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'Новое',created INTEGER NOT NULL,updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS support_messages(id INTEGER PRIMARY KEY,ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,sender TEXT NOT NULL CHECK(sender IN ('client','admin')),body TEXT NOT NULL,created INTEGER NOT NULL,seen INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS guest_support_tickets(id INTEGER PRIMARY KEY,name TEXT NOT NULL,email TEXT NOT NULL,contact TEXT NOT NULL,topic TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'Новое',access_hash TEXT NOT NULL UNIQUE,created INTEGER NOT NULL,updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS guest_support_messages(id INTEGER PRIMARY KEY,ticket_id INTEGER NOT NULL REFERENCES guest_support_tickets(id) ON DELETE CASCADE,sender TEXT NOT NULL CHECK(sender IN ('client','admin')),body TEXT NOT NULL,created INTEGER NOT NULL,seen INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS idx_guest_support_email ON guest_support_tickets(email,created DESC);
    CREATE INDEX IF NOT EXISTS idx_guest_support_messages_ticket ON guest_support_messages(ticket_id,id);
    CREATE INDEX IF NOT EXISTS idx_access_recovery_status ON access_recovery_requests(status,created DESC);
    CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON support_tickets(user_id,updated DESC);
    CREATE INDEX IF NOT EXISTS idx_support_messages_ticket ON support_messages(ticket_id,id);
    CREATE INDEX IF NOT EXISTS idx_leads_user_created ON leads(user_id,created DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_lead_id ON messages(lead_id,id);
    CREATE INDEX IF NOT EXISTS idx_messages_unread ON messages(sender,seen,lead_id);
    CREATE INDEX IF NOT EXISTS idx_status_history_lead ON status_history(lead_id,id);
    CREATE INDEX IF NOT EXISTS idx_attachments_message ON attachments(message_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires);
    CREATE INDEX IF NOT EXISTS idx_rate_limits_updated ON rate_limits(updated);
    CREATE TABLE IF NOT EXISTS site_state(id INTEGER PRIMARY KEY CHECK(id=1),mode TEXT NOT NULL DEFAULT 'open',reason TEXT NOT NULL DEFAULT '',updated INTEGER NOT NULL);
    INSERT OR IGNORE INTO site_state(id,mode,reason,updated) VALUES(1,'open','',0);''')
    # Additive 2.0 migrations: existing accounts, requests and messages are preserved.
    lead_columns={row['name'] for row in c.execute('PRAGMA table_info(leads)').fetchall()}
    if 'priority' not in lead_columns:c.execute("ALTER TABLE leads ADD COLUMN priority TEXT NOT NULL DEFAULT 'Обычная'")
    c.execute('CREATE INDEX IF NOT EXISTS idx_lead_notes_lead_created ON lead_notes(lead_id,created DESC)')
    # Account moderation fields; safe for existing SQLite databases.
    user_columns={row['name'] for row in c.execute('PRAGMA table_info(users)').fetchall()}
    if 'banned' not in user_columns:c.execute('ALTER TABLE users ADD COLUMN banned INTEGER NOT NULL DEFAULT 0')
    if 'ban_reason' not in user_columns:c.execute('ALTER TABLE users ADD COLUMN ban_reason TEXT NOT NULL DEFAULT ""')
    if 'banned_at' not in user_columns:c.execute('ALTER TABLE users ADD COLUMN banned_at INTEGER')
    if 'archived' not in user_columns:c.execute('ALTER TABLE users ADD COLUMN archived INTEGER NOT NULL DEFAULT 0')
    if 'archived_at' not in user_columns:c.execute('ALTER TABLE users ADD COLUMN archived_at INTEGER')
    if 'archived_reason' not in user_columns:c.execute('ALTER TABLE users ADD COLUMN archived_reason TEXT NOT NULL DEFAULT ""')
    c.execute('''CREATE TABLE IF NOT EXISTS client_events(
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        action TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        admin_label TEXT NOT NULL DEFAULT 'Администратор',
        created INTEGER NOT NULL
    )''')
    c.execute('CREATE INDEX IF NOT EXISTS idx_client_events_user_created ON client_events(user_id,created DESC)')


TELEGRAM_NOTIFY_IDS=('94518771','6386116289')
def send_new_lead_telegram(name,email,contact,topic,message,lead_id):
    token=os.getenv('TELEGRAM_BOT_TOKEN','').strip()
    if not token:
        LOGGER.warning('Telegram notification is not configured; lead #%s remains saved.',lead_id)
        return
    text_msg=(f'🔔 Новая заявка на сайте адвокатского кабинета\\n\\n'
              f'Номер: #{lead_id}\\nТема: {topic}\\n'
              f'Подробности и контакты — в защищённой админ-панели.')
    for chat_id in TELEGRAM_NOTIFY_IDS:
        try:
            body=json.dumps({'chat_id':chat_id,'text':text_msg},ensure_ascii=False).encode('utf-8')
            request=urllib.request.Request(
                f'https://api.telegram.org/bot{token}/sendMessage',
                data=body,
                headers={'Content-Type':'application/json'},
                method='POST')
            with urllib.request.urlopen(request,timeout=15) as response:
                result=json.loads(response.read().decode('utf-8'))
            if not result.get('ok'):
                raise RuntimeError('Telegram API rejected message')
            LOGGER.info('Telegram notification sent for lead #%s.',lead_id)
        except Exception as exc:
            LOGGER.error('Could not send Telegram notification for lead #%s to recipient (%s).',lead_id,type(exc).__name__)


def create_automatic_backup():
    """Create a consistent database + uploads archive and retain the latest seven copies."""
    stamp=time.strftime('%Y%m%d-%H%M%S',time.gmtime())
    target=BACKUPS/('cabinet-'+stamp+'.zip')
    source=sqlite3.connect(DB,timeout=30); snapshot=sqlite3.connect(':memory:')
    try:
        source.backup(snapshot)
        db_bytes=snapshot.serialize()
        rows=snapshot.execute('SELECT id,filename,mime,path,size FROM attachments ORDER BY id').fetchall()
    finally:
        snapshot.close();source.close()
    temp=target.with_suffix('.tmp')
    with zipfile.ZipFile(temp,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=5) as archive:
        archive.writestr('cabinet.sqlite3',db_bytes)
        manifest={'format':'cabinet-backup-v1','created':int(time.time()),'attachments':[]}
        for aid,filename,mime,stored_path,size in rows:
            try:
                fp=Path(stored_path).resolve()
                if not fp.is_relative_to(UPLOADS.resolve()) or not fp.is_file():continue
                name='uploads/'+fp.name
                archive.write(fp,name)
                manifest['attachments'].append({'id':aid,'filename':filename,'mime':mime,'path':name,'size':size})
            except (OSError,ValueError):continue
        archive.writestr('manifest.json',json.dumps(manifest,ensure_ascii=False,indent=2))
    os.replace(temp,target)
    old=sorted(BACKUPS.glob('cabinet-*.zip'),key=lambda p:p.stat().st_mtime,reverse=True)
    for stale in old[7:]:
        try:stale.unlink()
        except OSError:pass
    LOGGER.info('Automatic backup created.')
    return target


def backup_scheduler():
    while True:
        try:create_automatic_backup()
        except Exception as exc:LOGGER.error('Automatic backup failed (%s).',type(exc).__name__)
        time.sleep(86400)


def notify_new_client_message(lead_id):
    token=os.getenv('TELEGRAM_BOT_TOKEN','').strip()
    if not token:return
    message=(f'💬 Новое сообщение клиента\\nЗаявка: #{lead_id}\\n'
             f'Откройте защищённую админ-панель для просмотра.')
    for chat_id in TELEGRAM_NOTIFY_IDS:
        try:
            body=json.dumps({'chat_id':chat_id,'text':message},ensure_ascii=False).encode('utf-8')
            request=urllib.request.Request(f'https://api.telegram.org/bot{token}/sendMessage',data=body,headers={'Content-Type':'application/json'},method='POST')
            with urllib.request.urlopen(request,timeout=15) as response:
                if not json.loads(response.read().decode('utf-8')).get('ok'):raise RuntimeError('Telegram API rejected message')
        except Exception as exc:LOGGER.error('Could not send Telegram message alert (%s).',type(exc).__name__)


def record_admin_event(event,success):
    try:
        with conn() as c:c.execute('INSERT INTO admin_events(event,success,created) VALUES(?,?,?)',(event,int(bool(success)),int(time.time())))
    except sqlite3.Error as exc:LOGGER.error('Could not record admin security event (%s).',type(exc).__name__)


def pw_hash(password,salt): return hashlib.scrypt(password.encode(),salt=salt,n=2**14,r=8,p=1,dklen=32)
def make_access_code():
    alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    raw=''.join(secrets.choice(alphabet) for _ in range(24))
    return '-'.join(raw[i:i+4] for i in range(0,len(raw),4))
def clean(s,n): return str(s or '').strip()[:n]

def current_site_state():
    with conn() as c:
        row=c.execute('SELECT mode,reason,updated FROM site_state WHERE id=1').fetchone()
    return dict(row) if row else {'mode':'open','reason':'','updated':0}

def maintenance_page(state):
    mode=state.get('mode','closed')
    reason=clean(state.get('reason'),500) or ('Проводятся технические работы.' if mode=='maintenance' else 'Доступ временно ограничен администрацией.')
    reason=reason.replace('&','&amp;').replace('<','&lt;').replace('>','&gt;').replace('"','&quot;').replace("'",'&#39;')
    title='Технические работы' if mode=='maintenance' else 'Сайт временно недоступен'
    return ('''<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>'''+title+''' · Адвокатский кабинет</title><style>
    *{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#101316;color:#eef2f6;font:16px/1.6 Inter,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}.notice{width:min(560px,100%);padding:38px 30px;border:1px solid #b9c2cc35;border-radius:8px;background:linear-gradient(145deg,#ffffff0d,#ffffff04);box-shadow:0 24px 70px #0005;text-align:center}.symbol{width:58px;height:58px;margin:0 auto 20px;display:grid;place-items:center;border:1px solid #b9c2cc55;border-radius:50%;font-size:27px;color:#cbd2d9}.eyebrow{margin:0 0 9px;color:#9aa4ae;font-size:11px;letter-spacing:.18em;text-transform:uppercase}h1{margin:0 0 13px;font-size:clamp(23px,5vw,31px);font-weight:450;line-height:1.2}p{margin:0;color:#b9c2cc;overflow-wrap:anywhere}.foot{margin-top:24px;color:#7f8993;font-size:12px}</style></head><body><main class="notice"><div class="symbol" aria-hidden="true">'''+('⚙' if mode=='maintenance' else '🔒')+'''</div><p class="eyebrow">Адвокатский кабинет Летуновского Станислава Эдуардовича</p><h1>'''+title+'''</h1><p>'''+reason+'''</p><p class="foot">Доступ к сайту временно ограничен. Пожалуйста, зайдите позже.</p></main></body></html>''').encode('utf-8')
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
    def client_ip(self):
        # Railway's public HTTP edge overwrites X-Real-IP with the visitor IP.
        # Keep untrusted services out of this Railway environment: private-network
        # callers bypass the edge and can supply their own forwarding headers.
        if os.getenv('RAILWAY_ENVIRONMENT'):
            candidate=self.headers.get('X-Real-IP','').strip()
            try:return str(ipaddress.ip_address(candidate))
            except ValueError:pass
        return self.client_address[0]
    def log_message(self,format,*args):
        # Never log query strings or visitor IPs; Railway retains edge request metadata separately.
        safe_path=urlparse(self.path).path[:200]
        LOGGER.info('%s %s',self.command or '-',safe_path)
    def reply(self,status,obj,ctype='application/json; charset=utf-8',cookie=None):
        b=obj if isinstance(obj,bytes) else json.dumps(obj,ensure_ascii=False).encode()
        nonce=secrets.token_urlsafe(18)
        if ctype.lower().startswith('text/html'):
            html=b.decode('utf-8')
            def nonce_inline_script(match):
                attrs=match.group(1)
                if re.search(r'\b(src|nonce)\s*=',attrs,re.I):return match.group(0)
                return '<script'+attrs+' nonce="'+nonce+'">'
            html=re.sub(r'<script\b([^>]*)>',nonce_inline_script,html,flags=re.I)
            b=html.encode('utf-8')
        self.send_response(status); self.send_header('Content-Type',ctype); self.send_header('Content-Length',str(len(b)))
        self.send_header('X-Content-Type-Options','nosniff'); self.send_header('X-Frame-Options','DENY'); self.send_header('Referrer-Policy','same-origin'); self.send_header('Permissions-Policy','camera=(), microphone=(), geolocation=()'); self.send_header('X-Permitted-Cross-Domain-Policies','none'); self.send_header('X-DNS-Prefetch-Control','off'); self.send_header('Cross-Origin-Resource-Policy','same-origin'); self.send_header('Cross-Origin-Opener-Policy','same-origin'); self.send_header('Cache-Control','no-store')
        request_path=urlparse(self.path).path
        if request_path in ('/admin','/admin.html','/account','/account.html') or request_path.startswith('/api/'):self.send_header('X-Robots-Tag','noindex, nofollow, noarchive')
        if self.headers.get('X-Forwarded-Proto')=='https' or os.getenv('RAILWAY_ENVIRONMENT'): self.send_header('Strict-Transport-Security','max-age=31536000; includeSubDomains')
        home=request_path=='/'
        styles=' https://fonts.googleapis.com' if home else ''
        scripts=' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net' if home else ''
        fonts="font-src 'self' https://fonts.gstatic.com; " if home else ''
        self.send_header('Content-Security-Policy',f"default-src 'self'; object-src 'none'; frame-src 'none'; img-src 'self' data:; media-src 'self' blob:; {fonts}style-src 'self' 'unsafe-inline'{styles}; script-src 'self' 'nonce-{nonce}'{scripts}; script-src-attr 'none'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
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
        if not s['admin']:
            with conn() as c:user=c.execute('SELECT banned,ban_reason,archived,archived_reason FROM users WHERE id=?',(s['user_id'],)).fetchone()
            if not user or user['banned'] or user['archived']:
                token=''
                for part in self.headers.get('Cookie','').split(';'):
                    if part.strip().startswith('cabinet_session='):token=part.strip().split('=',1)[1]
                with LOCK:SESSIONS.pop(token,None)
                with conn() as c:c.execute('DELETE FROM sessions WHERE token=?',(token,))
                message=('Аккаунт находится в архиве. Обратитесь к администратору.' if user and user['archived'] else ('Доступ к кабинету приостановлен. Причина: '+(user['ban_reason'] or 'не указана') if user else 'Аккаунт недоступен.'))
                self.reply(403,{'error':message})
                return None
        return s
    def require_elevated_admin(self):
        s=self.require(True)
        if not s:return None
        token=''
        for part in self.headers.get('Cookie','').split(';'):
            if part.strip().startswith('cabinet_session='):
                token=part.strip().split('=',1)[1]
                break
        if not token:
            self.reply(401,{'error':'Сессия не найдена. Войдите заново.'});return None
        digest=hashlib.sha256(token.encode()).hexdigest()
        now=int(time.time())
        with conn() as c:
            row=c.execute('SELECT expires FROM admin_elevations WHERE token_hash=?',(digest,)).fetchone()
            if not row or row['expires']<=now:
                c.execute('DELETE FROM admin_elevations WHERE token_hash=?',(digest,))
                self.reply(403,{'error':'Повторно подтвердите пароль администратора.'});return None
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
            if not rate_ok('get:'+self.client_ip()+':'+path,limit=cap,period=period):return self.reply(429,{'error':'Слишком много запросов. Попробуйте позже.'})
        state=current_site_state()
        admin_session=self.session()
        is_admin=bool(admin_session and admin_session.get('admin'))
        admin_public_paths={'/admin','/admin.html','/admin.js','/admin-modules.js','/secret-center.js','/ui-effects.js','/api/me'}
        if state['mode']!='open' and not is_admin and path not in admin_public_paths:
            if path.startswith('/api/'):
                return self.reply(503,{'error':'Сайт временно недоступен. Причина: '+(state.get('reason') or 'доступ ограничен администрацией.')})
            return self.reply(503,maintenance_page(state),'text/html; charset=utf-8')
        files={'/':'index.html','/support':'support.html','/account':'account.html','/admin':'admin.html','/account.html':'account.html','/admin.html':'admin.html','/client.js':'client.js','/admin.js':'admin.js','/admin-modules.js':'admin-modules.js','/secret-center.js':'secret-center.js','/ui-effects.js':'ui-effects.js'}
        if path in files:
            f=ROOT/files[path]
            return self.reply(200,f.read_bytes(),'text/html; charset=utf-8' if f.suffix=='.html' else 'text/javascript; charset=utf-8')
        if path=='/api/attachment':
            s=self.require()
            if not s:return
            from urllib.parse import parse_qs, quote
            aid=parse_qs(urlparse(self.path).query).get('id',[''])[0]
            if not re.fullmatch(r'[0-9a-f]{32}',aid):return self.reply(404,{'error':'Файл не найден'})
            with conn() as c:
                row=c.execute('SELECT a.*,l.user_id FROM attachments a JOIN messages m ON m.id=a.message_id JOIN leads l ON l.id=m.lead_id WHERE a.id=?',(aid,)).fetchone()
            if not row or (not s['admin'] and row['user_id']!=s['user_id']):return self.reply(404,{'error':'Файл не найден'})
            try:data=Path(row['path']).read_bytes()
            except OSError:return self.reply(404,{'error':'Файл недоступен'})
            self.send_response(200);self.send_header('Content-Type',row['mime']);self.send_header('Content-Length',str(len(data)));self.send_header('X-Content-Type-Options','nosniff');self.send_header('X-Frame-Options','DENY');self.send_header('Referrer-Policy','no-referrer');self.send_header('Permissions-Policy','camera=(), microphone=(), geolocation=()');self.send_header('X-Permitted-Cross-Domain-Policies','none');self.send_header('Cross-Origin-Resource-Policy','same-origin');self.send_header('Content-Security-Policy',"default-src 'none'; sandbox");self.send_header('Content-Disposition',"inline; filename*=UTF-8''"+quote(row['filename']));self.send_header('Cache-Control','private, no-store')
            if self.headers.get('X-Forwarded-Proto')=='https' or os.getenv('RAILWAY_ENVIRONMENT'):self.send_header('Strict-Transport-Security','max-age=31536000; includeSubDomains')
            self.end_headers();self.wfile.write(data);return
        if path=='/api/me':
            s=self.session()
            if not s:return self.reply(200,{'authenticated':False})
            if s['admin']:return self.reply(200,{'authenticated':True,'admin':True,'csrf':s['csrf']})
            with conn() as c:u=c.execute('SELECT id,name,email,contact FROM users WHERE id=?',(s['user_id'],)).fetchone()
            return self.reply(200,{'authenticated':bool(u),'admin':False,'csrf':s['csrf'],'user':dict(u) if u else None})
        if path=='/api/admin/client-preview':
            s=self.require(True)
            if not s:return
            from urllib.parse import parse_qs
            try:user_id=int(parse_qs(urlparse(self.path).query).get('user_id',[''])[0])
            except (TypeError,ValueError):return self.reply(400,{'error':'Некорректный клиент'})
            if user_id<=0:return self.reply(400,{'error':'Некорректный клиент'})
            with conn() as c:
                user=c.execute('SELECT id,name,email,contact,created,banned,ban_reason,banned_at,archived,archived_reason,archived_at FROM users WHERE id=?',(user_id,)).fetchone()
                if not user:return self.reply(404,{'error':'Клиент не найден'})
                leads=c.execute('SELECT id,topic,message,status,created FROM leads WHERE user_id=? ORDER BY id DESC',(user_id,)).fetchall()
                history=c.execute('SELECT h.lead_id,h.old_status,h.new_status,h.changed_by,h.created FROM status_history h JOIN leads l ON l.id=h.lead_id WHERE l.user_id=? ORDER BY h.id',(user_id,)).fetchall()
                msgs=c.execute('SELECT m.id,m.lead_id,m.sender,m.body,m.created,m.seen,a.id AS attachment_id,a.filename AS attachment_name,a.mime AS attachment_mime,a.size AS attachment_size FROM messages m JOIN leads l ON l.id=m.lead_id LEFT JOIN attachments a ON a.message_id=m.id WHERE l.user_id=? ORDER BY m.id',(user_id,)).fetchall()
            return self.reply(200,{'user':dict(user),'leads':[dict(x) for x in leads],'messages':[dict(x) for x in msgs],'history':[dict(x) for x in history],'admin_mode':True})
        if path=='/api/client':
            s=self.require();
            if not s:return
            with conn() as c:
                leads=c.execute('SELECT id,topic,message,status,created FROM leads WHERE user_id=? ORDER BY id DESC',(s['user_id'],)).fetchall()
                history=c.execute('SELECT h.lead_id,h.old_status,h.new_status,h.changed_by,h.created FROM status_history h JOIN leads l ON l.id=h.lead_id WHERE l.user_id=? ORDER BY h.id',(s['user_id'],)).fetchall()
                msgs=c.execute('SELECT m.id,m.lead_id,m.sender,m.body,m.created,m.seen,a.id AS attachment_id,a.filename AS attachment_name,a.mime AS attachment_mime,a.size AS attachment_size FROM messages m JOIN leads l ON l.id=m.lead_id LEFT JOIN attachments a ON a.message_id=m.id WHERE l.user_id=? ORDER BY m.id',(s['user_id'],)).fetchall()
            return self.reply(200,{'leads':[dict(x) for x in leads],'messages':[dict(x) for x in msgs],'history':[dict(x) for x in history]})
        if path=='/api/support/guest':
            from urllib.parse import parse_qs
            query=parse_qs(urlparse(self.path).query)
            ticket_id=parse_positive_id((query.get('ticket') or [''])[0]);access=(query.get('access') or [''])[0]
            if ticket_id is None or not re.fullmatch(r'[A-Za-z0-9_-]{32,100}',access):return self.reply(400,{'error':'Укажите код обращения.'})
            digest=hashlib.sha256(access.encode()).hexdigest()
            with conn() as c:
                ticket=c.execute('SELECT id,topic,status,created,updated FROM guest_support_tickets WHERE id=? AND access_hash=?',(ticket_id,digest)).fetchone()
                if not ticket:return self.reply(404,{'error':'Обращение не найдено. Проверьте код доступа.'})
                rows=c.execute('SELECT id,sender,body,created,seen FROM guest_support_messages WHERE ticket_id=? ORDER BY id',(ticket_id,)).fetchall()
                c.execute("UPDATE guest_support_messages SET seen=1 WHERE ticket_id=? AND sender='admin' AND seen=0",(ticket_id,))
            return self.reply(200,{'ticket':dict(ticket),'messages':[dict(x) for x in rows]})
        if path=='/api/support':
            s=self.require()
            if not s:return
            with conn() as c:
                tickets=c.execute("""SELECT t.id,t.topic,t.status,t.created,t.updated,(SELECT COUNT(*) FROM support_messages m WHERE m.ticket_id=t.id AND m.sender='admin' AND m.seen=0) AS unread FROM support_tickets t WHERE t.user_id=? ORDER BY t.updated DESC,t.id DESC""",(s['user_id'],)).fetchall()
                c.execute("UPDATE support_messages SET seen=1 WHERE sender='admin' AND seen=0 AND ticket_id IN (SELECT id FROM support_tickets WHERE user_id=?)",(s['user_id'],))
                messages=c.execute("SELECT m.id,m.ticket_id,m.sender,m.body,m.created,m.seen FROM support_messages m JOIN support_tickets t ON t.id=m.ticket_id WHERE t.user_id=? ORDER BY m.id",(s['user_id'],)).fetchall()
            return self.reply(200,{'tickets':[dict(x) for x in tickets],'messages':[dict(x) for x in messages]})
        if path=='/api/admin/support':
            s=self.require(True)
            if not s:return
            with conn() as c:
                linked=c.execute("""SELECT t.id,t.user_id,t.topic,t.status,t.created,t.updated,u.name AS client_name,u.email AS client_email,(SELECT COUNT(*) FROM support_messages m WHERE m.ticket_id=t.id AND m.sender='client' AND m.seen=0) AS unread,0 AS guest FROM support_tickets t JOIN users u ON u.id=t.user_id""").fetchall()
                guests=c.execute("""SELECT t.id,COALESCE(u.id,0) AS user_id,t.topic,t.status,t.created,t.updated,t.name AS client_name,t.email AS client_email,t.contact AS contact,(SELECT COUNT(*) FROM guest_support_messages m WHERE m.ticket_id=t.id AND m.sender='client' AND m.seen=0) AS unread,1 AS guest FROM guest_support_tickets t LEFT JOIN users u ON lower(u.email)=lower(t.email)""").fetchall()
                c.execute("UPDATE support_messages SET seen=1 WHERE sender='client' AND seen=0")
                c.execute("UPDATE guest_support_messages SET seen=1 WHERE sender='client' AND seen=0")
                messages1=c.execute("SELECT id,ticket_id,sender,body,created,seen,0 AS guest FROM support_messages ORDER BY id").fetchall()
                messages2=c.execute("SELECT id,ticket_id,sender,body,created,seen,1 AS guest FROM guest_support_messages ORDER BY id").fetchall()
            tickets=sorted([dict(x) for x in list(linked)+list(guests)],key=lambda x:x['updated'],reverse=True)[:200]
            messages=[dict(x) for x in list(messages1)+list(messages2)]
            return self.reply(200,{'tickets':tickets,'messages':messages})
        if path=='/api/admin/backup':
            s=self.require(True)
            if not s:return
            # Snapshot SQLite consistently, including committed WAL data, then package referenced uploads.
            source=sqlite3.connect(DB,timeout=20)
            snapshot=sqlite3.connect(':memory:')
            try:
                source.backup(snapshot)
                database_bytes=snapshot.serialize()
                rows=snapshot.execute('SELECT id,filename,mime,path,size FROM attachments ORDER BY id').fetchall()
            finally:
                snapshot.close()
                source.close()
            output=io.BytesIO()
            manifest={'format':'cabinet-backup-v1','created':int(time.time()),'database':'cabinet.sqlite3','attachments':[]}
            with zipfile.ZipFile(output,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=6) as archive:
                archive.writestr('cabinet.sqlite3',database_bytes)
                for aid,filename,mime,stored_path,size in rows:
                    try:
                        file_path=Path(stored_path).resolve()
                        if not file_path.is_relative_to(UPLOADS.resolve()) or not file_path.is_file():continue
                        archive_name='uploads/'+file_path.name
                        archive.write(file_path,archive_name)
                        manifest['attachments'].append({'id':aid,'filename':filename,'mime':mime,'path':archive_name,'size':size})
                    except (OSError,ValueError):
                        continue
                archive.writestr('manifest.json',json.dumps(manifest,ensure_ascii=False,indent=2).encode('utf-8'))
            data=output.getvalue()
            self.send_response(200)
            self.send_header('Content-Type','application/zip')
            self.send_header('Content-Length',str(len(data)))
            self.send_header('Content-Disposition',"attachment; filename*=UTF-8''cabinet-backup.zip")
            self.send_header('Cache-Control','private, no-store')
            self.send_header('X-Content-Type-Options','nosniff')
            self.send_header('X-Frame-Options','DENY')
            self.end_headers()
            self.wfile.write(data)
            return
        if path=='/api/admin/secure-center':
            s=self.require(True)
            if not s:return
            token=''
            for part in self.headers.get('Cookie','').split(';'):
                if part.strip().startswith('cabinet_session='):token=part.strip().split('=',1)[1]
            digest=hashlib.sha256(token.encode()).hexdigest() if token else ''
            now=int(time.time())
            with conn() as c:
                c.execute('DELETE FROM admin_elevations WHERE expires<=?',(now,))
                row=c.execute('SELECT expires FROM admin_elevations WHERE token_hash=?',(digest,)).fetchone()
                elevated=bool(row and row['expires']>now)
                if not elevated:return self.reply(200,{'elevated':False,'expires':None})
                counts=c.execute('SELECT (SELECT COUNT(*) FROM users) AS clients,(SELECT COUNT(*) FROM leads) AS leads,(SELECT COUNT(*) FROM sessions WHERE admin=0 AND expires>?) AS client_sessions,(SELECT COUNT(*) FROM sessions WHERE admin=1 AND expires>?) AS admin_sessions',(now,now)).fetchone()
            backups=sorted(BACKUPS.glob('cabinet-*.zip'),key=lambda p:p.stat().st_mtime,reverse=True)
            latest=backups[0] if backups else None
            state=current_site_state()
            return self.reply(200,{'elevated':True,'expires':row['expires'],'site':state,'clients':counts['clients'],'leads':counts['leads'],'client_sessions':counts['client_sessions'],'admin_sessions':counts['admin_sessions'],'backup_count':len(backups),'latest_backup':int(latest.stat().st_mtime) if latest else None,'latest_backup_bytes':latest.stat().st_size if latest else 0,'database_bytes':DB.stat().st_size if DB.exists() else 0})
        if path=='/api/admin/site-state':
            s=self.require(True)
            if not s:return
            return self.reply(200,current_site_state())
        if path=='/api/admin/audit':
            s=self.require(True)
            if not s:return
            with conn() as c:
                events=c.execute('SELECT event,success,created FROM admin_events ORDER BY id DESC LIMIT 20').fetchall()
            backups=sorted(BACKUPS.glob('cabinet-*.zip'),key=lambda p:p.stat().st_mtime,reverse=True)
            latest=backups[0] if backups else None
            return self.reply(200,{'events':[dict(x) for x in events],'backup':{'available':bool(latest),'created':int(latest.stat().st_mtime) if latest else None,'count':len(backups)}})
        if path=='/api/client/consultations':
            s=self.require()
            if not s:return
            if s['admin']:return self.reply(403,{'error':'Клиентский маршрут недоступен.'})
            with conn() as c:
                rows=c.execute('''SELECT id,starts_at,duration,status,message,lead_id FROM consultation_slots WHERE user_id=? ORDER BY starts_at DESC LIMIT 100''',(s['user_id'],)).fetchall()
            return self.reply(200,{'slots':[dict(x) for x in rows]})
        if path=='/api/consultation-slots':
            now=int(time.time())
            with conn() as c:
                rows=c.execute("SELECT id,starts_at,duration FROM consultation_slots WHERE status='available' AND starts_at>? ORDER BY starts_at LIMIT 100",(now,)).fetchall()
            return self.reply(200,{'slots':[dict(x) for x in rows]})
        if path=='/api/admin/consultations':
            s=self.require(True)
            if not s:return
            with conn() as c:
                rows=c.execute('''SELECT x.id,x.starts_at,x.duration,x.status,x.user_id,x.lead_id,x.message,x.created,u.name AS client_name,u.email AS client_email,u.contact AS client_contact FROM consultation_slots x LEFT JOIN users u ON u.id=x.user_id ORDER BY x.starts_at DESC,x.id DESC LIMIT 500''').fetchall()
            return self.reply(200,{'slots':[dict(x) for x in rows]})
        if path=='/api/consultation-booking':
            s=self.require()
            if not s:return
            if s['admin']:return self.reply(403,{'error':'Запись доступна только из клиентского кабинета.'})
            if not self.check_csrf(s,d):return
            slot_id=parse_positive_id(d.get('slot_id'))
            message=clean(d.get('message'),500)
            if slot_id is None:return self.reply(400,{'error':'Выберите время консультации.'})
            now=int(time.time())
            with conn() as c:
                cur=c.execute("UPDATE consultation_slots SET status='requested',user_id=?,message=?,updated=? WHERE id=? AND status='available' AND starts_at>?",(s['user_id'],message,now,slot_id,now))
                if not cur.rowcount:return self.reply(409,{'error':'Это время уже занято или недоступно. Обновите список.'})
                slot=c.execute('SELECT starts_at,duration FROM consultation_slots WHERE id=?',(slot_id,)).fetchone()
                topic='Запись на консультацию'
                details='Запрос на консультацию: '+time.strftime('%d.%m.%Y %H:%M',time.localtime(slot['starts_at']))+' ('+str(slot['duration'])+' мин.)'
                if message:details+='\\nКомментарий: '+message
                c.execute('INSERT INTO leads(user_id,topic,message,created) VALUES(?,?,?,?)',(s['user_id'],topic,details,now))
                lead_id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                c.execute("INSERT INTO status_history(lead_id,old_status,new_status,changed_by,created) VALUES(?,NULL,'Новая','system',?)",(lead_id,now))
                c.execute('UPDATE consultation_slots SET lead_id=? WHERE id=?',(lead_id,slot_id))
                c.execute('INSERT INTO client_events(user_id,action,reason,created) VALUES(?,?,?,?)',(s['user_id'],'Запрошена консультация','Заявка #'+str(lead_id),now))
            return self.reply(200,{'ok':True,'lead_id':lead_id})
        if path=='/api/admin/consultations':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            action=clean(d.get('action'),20)
            now=int(time.time())
            if action=='create':
                try:starts_at=int(d.get('starts_at',0));duration=int(d.get('duration',60))
                except (TypeError,ValueError,OverflowError):return self.reply(400,{'error':'Проверьте дату и продолжительность.'})
                if starts_at<now+300 or starts_at>now+366*86400 or duration not in (30,45,60,90):return self.reply(400,{'error':'Выберите будущее время и допустимую продолжительность.'})
                with conn() as c:
                    overlap=c.execute("SELECT id FROM consultation_slots WHERE status IN ('available','requested','confirmed') AND starts_at<? AND starts_at+duration*60>? LIMIT 1",(starts_at+duration*60,starts_at)).fetchone()
                    if overlap:return self.reply(409,{'error':'Это время пересекается с другой консультацией.'})
                    try:
                        c.execute("INSERT INTO consultation_slots(starts_at,duration,status,created,updated) VALUES(?,?,'available',?,?)",(starts_at,duration,now,now))
                    except sqlite3.IntegrityError:return self.reply(409,{'error':'Такое время уже добавлено.'})
                    slot_id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                record_admin_event('Добавлено время консультации #'+str(slot_id),True)
                return self.reply(200,{'ok':True,'slot_id':slot_id})
            slot_id=parse_positive_id(d.get('slot_id'))
            if slot_id is None:return self.reply(400,{'error':'Некорректная запись.'})
            if action=='delete':
                with conn() as c:
                    row=c.execute('SELECT status FROM consultation_slots WHERE id=?',(slot_id,)).fetchone()
                    if not row:return self.reply(404,{'error':'Время не найдено.'})
                    if row['status'] in ('requested','confirmed'):return self.reply(409,{'error':'Сначала отмените или завершите подтверждённую запись.'})
                    c.execute('DELETE FROM consultation_slots WHERE id=?',(slot_id,))
                record_admin_event('Удалено время консультации #'+str(slot_id),True)
                return self.reply(200,{'ok':True})
            status=clean(d.get('status'),20)
            if status not in ('confirmed','cancelled','completed'):return self.reply(400,{'error':'Недопустимый статус консультации.'})
            with conn() as c:
                row=c.execute('SELECT user_id,lead_id FROM consultation_slots WHERE id=?',(slot_id,)).fetchone()
                if not row:return self.reply(404,{'error':'Запись не найдена.'})
                if row['user_id'] is None:return self.reply(400,{'error':'На это время ещё никто не записался.'})
                c.execute('UPDATE consultation_slots SET status=?,updated=? WHERE id=?',(status,now,slot_id))
                if status=='cancelled' and row['lead_id']:
                    current=c.execute('SELECT status FROM leads WHERE id=?',(row['lead_id'],)).fetchone()
                    if current and current['status']!='Завершена':
                        c.execute("UPDATE leads SET status='Завершена' WHERE id=?",(row['lead_id'],))
                        c.execute("INSERT INTO status_history(lead_id,old_status,new_status,changed_by,created) VALUES(?,?,'Завершена','admin',?)",(row['lead_id'],current['status'],now))
            record_admin_event('Статус консультации #'+str(slot_id)+': '+status,True)
            return self.reply(200,{'ok':True})
        if path=='/api/admin/finance':
            s=self.require(True)
            if not s:return
            with conn() as c:
                rows=c.execute('''SELECT f.id,f.user_id,f.lead_id,f.kind,f.amount_cents,f.description,f.occurred_at,f.created,u.name AS client_name,u.email,l.topic FROM client_finances f JOIN users u ON u.id=f.user_id LEFT JOIN leads l ON l.id=f.lead_id ORDER BY f.occurred_at DESC,f.id DESC LIMIT 1000''').fetchall()
                totals=c.execute("SELECT COALESCE(SUM(CASE WHEN kind='income' THEN amount_cents ELSE 0 END),0) AS income,COALESCE(SUM(CASE WHEN kind='expense' THEN amount_cents ELSE 0 END),0) AS expense FROM client_finances").fetchone()
            return self.reply(200,{'transactions':[dict(x) for x in rows],'income_cents':totals['income'],'expense_cents':totals['expense'],'balance_cents':totals['income']-totals['expense']})
        if path=='/api/admin/tasks':
            s=self.require(True)
            if not s:return
            with conn() as c:
                rows=c.execute('''SELECT t.id,t.title,t.details,t.due_at,t.status,t.priority,t.lead_id,t.created,t.updated,l.topic,u.name AS client_name FROM admin_tasks t LEFT JOIN leads l ON l.id=t.lead_id LEFT JOIN users u ON u.id=l.user_id ORDER BY CASE WHEN t.status='Завершена' THEN 1 ELSE 0 END,CASE WHEN t.due_at IS NULL THEN 1 ELSE 0 END,t.due_at,t.id DESC LIMIT 500''').fetchall()
            return self.reply(200,{'tasks':[dict(x) for x in rows]})
        if path=='/api/admin/documents':
            s=self.require(True)
            if not s:return
            with conn() as c:
                rows=c.execute('''SELECT a.id,a.filename,a.mime,a.size,m.created,l.id AS lead_id,l.topic,u.name AS client_name FROM attachments a JOIN messages m ON m.id=a.message_id JOIN leads l ON l.id=m.lead_id JOIN users u ON u.id=l.user_id ORDER BY m.created DESC LIMIT 500''').fetchall()
            return self.reply(200,{'documents':[dict(x) for x in rows]})
        if path=='/api/access-recovery-status':
            from urllib.parse import parse_qs
            params=parse_qs(urlparse(self.path).query)
            ticket=clean(params.get('ticket',[''])[0],100)
            email=clean(params.get('email',[''])[0],190).lower()
            if not re.fullmatch(r'[A-Za-z0-9_-]{40,100}',ticket) or not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',email):
                return self.reply(400,{'error':'Проверьте данные заявки.'})
            digest=hashlib.sha256(ticket.encode()).hexdigest()
            with conn() as c:
                row=c.execute('SELECT status,reply,created,replied FROM access_recovery_requests WHERE ticket_hash=? AND email=?',(digest,email)).fetchone()
            if not row:return self.reply(404,{'error':'Заявка не найдена. Проверьте email и код заявки.'})
            return self.reply(200,{'status':row['status'],'reply':row['reply'],'created':row['created'],'replied':row['replied']})
        if path=='/api/admin/access-recovery':
            s=self.require(True)
            if not s:return
            with conn() as c:
                rows=c.execute('''SELECT r.id,r.user_id,r.email,r.contact,r.message,r.status,r.created,r.replied,u.name,u.banned,u.archived
                    FROM access_recovery_requests r JOIN users u ON u.id=r.user_id ORDER BY CASE WHEN r.status='Ожидает проверки' THEN 0 ELSE 1 END,r.created DESC LIMIT 100''').fetchall()
            return self.reply(200,{'requests':[dict(x) for x in rows]})
        if path=='/api/admin/lead-notes':
            s=self.require(True)
            if not s:return
            from urllib.parse import parse_qs
            lead_id=parse_positive_id(parse_qs(urlparse(self.path).query).get('lead_id',[''])[0])
            if lead_id is None:return self.reply(400,{'error':'Некорректная заявка.'})
            with conn() as c:
                if not c.execute('SELECT id FROM leads WHERE id=?',(lead_id,)).fetchone():return self.reply(404,{'error':'Заявка не найдена.'})
                rows=c.execute('SELECT id,admin_label,body,created FROM lead_notes WHERE lead_id=? ORDER BY id DESC LIMIT 100',(lead_id,)).fetchall()
            return self.reply(200,{'notes':[dict(x) for x in rows]})
        if path=='/api/admin/data':
            s=self.require(True)
            if not s:return
            with conn() as c:
                rows=c.execute("SELECT l.id,l.user_id,l.topic,l.message,l.status,l.created,COALESCE(l.priority,'Обычная') AS priority,u.name,u.email,u.contact FROM leads l JOIN users u ON u.id=l.user_id ORDER BY l.id DESC").fetchall()
                msgs=c.execute('SELECT m.*,a.id AS attachment_id,a.filename AS attachment_name,a.mime AS attachment_mime,a.size AS attachment_size FROM messages m LEFT JOIN attachments a ON a.message_id=m.id ORDER BY m.id').fetchall()
                history=c.execute('SELECT lead_id,old_status,new_status,changed_by,created FROM status_history ORDER BY id').fetchall()
            return self.reply(200,{'leads':[dict(x) for x in rows],'messages':[dict(x) for x in msgs],'history':[dict(x) for x in history]})
        if path=='/api/admin/client-notes':
            s=self.require(True)
            if not s:return
            from urllib.parse import parse_qs
            try:user_id=int(parse_qs(urlparse(self.path).query).get('user_id',[''])[0])
            except (TypeError,ValueError):return self.reply(400,{'error':'Некорректный клиент'})
            if user_id<=0:return self.reply(400,{'error':'Некорректный клиент'})
            with conn() as c:
                if not c.execute('SELECT id FROM users WHERE id=?',(user_id,)).fetchone():return self.reply(404,{'error':'Клиент не найден'})
                rows=c.execute('SELECT id,admin_label,body,created FROM client_notes WHERE user_id=? ORDER BY id DESC',(user_id,)).fetchall()
            return self.reply(200,{'notes':[dict(x) for x in rows]})
        if path=='/api/admin/client-history':
            s=self.require(True)
            if not s:return
            from urllib.parse import parse_qs
            try:user_id=int(parse_qs(urlparse(self.path).query).get('user_id',[''])[0])
            except (TypeError,ValueError):return self.reply(400,{'error':'Некорректный клиент'})
            if user_id<=0:return self.reply(400,{'error':'Некорректный клиент'})
            with conn() as c:
                if not c.execute('SELECT id FROM users WHERE id=?',(user_id,)).fetchone():return self.reply(404,{'error':'Клиент не найден'})
                rows=c.execute('SELECT id,action,reason,admin_label,created FROM client_events WHERE user_id=? ORDER BY id DESC LIMIT 100',(user_id,)).fetchall()
            return self.reply(200,{'events':[dict(x) for x in rows]})
        if path=='/api/admin/clients':
            s=self.require(True)
            if not s:return
            with conn() as c:
                rows=c.execute('''SELECT u.id,u.name,u.email,u.contact,u.created,u.banned,u.ban_reason,u.banned_at,
                    u.archived,u.archived_at,u.archived_reason,
                    (SELECT COUNT(*) FROM sessions ss WHERE ss.user_id=u.id AND ss.admin=0 AND ss.expires>strftime('%s','now')) AS active_sessions,
                    COUNT(DISTINCT l.id) AS lead_count,
                    COALESCE(SUM(CASE WHEN m.sender='client' AND m.seen=0 THEN 1 ELSE 0 END),0) AS unread_count,
                    MAX(l.created) AS last_lead
                    FROM users u LEFT JOIN leads l ON l.user_id=u.id
                    LEFT JOIN messages m ON m.lead_id=l.id
                    GROUP BY u.id ORDER BY u.created DESC''').fetchall()
            return self.reply(200,{'clients':[dict(x) for x in rows]})
        return self.reply(404,{'error':'Не найдено'})
    def do_POST(self):
        path=urlparse(self.path).path
        state=current_site_state()
        admin_session=self.session()
        is_admin=bool(admin_session and admin_session.get('admin'))
        if state['mode']!='open' and not is_admin and path!='/api/admin/login':
            return self.reply(503,{'error':'Сайт временно недоступен. Причина: '+(state.get('reason') or 'доступ ограничен администрацией.')})
        ip=self.client_ip()
        # Apply limits before reading/parsing request bodies to reduce cheap resource-exhaustion attacks.
        if path.startswith('/api/') and not rate_ok('post:'+ip+':'+path,limit=180,period=60):return self.reply(429,{'error':'Слишком много запросов. Попробуйте позже.'})
        if path in ('/api/register','/api/login','/api/admin/login') and not rate_ok('auth-ip:'+ip,limit=8,period=300):return self.reply(429,{'error':'Слишком много попыток входа. Попробуйте через 5 минут.'})
        limits={'/api/leads':(5,600),'/api/messages':(15,60),'/api/access-key':(3,3600),'/api/admin/reply':(60,60),'/api/admin/seen':(120,60),'/api/admin/status':(60,60),'/api/logout':(20,60)}
        if path in limits:
            cap,period=limits[path]
            if not rate_ok('api:'+ip+':'+path,limit=cap,period=period):return self.reply(429,{'error':'Слишком много запросов. Попробуйте позже.'})
        try:d=self.body()
        except Exception:return self.reply(400,{'error':'Некорректный запрос'})
        if path=='/api/admin/finance':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            action=clean(d.get('action') or 'create',20)
            if action=='delete':
                transaction_id=parse_positive_id(d.get('transaction_id'))
                if transaction_id is None:return self.reply(400,{'error':'Некорректная операция.'})
                with conn() as c:
                    cur=c.execute('DELETE FROM client_finances WHERE id=?',(transaction_id,))
                    if not cur.rowcount:return self.reply(404,{'error':'Операция не найдена.'})
                record_admin_event('Удалена финансовая запись #'+str(transaction_id),True)
                return self.reply(200,{'ok':True})
            user_id=parse_positive_id(d.get('user_id'))
            lead_id=parse_positive_id(d.get('lead_id')) if d.get('lead_id') not in (None,'',0,'0') else None
            kind=clean(d.get('kind'),12)
            description=clean(d.get('description'),250)
            try:amount_cents=int(d.get('amount_cents',0))
            except (TypeError,ValueError,OverflowError):return self.reply(400,{'error':'Укажите корректную сумму.'})
            occurred_at=d.get('occurred_at')
            if occurred_at in (None,''):occurred_at=int(time.time())
            else:
                try:occurred_at=int(occurred_at)
                except (TypeError,ValueError,OverflowError):return self.reply(400,{'error':'Некорректная дата операции.'})
            if user_id is None or kind not in ('income','expense') or amount_cents<=0 or amount_cents>1000000000000 or occurred_at<0 or occurred_at>4102444800:
                return self.reply(400,{'error':'Проверьте клиента, тип операции, сумму и дату.'})
            with conn() as c:
                if not c.execute('SELECT id FROM users WHERE id=?',(user_id,)).fetchone():return self.reply(404,{'error':'Клиент не найден.'})
                if lead_id and not c.execute('SELECT id FROM leads WHERE id=? AND user_id=?',(lead_id,user_id)).fetchone():return self.reply(400,{'error':'Выбранная заявка не принадлежит этому клиенту.'})
                if action=='create':
                    c.execute('INSERT INTO client_finances(user_id,lead_id,kind,amount_cents,description,occurred_at,created) VALUES(?,?,?,?,?,?,?)',(user_id,lead_id,kind,amount_cents,description,occurred_at,int(time.time())))
                    transaction_id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                elif action=='update':
                    transaction_id=parse_positive_id(d.get('transaction_id'))
                    if transaction_id is None:return self.reply(400,{'error':'Некорректная операция.'})
                    cur=c.execute('UPDATE client_finances SET user_id=?,lead_id=?,kind=?,amount_cents=?,description=?,occurred_at=? WHERE id=?',(user_id,lead_id,kind,amount_cents,description,occurred_at,transaction_id))
                    if not cur.rowcount:return self.reply(404,{'error':'Операция не найдена.'})
                else:return self.reply(400,{'error':'Неизвестное действие.'})
            record_admin_event(('Создана' if action=='create' else 'Изменена')+' финансовая запись #'+str(transaction_id),True)
            return self.reply(200,{'ok':True,'transaction_id':transaction_id})
        if path=='/api/admin/task':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            action=clean(d.get('action'),20)
            if action=='delete':
                task_id=parse_positive_id(d.get('task_id'))
                if task_id is None:return self.reply(400,{'error':'Некорректная задача.'})
                with conn() as c:
                    if not c.execute('SELECT id FROM admin_tasks WHERE id=?',(task_id,)).fetchone():return self.reply(404,{'error':'Задача не найдена.'})
                    c.execute('DELETE FROM admin_tasks WHERE id=?',(task_id,))
                record_admin_event('Удалена задача #'+str(task_id),True)
                return self.reply(200,{'ok':True})
            title=clean(d.get('title'),120);details=clean(d.get('details'),2000)
            if len(title)<3:return self.reply(400,{'error':'Название задачи должно содержать минимум 3 символа.'})
            due_at=d.get('due_at')
            if due_at in ('',None):due_at=None
            else:
                try:due_at=int(due_at)
                except (TypeError,ValueError,OverflowError):return self.reply(400,{'error':'Некорректный срок задачи.'})
                if due_at<0 or due_at>4102444800:return self.reply(400,{'error':'Некорректный срок задачи.'})
            status=clean(d.get('status') or 'Открыта',30)
            priority=clean(d.get('priority') or 'Обычная',20)
            if status not in ('Открыта','В работе','Завершена'):return self.reply(400,{'error':'Недопустимый статус задачи.'})
            if priority not in ('Обычная','Высокая','Срочная'):return self.reply(400,{'error':'Недопустимый приоритет задачи.'})
            lead_id=parse_positive_id(d.get('lead_id')) if d.get('lead_id') not in (None,'',0,'0') else None
            now=int(time.time())
            with conn() as c:
                if lead_id and not c.execute('SELECT id FROM leads WHERE id=?',(lead_id,)).fetchone():return self.reply(404,{'error':'Связанная заявка не найдена.'})
                if action=='create':
                    c.execute('INSERT INTO admin_tasks(title,details,due_at,status,priority,lead_id,created,updated) VALUES(?,?,?,?,?,?,?,?)',(title,details,due_at,status,priority,lead_id,now,now))
                    task_id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                elif action=='update':
                    task_id=parse_positive_id(d.get('task_id'))
                    if task_id is None:return self.reply(400,{'error':'Некорректная задача.'})
                    if not c.execute('SELECT id FROM admin_tasks WHERE id=?',(task_id,)).fetchone():return self.reply(404,{'error':'Задача не найдена.'})
                    c.execute('UPDATE admin_tasks SET title=?,details=?,due_at=?,status=?,priority=?,lead_id=?,updated=? WHERE id=?',(title,details,due_at,status,priority,lead_id,now,task_id))
                else:return self.reply(400,{'error':'Неизвестное действие.'})
            record_admin_event(('Создана' if action=='create' else 'Обновлена')+' задача #'+str(task_id),True)
            return self.reply(200,{'ok':True,'task_id':task_id})
        if path=='/api/admin/lead-note':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            lead_id=parse_positive_id(d.get('lead_id'))
            body=clean(d.get('body'),2000)
            if lead_id is None or len(body)<2:return self.reply(400,{'error':'Заметка должна содержать хотя бы 2 символа.'})
            now=int(time.time())
            with conn() as c:
                if not c.execute('SELECT id FROM leads WHERE id=?',(lead_id,)).fetchone():return self.reply(404,{'error':'Заявка не найдена.'})
                c.execute('INSERT INTO lead_notes(lead_id,body,created) VALUES(?,?,?)',(lead_id,body,now))
            record_admin_event('Добавлена внутренняя заметка к заявке #'+str(lead_id),True)
            return self.reply(200,{'ok':True})
        if path=='/api/admin/priority':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            lead_id=parse_positive_id(d.get('lead_id'))
            priority=clean(d.get('priority'),20)
            if lead_id is None or priority not in ('Обычная','Высокая','Срочная'):return self.reply(400,{'error':'Выберите допустимый приоритет заявки.'})
            with conn() as c:
                cur=c.execute('UPDATE leads SET priority=? WHERE id=?',(priority,lead_id))
                if not cur.rowcount:return self.reply(404,{'error':'Заявка не найдена.'})
            record_admin_event('Приоритет заявки #'+str(lead_id)+': '+priority,True)
            return self.reply(200,{'ok':True,'priority':priority})
        if path=='/api/admin/revoke-sessions':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            token=''
            for part in self.headers.get('Cookie','').split(';'):
                if part.strip().startswith('cabinet_session='):
                    token=part.strip().split('=',1)[1]
                    break
            if not token:return self.reply(400,{'error':'Текущая сессия не найдена. Обновите страницу.'})
            with conn() as c:
                cur=c.execute('DELETE FROM sessions WHERE admin=1 AND token<>?',(token,))
                revoked=cur.rowcount
            with LOCK:
                for old_token,session in list(SESSIONS.items()):
                    if old_token!=token and session.get('admin'):SESSIONS.pop(old_token,None)
            record_admin_event('Завершены другие сессии администратора: '+str(revoked),True)
            return self.reply(200,{'ok':True,'revoked':revoked})
        if path=='/api/admin/secure-center/unlock':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            if not rate_ok('secure-center-unlock:'+ip,limit=5,period=300):return self.reply(429,{'error':'Слишком много попыток. Попробуйте через 5 минут.'})
            supplied=str(d.get('password') or '')
            if not ADMIN_PASSWORD or not hmac.compare_digest(supplied,ADMIN_PASSWORD):
                record_admin_event('Отказ повторной авторизации в секретном центре',False)
                return self.reply(403,{'error':'Неверный пароль администратора.'})
            token=''
            for part in self.headers.get('Cookie','').split(';'):
                if part.strip().startswith('cabinet_session='):token=part.strip().split('=',1)[1]
            if not token:return self.reply(401,{'error':'Сессия не найдена.'})
            now=int(time.time());expires=now+300;digest=hashlib.sha256(token.encode()).hexdigest()
            with conn() as c:c.execute('INSERT INTO admin_elevations(token_hash,expires,created) VALUES(?,?,?) ON CONFLICT(token_hash) DO UPDATE SET expires=excluded.expires,created=excluded.created',(digest,expires,now))
            record_admin_event('Повторная авторизация в секретном центре',True)
            return self.reply(200,{'ok':True,'expires':expires})
        if path=='/api/admin/secure-center/lock':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            token=''
            for part in self.headers.get('Cookie','').split(';'):
                if part.strip().startswith('cabinet_session='):token=part.strip().split('=',1)[1]
            if token:
                digest=hashlib.sha256(token.encode()).hexdigest()
                with conn() as c:c.execute('DELETE FROM admin_elevations WHERE token_hash=?',(digest,))
            record_admin_event('Секретный центр заблокирован',True)
            return self.reply(200,{'ok':True})
        if path=='/api/admin/secure-center/action':
            s=self.require_elevated_admin()
            if not s:return
            if not self.check_csrf(s,d):return
            action=clean(d.get('action'),40);now=int(time.time())
            if action=='backup_now':
                target=create_automatic_backup()
                record_admin_event('Создана резервная копия из секретного центра',True)
                return self.reply(200,{'ok':True,'backup':target.name,'bytes':target.stat().st_size})
            if action=='integrity_check':
                with conn() as c:result=c.execute('PRAGMA quick_check').fetchone()[0]
                record_admin_event('Проверка целостности БД: '+str(result),result=='ok')
                return self.reply(200,{'ok':result=='ok','integrity':result})
            if action=='revoke_client_sessions':
                with conn() as c:cur=c.execute('DELETE FROM sessions WHERE admin=0');revoked=cur.rowcount
                with LOCK:
                    for old_token,session in list(SESSIONS.items()):
                        if not session.get('admin'):SESSIONS.pop(old_token,None)
                record_admin_event('Завершены активные сессии клиентов: '+str(revoked),True)
                return self.reply(200,{'ok':True,'revoked':revoked})
            if action=='revoke_other_admin_sessions':
                token=''
                for part in self.headers.get('Cookie','').split(';'):
                    if part.strip().startswith('cabinet_session='):token=part.strip().split('=',1)[1]
                with conn() as c:cur=c.execute('DELETE FROM sessions WHERE admin=1 AND token<>?',(token,));revoked=cur.rowcount
                with LOCK:
                    for old_token,session in list(SESSIONS.items()):
                        if old_token!=token and session.get('admin'):SESSIONS.pop(old_token,None)
                record_admin_event('Завершены другие сессии администратора из секретного центра: '+str(revoked),True)
                return self.reply(200,{'ok':True,'revoked':revoked})
            if action=='site_mode':
                mode=clean(d.get('mode'),20);reason=clean(d.get('reason'),500)
                if mode not in ('open','maintenance','closed'):return self.reply(400,{'error':'Недопустимый режим сайта.'})
                if mode!='open' and not reason:return self.reply(400,{'error':'Укажите причину ограничения доступа.'})
                with conn() as c:c.execute('UPDATE site_state SET mode=?,reason=?,updated=? WHERE id=1',(mode,reason if mode!='open' else '',now))
                record_admin_event('Секретный центр: режим сайта '+mode,True)
                return self.reply(200,{'ok':True,**current_site_state()})
            return self.reply(400,{'error':'Неизвестная операция.'})
        if path=='/api/admin/site-state':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            mode=clean(d.get('mode'),20)
            reason=clean(d.get('reason'),500)
            if mode not in ('open','maintenance','closed'):
                return self.reply(400,{'error':'Выберите допустимое состояние сайта.'})
            if mode!='open' and not reason:
                return self.reply(400,{'error':'Укажите причину, которую увидят клиенты.'})
            now=int(time.time())
            with conn() as c:
                c.execute('UPDATE site_state SET mode=?,reason=?,updated=? WHERE id=1',(mode,reason if mode!='open' else '',now))
            record_admin_event('Состояние сайта: '+mode,True)
            return self.reply(200,{'ok':True,**current_site_state()})
        if path=='/api/access-recovery':
            email=clean(d.get('email'),190).lower()
            contact=clean(d.get('contact'),120)
            message=clean(d.get('message'),500)
            if not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',email) or len(contact)<3:
                return self.reply(400,{'error':'Укажите корректный email и контакт.'})
            if not rate_ok('recovery-email:'+hashlib.sha256(email.encode()).hexdigest(),limit=1,period=60):
                return self.reply(429,{'error':'Заявки с этого email можно отправлять не чаще одного раза в минуту.'})
            with conn() as c:
                user=c.execute('SELECT id,name,banned,archived FROM users WHERE email=?',(email,)).fetchone()
                if not user:return self.reply(200,{'ok':True,'ticket':secrets.token_urlsafe(36),'message':'Если данные совпадают с аккаунтом, заявка будет доступна администратору.'})
                ticket=secrets.token_urlsafe(36)
                now=int(time.time())
                c.execute('INSERT INTO access_recovery_requests(user_id,email,contact,ticket_hash,message,created) VALUES(?,?,?,?,?,?)',(user['id'],email,contact,hashlib.sha256(ticket.encode()).hexdigest(),message,now))
                request_id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                # Also create a regular client lead so the request appears in the main admin inbox.
                lead_message='Клиент запросил восстановление ключа доступа.'
                if message:
                    lead_message+='\\nКомментарий клиента: '+message
                c.execute("INSERT INTO leads(user_id,topic,message,created) VALUES(?,?,?,?)",(user['id'],'Восстановление ключа доступа',lead_message,now))
                lead_id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                c.execute("INSERT INTO status_history(lead_id,old_status,new_status,changed_by,created) VALUES(?,NULL,'Новая','system',?)",(lead_id,now))
                c.execute('INSERT INTO client_events(user_id,action,reason,created) VALUES(?,?,?,?)',(user['id'],'Запрошено восстановление ключа доступа','Заявка #'+str(lead_id),now))
            token=os.getenv('TELEGRAM_BOT_TOKEN','').strip()
            if token:
                notice=f'🔐 Запрос нового ключа доступа\\nЗаявка: #{request_id}\\nКлиент: {user["name"]}\\nОткройте админ-панель для проверки.'
                for chat_id in TELEGRAM_NOTIFY_IDS:
                    try:
                        body=json.dumps({'chat_id':chat_id,'text':notice},ensure_ascii=False).encode('utf-8')
                        request=urllib.request.Request(f'https://api.telegram.org/bot{token}/sendMessage',data=body,headers={'Content-Type':'application/json'},method='POST')
                        with urllib.request.urlopen(request,timeout=10) as response: json.loads(response.read().decode('utf-8'))
                    except Exception as exc:LOGGER.error('Recovery notification failed (%s).',type(exc).__name__)
            record_admin_event('Запрос нового ключа доступа от клиента #'+str(user['id']),True)
            return self.reply(200,{'ok':True,'ticket':ticket,'message':'Заявка отправлена администратору.'})
        if path=='/api/admin/lead-access-key':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            lead_id=parse_positive_id(d.get('lead_id'))
            if lead_id is None:return self.reply(400,{'error':'Некорректная заявка.'})
            with conn() as c:
                lead=c.execute("SELECT l.user_id,l.topic,u.archived,u.banned FROM leads l JOIN users u ON u.id=l.user_id WHERE l.id=?",(lead_id,)).fetchone()
                if not lead:return self.reply(404,{'error':'Заявка не найдена.'})
                if lead['topic']!='Восстановление ключа доступа':return self.reply(400,{'error':'Это не заявка на восстановление доступа.'})
                if lead['archived'] or lead['banned']:return self.reply(403,{'error':'Нельзя выдать ключ заблокированному или архивному аккаунту.'})
                recovery=c.execute("SELECT id FROM access_recovery_requests WHERE user_id=? ORDER BY id DESC LIMIT 1",(lead['user_id'],)).fetchone()
                if not recovery:return self.reply(404,{'error':'Связанный запрос восстановления не найден.'})
                access_code=make_access_code()
                salt=secrets.token_bytes(16);digest=pw_hash(access_code,salt)
                reply='Новый ключ доступа: '+access_code
                c.execute('UPDATE users SET salt=?,pw=? WHERE id=?',(salt,digest,lead['user_id']))
                c.execute('DELETE FROM sessions WHERE user_id=?',(lead['user_id'],))
                c.execute("UPDATE access_recovery_requests SET reply=?,status='Ответ отправлен',replied=? WHERE id=?",(reply,int(time.time()),recovery['id']))
                c.execute("INSERT INTO messages(lead_id,sender,body,created) VALUES(?,'admin',?,?)",(lead_id,'Администратор выпустил новый ключ доступа. Клиенту отправлено уведомление в окне восстановления ключа.',int(time.time())))
            with LOCK:
                for token,session in list(SESSIONS.items()):
                    if session.get('user_id')==lead['user_id'] and not session.get('admin'):SESSIONS.pop(token,None)
            record_admin_event('Выпущен ключ по общей заявке #'+str(lead_id),True)
            return self.reply(200,{'ok':True,'message':'Новый ключ выпущен. Клиент увидит его в окне восстановления доступа.'})
        if path=='/api/admin/access-recovery-reply':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            try:request_id=int(d.get('request_id',0))
            except (TypeError,ValueError):return self.reply(400,{'error':'Некорректная заявка.'})
            note=clean(d.get('message'),500)
            if request_id<=0:return self.reply(400,{'error':'Некорректная заявка.'})
            with conn() as c:
                row=c.execute('SELECT r.user_id,r.status,u.archived,u.banned FROM access_recovery_requests r JOIN users u ON u.id=r.user_id WHERE r.id=?',(request_id,)).fetchone()
                if not row:return self.reply(404,{'error':'Заявка не найдена.'})
                if row['archived'] or row['banned']:return self.reply(403,{'error':'Нельзя выдать ключ заблокированному или архивному аккаунту.'})
                access_code=make_access_code()
                salt=secrets.token_bytes(16);digest=pw_hash(access_code,salt)
                reply=('Новый ключ доступа: '+access_code)+(('\n'+note) if note else '')
                c.execute('UPDATE users SET salt=?,pw=? WHERE id=?',(salt,digest,row['user_id']))
                c.execute('DELETE FROM sessions WHERE user_id=?',(row['user_id'],))
                c.execute("UPDATE access_recovery_requests SET reply=?,status='Ответ отправлен',replied=? WHERE id=?",(reply,int(time.time()),request_id))
            with LOCK:
                for token,session in list(SESSIONS.items()):
                    if session.get('user_id')==row['user_id'] and not session.get('admin'):SESSIONS.pop(token,None)
            record_admin_event('Отправлен новый ключ по заявке #'+str(request_id),True)
            return self.reply(200,{'ok':True,'message':'Новый ключ создан и отправлен в мини-чат заявки.'})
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
            if u['archived']:return self.reply(403,{'error':'Аккаунт находится в архиве. Обратитесь к администратору.'})
            if u['banned']:return self.reply(403,{'error':'Доступ к кабинету приостановлен. Причина: '+(u['ban_reason'] or 'не указана')})
            s,cookie=self.create_session(u['id'],remember=bool(d.get('remember')));return self.reply(200,{'ok':True,'csrf':s['csrf']},cookie=cookie)
        if path=='/api/admin/client-create':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            name=clean(d.get('name'),100);contact=clean(d.get('contact'),120);email=clean(d.get('email'),190).lower()
            if len(name)<2 or len(contact)<3 or not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',email):return self.reply(400,{'error':'Проверьте имя, контакт и email.'})
            access_code=make_access_code();salt=secrets.token_bytes(16);digest=pw_hash(access_code,salt)
            try:
                with conn() as c:
                    c.execute('INSERT INTO users(name,contact,email,salt,pw,created) VALUES(?,?,?,?,?,?)',(name,contact,email,salt,digest,int(time.time())))
                    user_id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
            except sqlite3.IntegrityError:return self.reply(409,{'error':'Аккаунт с таким email уже существует.'})
            record_admin_event('Создан аккаунт клиента #'+str(user_id),True)
            return self.reply(200,{'ok':True,'user_id':user_id,'access_code':access_code})
        if path=='/api/admin/client-lead-create':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            user_id=parse_positive_id(d.get('user_id'))
            topic=clean(d.get('topic'),100);message=clean(d.get('message'),4000)
            if user_id is None or not topic or len(message)<5:return self.reply(400,{'error':'Укажите клиента, тему и описание не короче 5 символов.'})
            with conn() as c:
                user=c.execute('SELECT id,archived FROM users WHERE id=?',(user_id,)).fetchone()
                if not user:return self.reply(404,{'error':'Клиент не найден.'})
                if user['archived']:return self.reply(403,{'error':'Нельзя создавать заявку для аккаунта в архиве. Сначала восстановите его.'})
                now=int(time.time())
                c.execute('INSERT INTO leads(user_id,topic,message,created) VALUES(?,?,?,?)',(user_id,topic,message,now))
                lead_id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                c.execute("INSERT INTO status_history(lead_id,old_status,new_status,changed_by,created) VALUES(?,NULL,'Новая','admin',?)",(lead_id,now))
                c.execute('INSERT INTO client_events(user_id,action,reason,created) VALUES(?,?,?,?)',(user_id,'Создана заявка администратором','Заявка #'+str(lead_id),now))
            record_admin_event('Создана заявка #'+str(lead_id)+' для клиента #'+str(user_id),True)
            return self.reply(200,{'ok':True,'lead_id':lead_id})
        if path=='/api/admin/client-update':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            user_id=parse_positive_id(d.get('user_id'))
            name=clean(d.get('name'),100);contact=clean(d.get('contact'),120);email=clean(d.get('email'),190).lower()
            if user_id is None:return self.reply(400,{'error':'Некорректный клиент'})
            if len(name)<2 or len(contact)<3 or not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',email):return self.reply(400,{'error':'Проверьте имя, контакт и email.'})
            try:
                with conn() as c:
                    cur=c.execute('UPDATE users SET name=?,contact=?,email=? WHERE id=?',(name,contact,email,user_id))
                    if not cur.rowcount:return self.reply(404,{'error':'Клиент не найден'})
            except sqlite3.IntegrityError:return self.reply(409,{'error':'Этот email уже используется другим аккаунтом.'})
            record_admin_event('Изменены данные клиента #'+str(user_id),True)
            return self.reply(200,{'ok':True})
        if path=='/api/admin/client-note':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            user_id=parse_positive_id(d.get('user_id'))
            body=clean(d.get('body'),2000)
            label=clean(d.get('admin_label'),'80') or 'Администратор'
            if user_id is None or len(body)<2:return self.reply(400,{'error':'Заметка должна содержать хотя бы 2 символа.'})
            with conn() as c:
                if not c.execute('SELECT id FROM users WHERE id=?',(user_id,)).fetchone():return self.reply(404,{'error':'Клиент не найден'})
                c.execute('INSERT INTO client_notes(user_id,admin_label,body,created) VALUES(?,?,?,?)',(user_id,label,body,int(time.time())))
            record_admin_event('Добавлена внутренняя заметка клиенту #'+str(user_id),True)
            return self.reply(200,{'ok':True})
        if path=='/api/admin/client-status':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            user_id=parse_positive_id(d.get('user_id'))
            banned=d.get('banned')
            reason=clean(d.get('reason'),300)
            if user_id is None or not isinstance(banned,bool):return self.reply(400,{'error':'Некорректные параметры клиента.'})
            if banned and not reason:reason='Ограничение доступа администратором'
            now=int(time.time()) if banned else None
            with conn() as c:
                cur=c.execute('UPDATE users SET banned=?,ban_reason=?,banned_at=? WHERE id=?',(int(banned),reason if banned else '',now,user_id))
                if not cur.rowcount:return self.reply(404,{'error':'Клиент не найден.'})
                c.execute('INSERT INTO client_events(user_id,action,reason,created) VALUES(?,?,?,?)',(user_id,'Блокировка' if banned else 'Разблокировка',reason if banned else '',int(time.time())))
                if banned:c.execute('DELETE FROM sessions WHERE user_id=?',(user_id,))
            if banned:
                with LOCK:
                    for token,session in list(SESSIONS.items()):
                        if session.get('user_id')==user_id and not session.get('admin'):SESSIONS.pop(token,None)
            record_admin_event(('Заблокирован' if banned else 'Разблокирован')+' клиент #'+str(user_id)+((': '+reason) if banned else ''),True)
            return self.reply(200,{'ok':True,'banned':banned,'reason':reason if banned else ''})
        if path=='/api/admin/client-archive':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            user_id=parse_positive_id(d.get('user_id'))
            archived=d.get('archived')
            reason=clean(d.get('reason'),300)
            if user_id is None or not isinstance(archived,bool):return self.reply(400,{'error':'Некорректные параметры архивации.'})
            if archived and not reason:reason='Перенос аккаунта в архив администратором'
            now=int(time.time()) if archived else None
            with conn() as c:
                cur=c.execute('UPDATE users SET archived=?,archived_at=?,archived_reason=? WHERE id=?',(int(archived),now,reason if archived else '',user_id))
                if not cur.rowcount:return self.reply(404,{'error':'Клиент не найден.'})
                c.execute('INSERT INTO client_events(user_id,action,reason,created) VALUES(?,?,?,?)',(user_id,'Архивация' if archived else 'Восстановление из архива',reason if archived else '',int(time.time())))
                if archived:c.execute('DELETE FROM sessions WHERE user_id=?',(user_id,))
            if archived:
                with LOCK:
                    for token,session in list(SESSIONS.items()):
                        if session.get('user_id')==user_id and not session.get('admin'):SESSIONS.pop(token,None)
            record_admin_event(('Аккаунт помещён в архив' if archived else 'Аккаунт восстановлен из архива')+' клиента #'+str(user_id),True)
            return self.reply(200,{'ok':True,'archived':archived,'reason':reason if archived else ''})
        if path=='/api/admin/access-recovery-status':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            try:request_id=int(d.get('request_id',0))
            except (TypeError,ValueError):return self.reply(400,{'error':'Некорректная заявка.'})
            status=clean(d.get('status'),40)
            if status not in ('Ожидает проверки','Проверяется','Отклонена'):return self.reply(400,{'error':'Некорректный статус.'})
            with conn() as c:
                cur=c.execute('UPDATE access_recovery_requests SET status=? WHERE id=?',(status,request_id))
                if not cur.rowcount:return self.reply(404,{'error':'Заявка не найдена.'})
            return self.reply(200,{'ok':True})
        if path=='/api/admin/client-access-key':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            try:user_id=int(d.get('user_id',0))
            except (TypeError,ValueError):return self.reply(400,{'error':'Некорректный клиент'})
            if user_id<=0:return self.reply(400,{'error':'Некорректный клиент'})
            access_code=make_access_code();salt=secrets.token_bytes(16);digest=pw_hash(access_code,salt)
            with conn() as c:
                cur=c.execute('UPDATE users SET salt=?,pw=? WHERE id=?',(salt,digest,user_id))
                if not cur.rowcount:return self.reply(404,{'error':'Клиент не найден'})
                c.execute('DELETE FROM sessions WHERE user_id=?',(user_id,))
            with LOCK:
                for token,session in list(SESSIONS.items()):
                    if session.get('user_id')==user_id and not session.get('admin'):SESSIONS.pop(token,None)
            record_admin_event('Выпуск нового ключа клиенту #'+str(user_id),True)
            return self.reply(200,{'ok':True,'access_code':access_code})
        if path=='/api/access-key':
            s=self.require()
            if not s:return
            if s['admin'] or not self.check_csrf(s,d):return
            access_code=make_access_code();salt=secrets.token_bytes(16);digest=pw_hash(access_code,salt)
            with conn() as c:c.execute('UPDATE users SET salt=?,pw=? WHERE id=?',(salt,digest,s['user_id']))
            return self.reply(200,{'ok':True,'access_code':access_code})
        if path=='/api/admin/login':
            if not ADMIN_PASSWORD:return self.reply(503,{'error':'Администраторский пароль не настроен в переменных сервера.'})
            if not hmac.compare_digest(str(d.get('password','')),ADMIN_PASSWORD):
                record_admin_event('Вход администратора',False)
                return self.reply(401,{'error':'Неверный пароль.'})
            record_admin_event('Вход администратора',True)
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
        if path=='/api/support/guest/create':
            if not rate_ok('guest-support:'+ip,limit=5,period=3600):return self.reply(429,{'error':'Слишком много обращений. Попробуйте позже.'})
            name=clean(d.get('name'),100);email=clean(d.get('email'),190).lower();contact=clean(d.get('contact'),120);topic=clean(d.get('topic'),100);body=clean(d.get('body'),3000)
            if len(name)<2 or not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',email) or len(contact)<3 or not topic or len(body)<5:return self.reply(400,{'error':'Заполните имя, корректный email, контакт, тему и описание проблемы.'})
            access=secrets.token_urlsafe(32);digest=hashlib.sha256(access.encode()).hexdigest();now=int(time.time())
            with conn() as c:
                c.execute("INSERT INTO guest_support_tickets(name,email,contact,topic,status,access_hash,created,updated) VALUES(?,?,?,?, 'Новое',?,?,?)",(name,email,contact,topic,digest,now,now))
                ticket_id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                c.execute("INSERT INTO guest_support_messages(ticket_id,sender,body,created) VALUES(?,'client',?,?)",(ticket_id,body,now))
                user=c.execute('SELECT id FROM users WHERE lower(email)=lower(?)',(email,)).fetchone()
            record_admin_event('Новое гостевое обращение поддержки #'+str(ticket_id),True)
            return self.reply(200,{'ok':True,'ticket_id':ticket_id,'access_code':access,'linked_user':bool(user)})
        if path=='/api/support/guest/reply':
            ticket_id=parse_positive_id(d.get('ticket_id'));access=clean(d.get('access_code'),100);body=clean(d.get('body'),3000)
            if ticket_id is None or not re.fullmatch(r'[A-Za-z0-9_-]{32,100}',access) or not body:return self.reply(400,{'error':'Проверьте код обращения и текст сообщения.'})
            digest=hashlib.sha256(access.encode()).hexdigest();now=int(time.time())
            with conn() as c:
                ticket=c.execute('SELECT id FROM guest_support_tickets WHERE id=? AND access_hash=?',(ticket_id,digest)).fetchone()
                if not ticket:return self.reply(404,{'error':'Обращение не найдено. Проверьте код доступа.'})
                c.execute("INSERT INTO guest_support_messages(ticket_id,sender,body,created) VALUES(?,'client',?,?)",(ticket_id,body,now))
                c.execute("UPDATE guest_support_tickets SET status='Новое',updated=? WHERE id=?",(now,ticket_id))
            return self.reply(200,{'ok':True})
        if path=='/api/support/tickets':
            s=self.require()
            if not s:return
            if s['admin']:return self.reply(403,{'error':'Создавать обращения поддержки можно из клиентского кабинета.'})
            if not self.check_csrf(s,d):return
            topic=clean(d.get('topic'),100);body=clean(d.get('body'),3000)
            if not topic or len(body)<5:return self.reply(400,{'error':'Укажите тему и опишите проблему (минимум 5 символов).'})
            now=int(time.time())
            with conn() as c:
                c.execute("INSERT INTO support_tickets(user_id,topic,status,created,updated) VALUES(?,?,'Новое',?,?)",(s['user_id'],topic,now,now))
                ticket_id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                c.execute("INSERT INTO support_messages(ticket_id,sender,body,created) VALUES(?,'client',?,?)",(ticket_id,body,now))
            return self.reply(200,{'ok':True,'ticket_id':ticket_id})
        if path=='/api/support/message':
            s=self.require()
            if not s:return
            if s['admin']:return self.reply(403,{'error':'Недопустимая сессия.'})
            if not self.check_csrf(s,d):return
            ticket_id=parse_positive_id(d.get('ticket_id'));body=clean(d.get('body'),3000)
            if ticket_id is None or not body:return self.reply(400,{'error':'Введите сообщение.'})
            now=int(time.time())
            with conn() as c:
                ticket=c.execute('SELECT status FROM support_tickets WHERE id=? AND user_id=?',(ticket_id,s['user_id'])).fetchone()
                if not ticket:return self.reply(404,{'error':'Обращение не найдено.'})
                new_status='Новое' if ticket['status']=='Решено' else 'В работе'
                c.execute("INSERT INTO support_messages(ticket_id,sender,body,created) VALUES(?,'client',?,?)",(ticket_id,body,now))
                c.execute('UPDATE support_tickets SET status=?,updated=? WHERE id=?',(new_status,now,ticket_id))
            return self.reply(200,{'ok':True})
        if path=='/api/admin/support/reply':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            ticket_id=parse_positive_id(d.get('ticket_id'));body=clean(d.get('body'),3000);guest=bool(d.get('guest'))
            if ticket_id is None or not body:return self.reply(400,{'error':'Введите ответ.'})
            now=int(time.time());table='guest_support_tickets' if guest else 'support_tickets';msgtable='guest_support_messages' if guest else 'support_messages'
            with conn() as c:
                if not c.execute('SELECT id FROM '+table+' WHERE id=?',(ticket_id,)).fetchone():return self.reply(404,{'error':'Обращение не найдено.'})
                c.execute("INSERT INTO "+msgtable+"(ticket_id,sender,body,created) VALUES(?,'admin',?,?)",(ticket_id,body,now))
                c.execute("UPDATE "+table+" SET status='Ожидает клиента',updated=? WHERE id=?",(now,ticket_id))
            record_admin_event('Ответ в обращении поддержки #'+str(ticket_id),True)
            return self.reply(200,{'ok':True})
        if path=='/api/admin/support/status':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            ticket_id=parse_positive_id(d.get('ticket_id'));status=clean(d.get('status'),40);guest=bool(d.get('guest'))
            if ticket_id is None or status not in ('Новое','В работе','Ожидает клиента','Решено'):return self.reply(400,{'error':'Недопустимый статус.'})
            table='guest_support_tickets' if guest else 'support_tickets'
            with conn() as c:
                cur=c.execute('UPDATE '+table+' SET status=?,updated=? WHERE id=?',(status,int(time.time()),ticket_id))
                if not cur.rowcount:return self.reply(404,{'error':'Обращение не найдено.'})
            record_admin_event('Изменён статус обращения поддержки #'+str(ticket_id),True)
            return self.reply(200,{'ok':True,'status':status})
        if path=='/api/leads':
            s=self.require()
            if not s:return
            if s['admin']:return self.reply(403,{'error':'Администраторская сессия не может создавать клиентские заявки.'})
            if not self.check_csrf(s,d):return
            topic=clean(d.get('topic'),100);message=clean(d.get('message'),4000)
            if not topic or len(message)<5:return self.reply(400,{'error':'Укажите тему и опишите вопрос (минимум 5 символов).'})
            with conn() as c:
                now=int(time.time());c.execute('INSERT INTO leads(user_id,topic,message,created) VALUES(?,?,?,?)',(s['user_id'],topic,message,now));lead_id=c.execute('SELECT last_insert_rowid()').fetchone()[0]
                c.execute("INSERT INTO status_history(lead_id,old_status,new_status,changed_by,created) VALUES(?,NULL,'Новая','system',?)",(lead_id,now))
                user=c.execute('SELECT name,email,contact FROM users WHERE id=?',(s['user_id'],)).fetchone()
            threading.Thread(target=send_new_lead_telegram,args=(user['name'],user['email'],user['contact'],topic,message,lead_id),daemon=True).start()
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
                threading.Thread(target=notify_new_client_message,args=(lead,),daemon=True).start()
                if file_data is not None:
                    aid=uuid.uuid4().hex;stored=UPLOADS/(aid+ALLOWED_MEDIA[mime]);stored.write_bytes(file_data)
                    c.execute('INSERT INTO attachments(id,message_id,filename,mime,path,size) VALUES(?,?,?,?,?,?)',(aid,mid,filename,mime,str(stored),len(file_data)))
            return self.reply(200,{'ok':True})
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
        if path=='/api/admin/status':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            lead=parse_positive_id(d.get('lead_id'))
            status=clean(d.get('status'),40)
            if lead is None:return self.reply(400,{'error':'Некорректная заявка'})
            if status not in LEAD_STATUSES:return self.reply(400,{'error':'Недопустимый статус заявки'})
            with conn() as c:
                row=c.execute('SELECT status FROM leads WHERE id=?',(lead,)).fetchone()
                if not row:return self.reply(404,{'error':'Заявка не найдена'})
                current=row['status']
                if current!=status:
                    now=int(time.time())
                    c.execute('UPDATE leads SET status=? WHERE id=?',(status,lead))
                    c.execute('INSERT INTO status_history(lead_id,old_status,new_status,changed_by,created) VALUES(?,?,?,?,?)',(lead,current,status,'admin',now))
            return self.reply(200,{'ok':True,'status':status})
        if path=='/api/admin/reply':
            s=self.require(True)
            if not s:return
            if not self.check_csrf(s,d):return
            lead=parse_positive_id(d.get('lead_id'))
            if lead is None:return self.reply(400,{'error':'Некорректная заявка'})
            body=clean(d.get('body'),4000);status=clean(d.get('status','В работе'),40)
            if status not in LEAD_STATUSES[1:]:return self.reply(400,{'error':'Недопустимый статус заявки'})
            if not body:return self.reply(400,{'error':'Введите ответ'})
            with conn() as c:
                if not c.execute('SELECT id FROM leads WHERE id=?',(lead,)).fetchone():return self.reply(404,{'error':'Заявка не найдена'})
                now=int(time.time());current=c.execute('SELECT status FROM leads WHERE id=?',(lead,)).fetchone()['status']
                c.execute("INSERT INTO messages(lead_id,sender,body,created) VALUES(?,'admin',?,?)",(lead,body,now))
                if current!=status:c.execute('INSERT INTO status_history(lead_id,old_status,new_status,changed_by,created) VALUES(?,?,?,?,?)',(lead,current,status,'admin',now))
                c.execute('UPDATE leads SET status=? WHERE id=?',(status,lead))
            return self.reply(200,{'ok':True})
        return self.reply(404,{'error':'Не найдено'})

class LimitedThreadingHTTPServer(ThreadingHTTPServer):
    # Bound concurrent request threads so a burst cannot grow memory use without limit.
    daemon_threads=True
    request_queue_size=64
    def __init__(self,*args,**kwargs):
        self._request_slots=threading.BoundedSemaphore(32)
        super().__init__(*args,**kwargs)
    def process_request(self,request,client_address):
        if not self._request_slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request,client_address)
        except Exception:
            self._request_slots.release()
            raise
    def process_request_thread(self,request,client_address):
        try:
            super().process_request_thread(request,client_address)
        finally:
            self._request_slots.release()

if __name__=='__main__':
    threading.Thread(target=backup_scheduler,daemon=True,name='automatic-backups').start()
    LimitedThreadingHTTPServer(('0.0.0.0',int(os.getenv('PORT','8000'))),H).serve_forever()
