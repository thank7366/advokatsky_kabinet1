"""Defensive site scanner for the existing Python/SQLite cabinet."""
import hashlib
import json
import smtplib
from email.message import EmailMessage
import os
import re
import shutil
import sqlite3
import subprocess
import threading
import time
import uuid
from pathlib import Path
from urllib.parse import urlparse

SCAN_LOCK = threading.Lock()
MAX_FILE = 55 * 1024 * 1024
TEXT_EXT = {".py", ".js", ".html", ".htm", ".css", ".json", ".txt", ".sql", ".xml", ".svg", ".yml", ".yaml", ".toml", ".ini", ".sh"}
EXEC_EXT = {".py", ".pyc", ".pyo", ".sh", ".bash", ".php", ".phtml", ".phar", ".pl", ".rb", ".js", ".mjs", ".cgi", ".exe", ".dll", ".so", ".bat", ".cmd", ".ps1"}
DOUBLE_EXT = re.compile(r"\.(?:jpg|jpeg|png|gif|webp|pdf|docx?|xlsx?|mp4|mov)\.(?:php\d*|phtml|phar|py|sh|js|exe|dll|bat|cmd)$", re.I)
PATTERNS = [
    ("critical", "Динамическое выполнение кода", re.compile(rb"\b(?:eval|exec)\s*\(", re.I)),
    ("high", "Декодирование данных с последующим выполнением", re.compile(rb"(?:base64_decode|atob)\s*\(", re.I)),
    ("high", "Запуск системных команд", re.compile(rb"\b(?:os\.system|subprocess\.(?:Popen|run|call)|child_process\.(?:exec|spawn)|shell_exec|passthru|system)\s*\(", re.I)),
    ("medium", "Возможная обфускация или динамическая загрузка", re.compile(rb"(?:fromCharCode|String\.fromCharCode|__import__\s*\(|importlib\.import_module|chr\s*\()", re.I)),
    ("high", "Подозрительная загрузка удалённого кода", re.compile(rb"(?:curl|wget)\s+https?://|https?://[^\s'\"]+\s*\|\s*(?:sh|bash)", re.I)),
]
SCRIPT_MARKUP = re.compile(r"<\s*(?:script|iframe)\b|javascript\s*:|(?:window\.)?location\s*=|document\.location", re.I)
URL_RE = re.compile(r"https?://[^\s\"'<>]+", re.I)
EICAR = b"X5O!P%@AP[4\\P" + b"ZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"

def connect(db_path):
    c = sqlite3.connect(str(db_path), timeout=20)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA busy_timeout=20000")
    return c

def init_db(db_path):
    with connect(db_path) as c:
        c.executescript("""
        CREATE TABLE IF NOT EXISTS av_runs(id TEXT PRIMARY KEY, mode TEXT NOT NULL, status TEXT NOT NULL, progress INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0, findings INTEGER NOT NULL DEFAULT 0, started INTEGER NOT NULL, finished INTEGER, engine TEXT NOT NULL DEFAULT '{}');
        CREATE TABLE IF NOT EXISTS av_findings(id TEXT PRIMARY KEY, run_id TEXT NOT NULL, file_path TEXT NOT NULL, reason TEXT NOT NULL, severity TEXT NOT NULL, snippet TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created INTEGER NOT NULL, FOREIGN KEY(run_id) REFERENCES av_runs(id));
        CREATE TABLE IF NOT EXISTS av_baseline(path TEXT PRIMARY KEY, sha256 TEXT NOT NULL, updated INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS av_quarantine(id TEXT PRIMARY KEY, original_path TEXT NOT NULL, quarantine_path TEXT NOT NULL, finding_id TEXT, created INTEGER NOT NULL, restored INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS av_actions(id INTEGER PRIMARY KEY, finding_id TEXT, action TEXT NOT NULL, actor TEXT NOT NULL, detail TEXT NOT NULL, created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS av_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
        """)

def safe_resolve(raw, allowed_roots):
    candidate = Path(raw)
    if candidate.is_symlink():
        raise ValueError("Символические ссылки не сканируются")
    resolved = candidate.resolve(strict=True)
    for base in allowed_roots:
        try:
            resolved.relative_to(base.resolve())
            return resolved
        except ValueError:
            pass
    raise ValueError("Путь находится вне разрешённых каталогов")

def file_hash(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()

def snippet(data, start, width=180):
    raw = data[max(0, start-70):start+width]
    return raw.decode("utf-8", "replace").replace("\x00", "�")[:240]

def scan_file(path, relative, mode, engines):
    out = []
    try:
        if path.is_symlink() or not path.is_file():
            return out
        size = path.stat().st_size
        if size > MAX_FILE:
            return out
        data = path.read_bytes()
    except (OSError, PermissionError):
        return out
    lower = relative.lower()
    if path.suffix.lower() in EXEC_EXT and ("/uploads/" in "/" + lower or path.parent.name.lower() == "uploads"):
        out.append((relative, "Исполняемый файл в папке загрузок", "high", path.suffix))
    if DOUBLE_EXT.search(path.name):
        out.append((relative, "Двойное расширение файла в загрузках", "critical", path.name))
    if EICAR in data:
        out.append((relative, "Тестовая сигнатура EICAR обнаружена (безвредный тест)", "info", "EICAR test signature"))
    if path.suffix.lower() in TEXT_EXT or b"\x00" not in data[:4096]:
        for severity, reason, pattern in PATTERNS:
            match = pattern.search(data)
            if match:
                out.append((relative, reason, severity, snippet(data, match.start())))
    clam = engines.get("clamav")
    if clam and path.stat().st_size <= 25 * 1024 * 1024:
        try:
            r = subprocess.run([clam, "--no-summary", "--infected", str(path)], capture_output=True, text=True, timeout=20, check=False)
            if r.returncode == 1:
                out.append((relative, "ClamAV обнаружил сигнатуру угрозы", "critical", (r.stdout or r.stderr)[:200]))
        except (OSError, subprocess.TimeoutExpired):
            pass
    yara = engines.get("yara")
    rules = engines.get("yara_rules")
    if yara and rules:
        try:
            r = subprocess.run([yara, str(rules), str(path)], capture_output=True, text=True, timeout=10, check=False)
            if r.returncode == 0 and r.stdout.strip():
                out.append((relative, "Совпадение с правилом YARA: " + r.stdout.strip()[:120], "high", r.stdout.strip()[:200]))
        except (OSError, subprocess.TimeoutExpired):
            pass
    return out

def db_findings(db_path):
    results = []
    try:
        with connect(db_path) as c:
            for table, column in (("leads", "message"), ("leads", "topic"), ("messages", "body"), ("users", "name"), ("users", "contact")):
                exists = c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone()
                if not exists:
                    continue
                cols = {x[1] for x in c.execute("PRAGMA table_info(" + table + ")")}
                if column not in cols:
                    continue
                rows = c.execute("SELECT rowid, " + column + " FROM " + table + " WHERE " + column + " IS NOT NULL").fetchall()
                for row in rows:
                    value = str(row[1])
                    if SCRIPT_MARKUP.search(value):
                        results.append((f"SQLite:{table}#{row[0]}", "HTML/JavaScript/редирект в пользовательской записи", "high", value[:220]))
                    urls = URL_RE.findall(value)
                    foreign = [u for u in urls if (urlparse(u).hostname or "").lower() not in ("", "localhost")]
                    if foreign:
                        results.append((f"SQLite:{table}#{row[0]}", "Внешняя ссылка в записи (проверьте легитимность)", "low", foreign[0][:220]))
    except sqlite3.Error:
        results.append(("SQLite", "Не удалось прочитать базу данных для проверки", "medium", "SQLite scan error"))
    return results

def run_scan(db_path, root, data_dir, uploads, mode, run_id):
    root, data_dir, uploads = Path(root).resolve(), Path(data_dir).resolve(), Path(uploads).resolve()
    init_db(db_path)
    if not SCAN_LOCK.acquire(blocking=False):
        with connect(db_path) as c:
            c.execute("UPDATE av_runs SET status='busy', finished=? WHERE id=?", (int(time.time()), run_id))
        return
    try:
        engines = {"clamav": shutil.which("clamscan"), "yara": shutil.which("yara"), "yara_rules": None}
        rule_candidates = [root / "security" / "rules.yar", root / "rules.yar"]
        engines["yara_rules"] = next((p for p in rule_candidates if p.is_file()), None)
        paths = []
        scan_roots = [root, uploads]
        for base in scan_roots:
            if not base.exists():
                continue
            for p in base.rglob("*"):
                try:
                    rel = p.relative_to(root).as_posix() if p.is_relative_to(root) else "uploads/" + p.relative_to(uploads).as_posix()
                    if any(part in {".git", "__pycache__", ".venv", "venv", "node_modules", "data", "quarantine"} for part in p.parts):
                        continue
                    if p.is_file() and not p.is_symlink():
                        if mode == "quick" and p.suffix.lower() not in TEXT_EXT and base != uploads:
                            continue
                        paths.append((p, rel))
                except (OSError, ValueError):
                    continue
        total = len(paths) + 1
        findings = []
        now = int(time.time())
        with connect(db_path) as c:
            c.execute("UPDATE av_runs SET status='running',total=?,engine=? WHERE id=?", (total, json.dumps({"ClamAV": bool(engines["clamav"]), "YARA": bool(engines["yara"] and engines["yara_rules"]), "dependency_audit": bool(shutil.which("pip-audit"))}), run_id))
        for index, (path, rel) in enumerate(paths, 1):
            findings.extend(scan_file(path, rel, mode, engines))
            with connect(db_path) as c:
                c.execute("UPDATE av_runs SET progress=? WHERE id=?", (int(index * 100 / total), run_id))
        findings.extend(db_findings(db_path))
        with connect(db_path) as c:
            c.execute("UPDATE av_runs SET progress=95 WHERE id=?", (run_id,))
            if mode == "full":
                current = {rel: file_hash(path) for path, rel in paths if path.is_file() and not path.is_symlink()}
                baseline = {r["path"]: r["sha256"] for r in c.execute("SELECT path,sha256 FROM av_baseline")}
                if not baseline:
                    c.executemany("INSERT OR REPLACE INTO av_baseline(path,sha256,updated) VALUES(?,?,?)", [(p,h,now) for p,h in current.items()])
                    findings.append(("SHA-256 baseline", "Создан первичный эталон целостности; последующие полные проверки выявят изменения", "info", f"Файлов в эталоне: {len(current)}"))
                else:
                    for rel, digest in current.items():
                        if rel not in baseline:
                            findings.append((rel, "Новый файл относительно SHA-256 эталона", "medium", digest))
                        elif baseline[rel] != digest:
                            findings.append((rel, "Файл изменён относительно SHA-256 эталона", "high", digest))
                    for rel in baseline.keys() - current.keys():
                        findings.append((rel, "Файл удалён относительно SHA-256 эталона", "medium", "Файл отсутствует"))
            for rel, reason, severity, code in findings:
                fid = uuid.uuid4().hex
                c.execute("INSERT INTO av_findings(id,run_id,file_path,reason,severity,snippet,status,created) VALUES(?,?,?,?,?,?, 'open', ?)", (fid,run_id,rel,reason,severity,str(code)[:240],now))
            c.execute("UPDATE av_runs SET status='completed',progress=100,findings=?,finished=? WHERE id=?", (len(findings),now,run_id))
        # Dependency audit is a separate, optional best-effort command.
        audit = shutil.which("pip-audit")
        if audit:
            try:
                r = subprocess.run([audit, "-f", "json"], cwd=str(root), capture_output=True, text=True, timeout=45, check=False)
                if r.returncode in (0, 1) and r.stdout.strip():
                    parsed = json.loads(r.stdout)
                    vulns = [(x.get("name"), v.get("id")) for x in parsed for v in x.get("vulns", [])]
                    with connect(db_path) as c:
                        for name, vuln in vulns:
                            c.execute("INSERT INTO av_findings(id,run_id,file_path,reason,severity,snippet,status,created) VALUES(?,?,?,?,?,?, 'open', ?)", (uuid.uuid4().hex,run_id,"Python dependency:"+str(name),"Известная уязвимость зависимости: "+str(vuln),"high",str(name),int(time.time())))
                        c.execute("UPDATE av_runs SET findings=(SELECT COUNT(*) FROM av_findings WHERE run_id=?) WHERE id=?", (run_id,run_id))
            except (OSError, subprocess.TimeoutExpired, ValueError):
                pass
        send_alert(db_path, run_id)
    except Exception as exc:
        with connect(db_path) as c:
            c.execute("UPDATE av_runs SET status='error',finished=? WHERE id=?", (int(time.time()), run_id))
    finally:
        SCAN_LOCK.release()

def send_alert(db_path, run_id):
    host = os.getenv("SMTP_HOST", "").strip()
    try:
        with connect(db_path) as c:
            configured = c.execute("SELECT value FROM av_settings WHERE key='alert_email'").fetchone()
            recipient = (configured["value"] if configured else os.getenv("AV_ALERT_EMAIL", "")).strip()
            run = c.execute("SELECT mode,findings,started FROM av_runs WHERE id=?", (run_id,)).fetchone()
            rows = c.execute("SELECT file_path,reason,severity FROM av_findings WHERE run_id=? AND severity IN ('critical','high') LIMIT 30", (run_id,)).fetchall()
        if not recipient or not host:
            return
        if not run or not rows:
            return
        msg = EmailMessage()
        msg["Subject"] = "Угроза обнаружена: проверка сайта"
        msg["From"] = os.getenv("SMTP_FROM", os.getenv("SMTP_USER", recipient))
        msg["To"] = recipient
        msg.set_content("Антивирус сайта обнаружил подозрительные элементы.\n\n" + "\n".join(f"{x['severity']}: {x['file_path']} — {x['reason']}" for x in rows) + "\n\nПроверьте отчёт в админ-панели.")
        port = int(os.getenv("SMTP_PORT", "587"))
        with (smtplib.SMTP_SSL(host, port, timeout=15) if os.getenv("SMTP_USE_SSL") == "1" else smtplib.SMTP(host, port, timeout=15)) as smtp:
            if os.getenv("SMTP_USE_SSL") != "1":
                smtp.starttls()
            user, password = os.getenv("SMTP_USER", ""), os.getenv("SMTP_PASSWORD", "")
            if user:
                smtp.login(user, password)
            smtp.send_message(msg)
    except Exception:
        # Email failure must never fail or roll back the scan.
        pass

def scheduler_loop(db_path, root, data_dir, uploads):
    while True:
        time.sleep(60)
        try:
            init_db(db_path)
            with connect(db_path) as c:
                row = c.execute("SELECT value FROM av_settings WHERE key='schedule_hours'").fetchone()
                nxt = c.execute("SELECT value FROM av_settings WHERE key='next_run'").fetchone()
            hours = int(row["value"]) if row else 0
            next_run = int(nxt["value"]) if nxt else 0
            should_start = False
            if hours > 0 and int(time.time()) >= next_run:
                with connect(db_path) as c:
                    active = c.execute("SELECT 1 FROM av_runs WHERE status IN ('queued','running') LIMIT 1").fetchone()
                    if not active:
                        c.execute("INSERT OR REPLACE INTO av_settings(key,value) VALUES('next_run',?)", (str(int(time.time()) + hours * 3600),))
                        should_start = True
            if should_start:
                start_scan(db_path, root, data_dir, uploads, "full")
        except Exception:
            pass

def start_scheduler(db_path, root, data_dir, uploads):
    thread = threading.Thread(target=scheduler_loop, args=(db_path,root,data_dir,uploads), daemon=True)
    thread.start()
    return thread

def start_scan(db_path, root, data_dir, uploads, mode):
    if mode not in ("quick", "full"):
        raise ValueError("Некорректный режим проверки")
    run_id = uuid.uuid4().hex
    init_db(db_path)
    with connect(db_path) as c:
        c.execute("INSERT INTO av_runs(id,mode,status,started) VALUES(?,?,'queued',?)", (run_id,mode,int(time.time())))
    thread = threading.Thread(target=run_scan, args=(db_path,root,data_dir,uploads,mode,run_id), daemon=True)
    thread.start()
    return run_id

def action(db_path, finding_id, action_name, quarantine_dir, actor):
    if not re.fullmatch(r"[a-f0-9]{32}", finding_id or ""):
        raise ValueError("Некорректный идентификатор")
    init_db(db_path)
    with connect(db_path) as c:
        finding = c.execute("SELECT * FROM av_findings WHERE id=?", (finding_id,)).fetchone()
        if not finding:
            raise LookupError("Находка не найдена")
        now = int(time.time())
        if action_name == "false_positive":
            c.execute("UPDATE av_findings SET status='false_positive' WHERE id=?", (finding_id,))
            c.execute("INSERT INTO av_actions(finding_id,action,actor,detail,created) VALUES(?,?,?,?,?)", (finding_id,action_name,actor,"Отмечено как ложное срабатывание",now))
        elif action_name == "quarantine":
            roots = [Path(os.getenv("PROJECT_ROOT", Path(__file__).resolve().parent)).resolve(), Path(os.getenv("DATA_DIR", "/data" if os.getenv("RAILWAY_ENVIRONMENT") else str(Path(__file__).resolve().parent/"data"))).resolve()]
            raw_path = finding["file_path"]
            if Path(raw_path).is_absolute():
                target = safe_resolve(raw_path, roots)
            elif raw_path.startswith("uploads/"):
                upload_root = roots[1] / "uploads"
                target = safe_resolve(str(upload_root / raw_path[len("uploads/"):]), [upload_root])
            else:
                target = safe_resolve(str(roots[0] / raw_path), [roots[0]])
            if not target.is_file() or target == Path(quarantine_dir).resolve() or Path(quarantine_dir).resolve() in target.parents:
                raise ValueError("Недопустимый файл для карантина")
            qdir = Path(quarantine_dir).resolve()
            qdir.mkdir(parents=True, exist_ok=True)
            qid = uuid.uuid4().hex
            dest = qdir / (qid + ".quarantined")
            shutil.move(str(target), str(dest))
            c.execute("INSERT INTO av_quarantine(id,original_path,quarantine_path,finding_id,created) VALUES(?,?,?,?,?)", (qid,str(target),str(dest),finding_id,now))
            c.execute("UPDATE av_findings SET status='quarantined' WHERE id=?", (finding_id,))
            c.execute("INSERT INTO av_actions(finding_id,action,actor,detail,created) VALUES(?,?,?,?,?)", (finding_id,action_name,actor,"Файл перемещён в карантин",now))
        elif action_name == "restore":
            q = c.execute("SELECT * FROM av_quarantine WHERE finding_id=? AND restored=0 ORDER BY created DESC LIMIT 1", (finding_id,)).fetchone()
            if not q:
                raise LookupError("Активная копия в карантине не найдена")
            original = Path(q["original_path"])
            if original.exists():
                raise FileExistsError("Исходный путь уже занят; восстановление отменено")
            allowed = [Path(os.getenv("PROJECT_ROOT", Path(__file__).resolve().parent)).resolve(), Path(os.getenv("DATA_DIR", "/data" if os.getenv("RAILWAY_ENVIRONMENT") else str(Path(__file__).resolve().parent/"data"))).resolve()]
            parent = original.parent.resolve()
            if not any(parent == base or base in parent.parents for base in allowed):
                raise ValueError("Исходный путь вне разрешённых каталогов")
            original.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(q["quarantine_path"], str(original))
            c.execute("UPDATE av_quarantine SET restored=1 WHERE id=?", (q["id"],))
            c.execute("UPDATE av_findings SET status='open' WHERE id=?", (finding_id,))
            c.execute("INSERT INTO av_actions(finding_id,action,actor,detail,created) VALUES(?,?,?,?,?)", (finding_id,action_name,actor,"Файл восстановлен вручную",now))
        else:
            raise ValueError("Неизвестное действие")
    return True
